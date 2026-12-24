  // ============================================================
  // RIDE LOG
  // ============================================================
  // Every finished ride is kept, in this browser, in IndexedDB — binary-safe
  // and hundreds of MB, where localStorage is ~5 MB of strings. A record
  // holds the ingredients (samples, laps, the FTP and max HR ridden at), not
  // the outputs: the .fit and the timeline image are regenerated on demand,
  // identical to the day's, and pick up any later redesign for free.
  //
  // Manual entries (an outdoor ride, a run, the gym) share the store so the
  // calendar shows the whole week, not just what happened on the trainer.
  var RIDE_DB = 'ftpPlanRides', RIDE_STORE = 'rides';
  var rideDbPromise = null;
  // Modules run top to bottom, and a few earlier ones refresh the coach as they
  // start. Before the names above are set this would open a stray, empty database
  // and report "no rides", so refuse until they are.
  function rideDb(){
    if(!RIDE_DB) return Promise.reject(new Error('ride log not ready yet'));
    if(rideDbPromise) return rideDbPromise;
    rideDbPromise = new Promise(function(resolve, reject){
      if(!window.indexedDB){ reject(new Error('IndexedDB unavailable')); return; }
      var req = indexedDB.open(RIDE_DB, 1);
      req.onupgradeneeded = function(){
        var db = req.result;
        var st = db.createObjectStore(RIDE_STORE, {keyPath:'id'});
        st.createIndex('day', 'day', {unique:false});
      };
      req.onsuccess = function(){ resolve(req.result); };
      req.onerror = function(){ reject(req.error); };
    });
    return rideDbPromise;
  }
  function rideTx(mode, fn){
    return rideDb().then(function(db){
      return new Promise(function(resolve, reject){
        var tx = db.transaction(RIDE_STORE, mode), st = tx.objectStore(RIDE_STORE);
        var out = fn(st);
        tx.oncomplete = function(){ resolve(out && out.result !== undefined ? out.result : out); };
        tx.onerror = function(){ reject(tx.error); };
        tx.onabort = function(){ reject(tx.error); };
      });
    });
  }
  // A local edit stamps `updatedAt` (drives the cloud last-write-wins merge) and
  // nudges a sync. A delete leaves a tombstone ({id,deleted,updatedAt}) so the
  // removal itself travels to other devices. `rideApply` writes a record straight
  // from the cloud without re-stamping or re-syncing. `rideAll` hides tombstones;
  // `rideAllRaw` keeps them (for sync and garbage collection).
  function rideSave(rec){ rec.updatedAt = Date.now(); if(typeof cloudSyncSoon === 'function') cloudSyncSoon(); return rideTx('readwrite', function(st){ st.put(rec); return rec; }); }
  function rideApply(rec){ return rideTx('readwrite', function(st){ st.put(rec); return rec; }); }
  // A delete leaves a tombstone (so it reaches other devices). It keeps the
  // Strava ids of an imported activity, so the auto-sync knows it was removed
  // on purpose and doesn't bring it back.
  function rideDelete(id){
    if(typeof cloudSyncSoon === 'function') cloudSyncSoon();
    return rideGet(id).catch(function(){ return null; }).then(function(old){
      var tomb = {id:id, deleted:true, updatedAt:Date.now()};
      if(old && old.stravaActivityId) tomb.stravaActivityId = old.stravaActivityId;
      if(old && old.stravaTwinIds) tomb.stravaTwinIds = old.stravaTwinIds;
      return rideTx('readwrite', function(st){ st.put(tomb); return id; });
    });
  }
  function rideGet(id){ return rideTx('readonly', function(st){ return st.get(id); }); }
  function rideAllRaw(){ return rideTx('readonly', function(st){ return st.getAll(); }).then(function(all){ return all || []; }); }
  function rideAll(){
    return rideAllRaw().then(function(all){
      return all.filter(function(r){ return !r.deleted && !r.pref; }).sort(function(a, b){ return a.startDateMs - b.startDateMs; });
    });
  }
  function ridePatch(id, patch){
    return rideGet(id).then(function(rec){
      if(!rec) return null;
      Object.keys(patch).forEach(function(k){ rec[k] = patch[k]; });
      return rideSave(rec);
    });
  }

  // Local calendar day, "YYYY-MM-DD".
  function dayKey(ms){
    var d = new Date(ms);
    return d.getFullYear() + '-' + (d.getMonth() < 9 ? '0' : '') + (d.getMonth() + 1) + '-' + (d.getDate() < 10 ? '0' : '') + d.getDate();
  }

  // ---- saving the ride that just finished ----
  // Zone seconds are computed once here so the calendar and the week totals
  // never have to walk the samples again.
  function zoneSeconds(samples){
    var p = POWER_PIE_ZONES.map(function(){ return 0; }), h = HR_ZONES.map(function(){ return 0; });
    samples.forEach(function(s){
      var pi = powerZoneIndex(s.power); if(pi >= 0) p[pi]++;
      var hi = hrZoneIndex(s.hr);       if(hi >= 0) h[hi]++;
    });
    return {power:p, hr:h};
  }
  function rideRecordFromLive(){
    var wo = liveState.workout, stats = computeSummary(liveState.samples);
    var eff = (typeof effortSummary === 'function') ? (effortSummary(liveState.samples, wo ? wo.key : null, liveState.ftp) || false) : undefined;
    // Mostly ridden in Resistance mode: the rider paced it, not the trainer.
    if(eff && liveState.resSec > liveState.samples.length / 2) eff.res = true;
    return {
      id: liveState.startDateMs,
      type: 'indoor',
      day: dayKey(liveState.startDateMs),
      startDateMs: liveState.startDateMs,
      durationSec: liveState.samples.length,
      key: wo ? wo.key : null,
      name: wo ? wo.name : 'Live ride',
      zone: wo ? wo.zone : null,
      ftp: liveState.ftp || null,
      maxHr: liveState.maxHr || null,
      samples: liveState.samples,
      pbCurve: (typeof pbCurveFor === 'function') ? pbCurveFor(liveState.samples) : null,
      laps: liveState.laps,
      stats: stats,
      tss: stats.tss,
      tiz: zoneSeconds(liveState.samples),
      // Light sweet spot / threshold summary for the FTP check (syncs; see 08f).
      effort: eff,
      rpe: liveState.rpe || null,
      stravaActivityId: liveState.stravaActivityId || null,
      savedAt: Date.now()
    };
  }
  function saveCurrentRide(){
    if(!liveState.samples.length || liveState.savedId) return Promise.resolve(null);
    var rec = rideRecordFromLive();
    liveState.savedId = rec.id;
    return rideSave(rec).then(function(){
      refreshDoneMarks();
      if(typeof refreshReadiness === 'function') refreshReadiness();
      return rec;
    }).catch(function(e){
      liveState.savedId = null;
      console.log('Ride not saved:', e && e.message);
      return null;
    });
  }
  function patchCurrentRide(patch){
    if(!liveState.savedId) return Promise.resolve(null);
    return ridePatch(liveState.savedId, patch).catch(function(e){ console.log('Ride not updated:', e && e.message); });
  }

  // ---- reopening a saved ride ----
  // Rebuilds liveState the way the Strava round-trip does, with the ride's
  // own FTP and max HR, then shows the same summary — so the pies, the
  // exports and the sync all work unchanged.
  function openSavedRide(id){
    rideGet(id).then(function(r){
      if(!r || r.type !== 'indoor') return;
      var wo = r.key ? byKey(r.key) : null;
      var flat = wo ? expandBlocks(wo.blocks).map(function(x){
        return {type:x.type, min:x.min, pct:x.pct, pctEnd:x.pctEnd, label:x.label, seconds:Math.round(x.min * 60)};
      }) : [];
      liveState.workout = wo;
      liveState.flat = flat;
      liveState.totalSeconds = flat.reduce(function(a, x){ return a + x.seconds; }, 0) || r.samples.length;
      liveState.samples = r.samples;
      liveState.laps = r.laps || [];
      liveState.startDateMs = r.startDateMs;
      liveState.ftp = r.ftp || null;
      liveState.maxHr = r.maxHr || null;
      liveState.savedId = r.id;
      liveState.rpe = r.rpe || null;
      liveState.zone = r.zone || (wo && wo.zone) || null;   // share-image accent fallback when the workout's gone
      liveState.stravaActivityId = r.stravaActivityId || null;
      liveState.workFactor = 1;
      liveState.elapsedTotal = liveState.totalSeconds;
      liveState.active = false;
      els.logModal.style.display = 'none';
      showSummary({fromLog:true});
    });
  }

  // ---- RPE on the summary ----
  // A rising ladder of blocks: taller = harder. They fill up to the one chosen.
  var RPE_WORDS = ['', 'very easy', 'very easy', 'easy', 'easy', 'moderate', 'moderate', 'hard', 'hard', 'very hard', 'everything'];
  function rpeLadderHtml(){
    return '<p class="sum-l"><span>How hard was that?</span><span class="sm-rpe-v"></span></p><div class="sm-ladder">' + [1,2,3,4,5,6,7,8,9,10].map(function(n){
      return '<button type="button" data-rpe="' + n + '" aria-label="' + n + ' out of 10, ' + RPE_WORDS[n] + '"><i style="height:' + (18 + n * 8.2) + '%"></i></button>';
    }).join('') + '</div>';
  }
  function paintRpeLadder(row, r){
    [].forEach.call(row.querySelectorAll('[data-rpe]'), function(b){
      var n = +b.getAttribute('data-rpe');
      b.classList.toggle('on', n === r);
      b.classList.toggle('lit', !!r && n < r);
      b.setAttribute('aria-pressed', n === r);
    });
    row.querySelector('.sm-rpe-v').textContent = r ? r + ', ' + RPE_WORDS[r] : '';
  }
  function paintRpe(){ paintRpeLadder(els.rpeRow, liveState.rpe); }
  els.rpeRow.innerHTML = rpeLadderHtml();
  els.rpeRow.addEventListener('click', function(e){
    var b = e.target.closest('button[data-rpe]');
    if(!b) return;
    var v = +b.getAttribute('data-rpe');
    liveState.rpe = liveState.rpe === v ? null : v;   // tap again to clear
    paintRpe();
    patchCurrentRide({rpe:liveState.rpe});
  });

  // ---- "done" marks on the workout cards ----
  var doneByKey = {};
  function refreshDoneMarks(){
    rideAll().then(function(all){
      doneByKey = {};
      all.forEach(function(r){ if(r.type === 'indoor' && r.key) doneByKey[r.key] = r.startDateMs; });
      [].forEach.call(els.workoutCards.querySelectorAll('.workout-card'), function(c){
        var k = c.getAttribute('data-card');
        c.classList.toggle('done', !!doneByKey[k]);
      });
    }).catch(function(){});
  }

  // ---- calendar ----
  // Each type asks for what suits it. `fields` drives the form and what's
  // stored; the trio distance/rate/time reconciles so entering any two fills
  // the third (a run's time from distance and pace, a ride's speed from
  // distance and duration). Metric throughout — this is an Australian app.
  var MANUAL_TYPES = {
    ride:{label:'Ride', color:'var(--accent)', fields:[
      {key:'distanceKm', kind:'num',  label:'Distance', unit:'km', step:0.1, trio:'dist'},
      {key:'durationSec',kind:'time', label:'Duration', trio:'time'},
      {key:'avgSpeedKmh',kind:'num',  label:'Avg speed', unit:'km/h', step:0.1, trio:'rate', rate:'speed'},
      {key:'avgPower',   kind:'num',  label:'Avg power', unit:'W', step:1},
      {key:'elevationM', kind:'num',  label:'Elevation', unit:'m', step:1}
    ]},
    run:{label:'Run', color:'var(--ok)', fields:[
      {key:'distanceKm', kind:'num',  label:'Distance', unit:'km', step:0.1, trio:'dist'},
      {key:'paceSec',    kind:'pace', label:'Avg pace', unit:'/km', trio:'rate', rate:'pace'},
      {key:'durationSec',kind:'time', label:'Time', trio:'time'}
    ]},
    gym:{label:'Gym', color:'var(--warn)', fields:[
      {key:'durationSec',kind:'time', label:'Time'},
      {key:'groups', kind:'multi', label:'Focus', options:[
        ['full','Full body'],['lower','Lower'],['upper','Upper'],['core','Core'],['mobility','Mobility']
      ]}
    ]}
  };
  // Old records were saved as type 'outdoor'; treat them as rides.
  function typeSpec(t){ return MANUAL_TYPES[t] || MANUAL_TYPES.ride; }
  var logMonth = null;   // {y, m} being shown
  var selectedId = null; // the entry whose detail is open, highlighted on the grid
  function markSelected(){
    [].forEach.call(els.logGrid.querySelectorAll('.log-entry'), function(el){
      el.classList.toggle('selected', +el.getAttribute('data-id') === selectedId);
    });
  }
  function openLog(){
    var d = new Date();
    logMonth = {y:d.getFullYear(), m:d.getMonth()};
    els.logAdd.style.display = 'none';
    els.logModal.style.display = 'flex';
    renderLog();
    dedupeIndoorTwins().then(function(n){ if(n) renderLog(); });
    pbBackfill();
    if(typeof effortBackfill === 'function') effortBackfill();
    maybeAutoSync();
    if(typeof cloudSync === 'function') cloudSync();
    if(typeof rideGcTombstones === 'function') rideGcTombstones();
  }
  // One-time (per ride) backfill: rides saved before pbCurve existed still have
  // their samples locally — compute the light summary and save it so it syncs to
  // other devices. Idempotent: once a ride has a pbCurve it's skipped. rideSave
  // restamps updatedAt + triggers cloud push so the summary propagates.
  function pbBackfill(){
    if(typeof pbCurveFor !== 'function') return Promise.resolve();
    return rideAllRaw().then(function(all){
      var todo = all.filter(function(r){ return !r.deleted && !r.pref && r.samples && r.samples.length && !r.pbCurve; });
      return Promise.all(todo.map(function(r){
        var pc = pbCurveFor(r.samples);
        if(!pc) return null;
        r.pbCurve = pc;
        return rideSave(r);
      }));
    }).catch(function(e){ console.log('pbCurve backfill skipped:', e && e.message); });
  }
  function closeLog(){ els.logModal.style.display = 'none'; }

  // ---- de-duplicating indoor rides against their Strava twin ----
  // A trainer ride saved here and the same ride on Strava (synced in, or posted
  // by a head unit / Zwift as a second activity) end up as two calendar entries.
  // The LOCAL indoor copy is the richer one — it holds the power samples and can
  // regenerate its .fit and timeline image — so we keep it and drop the imported
  // Strava summary, copying the Strava link (and any route) onto the local ride
  // so it stays shareable. The imported activity's id is recorded on the kept
  // ride (as its own stravaActivityId, or in stravaTwinIds when it already has
  // one) so a later sync won't re-import the twin we just removed. A "same
  // session" is an imported 'ride' whose start (within 15 min) and duration
  // (within 10 min or 40%) line up with a local indoor ride. Only 'ride'
  // activities are considered, so a run or gym session nearby is never mistaken
  // for the trainer ride. This also catches the case where the indoor ride
  // already carries its own Strava id (posted from here) but a *second* Strava
  // activity for the same ride got imported as a twin.
  function sameSession(indoor, strava){
    if(Math.abs((indoor.startDateMs || 0) - (strava.startDateMs || 0)) > 15 * 60 * 1000) return false;
    var a = indoor.durationSec || 0, b = strava.durationSec || 0;
    if(!a || !b) return true;
    var lo = Math.min(a, b), hi = Math.max(a, b);
    return (hi - lo) <= Math.max(600, hi * 0.4);
  }
  function indoorTwinActions(rides){
    var imports = rides.filter(function(r){ return r.imported && r.stravaActivityId && r.type === 'ride'; });
    var indoors = rides.filter(function(r){ return r.type === 'indoor'; });
    var claimed = {}, actions = [];
    imports.forEach(function(s){
      var match = null;
      for(var i = 0; i < indoors.length; i++){
        var r = indoors[i];
        if(!claimed[r.id] && sameSession(r, s)){ match = r; break; }
      }
      if(!match) return;
      claimed[match.id] = true;
      actions.push({
        deleteId: s.id,
        keepId: match.id,
        importSid: s.stravaActivityId,
        setLink: !match.stravaActivityId,                 // adopt the link if it has none
        route: (!match.route && s.route) ? s.route : null
      });
    });
    return actions;
  }
  function dedupeIndoorTwins(){
    return rideAll().then(function(all){
      var actions = indoorTwinActions(all);
      return actions.reduce(function(p, a){
        return p.then(function(){
          return rideGet(a.keepId).then(function(rec){
            if(!rec) return;
            if(a.setLink){ rec.stravaActivityId = a.importSid; }
            else {
              rec.stravaTwinIds = rec.stravaTwinIds || [];
              if(rec.stravaTwinIds.indexOf(a.importSid) < 0) rec.stravaTwinIds.push(a.importSid);
            }
            if(a.route) rec.route = a.route;
            return rideSave(rec);   // persist the link merge + sync it
          }).then(function(){ return rideDelete(a.deleteId); });
        });
      }, Promise.resolve()).then(function(){ return actions.length; });
    }).catch(function(e){ console.log('Indoor/Strava de-dupe skipped:', e && e.message); return 0; });
  }
  // Every Strava id a record already accounts for — its own, plus any twin ids
  // absorbed by the indoor/Strava de-dupe — so a sync never re-imports a removed
  // twin.
  function markStravaHave(have, r){
    if(r.stravaActivityId) have[r.stravaActivityId] = true;
    if(r.stravaTwinIds) r.stravaTwinIds.forEach(function(id){ have[id] = true; });
  }

  // ---- auto-sync from Strava on calendar open ----
  // New activities land on the calendar without a click. It's throttled so
  // opening the calendar can't spam Strava, and only *adds* (never overwrites
  // edits). Each check looks back at least AUTOSYNC_BACK (further if the newest
  // Strava activity in the log is older) and skips anything already in the log
  // - including deleted imports, whose tombstones keep their Strava id.
  // There is deliberately no saved "fetched up to" cursor: iOS Safari wipes a
  // site's storage after 7 days away, and a cursor that moved before its batch
  // was saved silently lost that batch. Both left holes in the calendar.
  // The manual "Import" button stays for anything older.
  var AUTOSYNC_AT = 'ftpPlan_autoSyncAt_v1';
  var AUTOSYNC_GAP = 20 * 60 * 1000;          // at most ~3 checks an hour
  var AUTOSYNC_BACK = 21 * 86400000, AUTOSYNC_MAX = 90 * 86400000;
  function lsGet(k){ try{ return localStorage.getItem(k); }catch(e){ return null; } }
  function lsSet(k, v){ try{ localStorage.setItem(k, v); }catch(e){} }
  // Strava-import status rides the same cloud indicator (defined in 08e).
  function syncNote(msg, fade){ if(typeof flashCloud === 'function' && msg) flashCloud(msg); }
  function autoSyncSince(all, now){
    var newest = 0;
    all.forEach(function(r){ if(r.stravaActivityId && !r.pref && (r.startDateMs || 0) > newest) newest = r.startDateMs; });
    var since = now - AUTOSYNC_BACK;
    if(newest && newest - 2 * 86400000 < since) since = newest - 2 * 86400000;
    return Math.max(since, now - AUTOSYNC_MAX);
  }
  function maybeAutoSync(){
    if(typeof stravaConnected !== 'function' || !stravaConnected() || !stravaCanRead()) return;
    var now = Date.now(), last = +lsGet(AUTOSYNC_AT) || 0;
    if(now - last < AUTOSYNC_GAP) return;
    lsSet(AUTOSYNC_AT, String(now));
    syncNote('Syncing Strava…');
    rideAllRaw().then(function(all){
      return stravaFetchActivities(autoSyncSince(all, now)).then(function(acts){
        var have = {};
        all.forEach(function(r){ markStravaHave(have, r); });
        var news = (acts || []).map(stravaToRecord).filter(function(rec){ return rec.stravaActivityId && !have[rec.stravaActivityId]; });
        if(!news.length){ syncNote(''); return; }
        return news.reduce(function(p, rec){ return p.then(function(){ return rideSave(rec); }); }, Promise.resolve())
          .then(dedupeIndoorTwins)
          .then(function(){ renderLog(); refreshDoneMarks(); if(typeof refreshReadiness === 'function') refreshReadiness(); syncNote(news.length + ' new from Strava', true); });
      });
    }).catch(function(e){
      // Let the next calendar open try again straight away.
      lsSet(AUTOSYNC_AT, '0');
      console.log('Strava auto-sync failed:', e && e.message);
      syncNote('Strava sync failed');
    });
  }
  // Back from a saved ride: same month, fresh data.
  function reopenLog(){
    if(!logMonth){ openLog(); return; }
    els.logModal.style.display = 'flex';
    renderLog();
  }
  function shiftLogMonth(n){
    var d = new Date(logMonth.y, logMonth.m + n, 1);
    logMonth = {y:d.getFullYear(), m:d.getMonth()};
    renderLog();
  }
  function fmtHours(sec){
    var h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
    return h ? h + 'h ' + (m < 10 ? '0' : '') + m + 'm' : m + 'm';
  }
  // Trainer rides take their zone's colour; everything else its activity's.
  function entryColor(r){
    if(r.type === 'indoor') return r.zone && ZONES[r.zone] ? ZONES[r.zone].color : 'var(--lav)';
    if(r.type === 'other') return 'var(--text-faint)';
    return typeSpec(r.type).color;
  }
  function entryName(r){
    return r.type === 'indoor' ? r.name : (r.name || typeSpec(r.type).label);
  }
  // A one-line summary of a manual entry's own fields, for the chip's tooltip.
  function entryDetail(r){
    if(r.type === 'indoor') return '';
    var f = r.fields || {}, bits = [];
    if(f.distanceKm) bits.push(f.distanceKm + ' km');
    if(r.type === 'run' && f.paceSec) bits.push(secToClock(f.paceSec) + '/km');
    if(r.type === 'ride' && f.avgSpeedKmh) bits.push(f.avgSpeedKmh + ' km/h');
    if(f.avgPower) bits.push(f.avgPower + ' W');
    if(f.elevationM) bits.push(f.elevationM + ' m');
    if(f.groups && f.groups.length) bits.push(f.groups.map(function(g){
      var o = (typeSpec('gym').fields[1].options.filter(function(x){ return x[0] === g; })[0]); return o ? o[1] : g;
    }).join(', '));
    return bits.join(' · ');
  }

  // ---- time / pace helpers ----
  // "1:45:30" or "5:30" -> seconds; a bare number is minutes (a 5 pace = 5:00).
  function clockToSec(str){
    str = String(str || '').trim();
    if(!str) return null;
    if(str.indexOf(':') < 0){ var m = parseFloat(str); return isNaN(m) ? null : Math.round(m * 60); }
    var p = str.split(':').map(Number);
    if(p.some(isNaN)) return null;
    return p.length === 3 ? p[0]*3600 + p[1]*60 + p[2] : p[0]*60 + p[1];
  }
  function secToClock(sec){
    if(sec === null || sec === undefined || isNaN(sec)) return '';
    sec = Math.round(sec);
    var h = Math.floor(sec/3600), m = Math.floor((sec%3600)/60), s = sec%60;
    var mm = (h && m < 10 ? '0' : '') + m, ss = (s < 10 ? '0' : '') + s;
    return (h ? h + ':' : '') + mm + ':' + ss;
  }
  var MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  var DOW = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];

  // Mobile calendar: tapping a day docks its detail into the space below the
  // grid (phones only; desktop keeps the side panel). 720px matches the
  // calendar's existing mobile CSS so the two layouts never half-apply.
  var mqCal = window.matchMedia('(max-width:720px)');
  var dockDay = null, logByDay = {}, logTodayKey = '', dockAdding = false;
  function monthKey(y, m){ return y + '-' + (m < 9 ? '0' : '') + (m + 1); }
  function defaultDockDay(y, m, todayKey){
    return todayKey.slice(0, 7) === monthKey(y, m) ? todayKey : monthKey(y, m) + '-01';
  }
  // A day as blocks: colour is the zone (or the kind of activity when there's
  // no zone), height is the load, outlined means planned.
  function dayBlocks(list){
    if(!list.length) return '';
    var items = list.slice(0, 3).map(function(r){
      var load = r.planned ? 45 : effLoad(r);
      return {c:entryColor(r), h:9 + Math.min(1, load / 120) * 31, plan:r.planned};
    });
    var room = 40 - (items.length - 1) * 2, total = items.reduce(function(s, x){ return s + x.h; }, 0), k = Math.min(1, room / total);
    return items.map(function(x){
      return '<i' + (x.plan ? ' class="plan"' : '') + ' style="--c:' + x.c + ';height:' + Math.max(6, x.h * k).toFixed(1) + 'px"></i>';
    }).join('');
  }

  function renderLog(){
    rideAll().then(function(all){
      var byDay = {};
      all.forEach(function(r){ (byDay[r.day] = byDay[r.day] || []).push(r); });

      var mobile = mqCal.matches;
      var y = logMonth.y, m = logMonth.m;
      els.logMonth.textContent = MONTHS[m] + ' ' + y;
      var first = new Date(y, m, 1);
      // Monday starts the week: shift Sunday (0) to the end.
      var lead = (first.getDay() + 6) % 7;
      var start = new Date(y, m, 1 - lead);
      var todayKey = dayKey(Date.now());

      var html = '<div class="log-dow">' + DOW.map(function(d){ return '<span>' + d + '</span>'; }).join('') + '<span class="log-dow-week">Week</span></div>';
      for(var w = 0; w < 6; w++){
        var rowStart = new Date(start.getFullYear(), start.getMonth(), start.getDate() + w * 7);
        if(w === 5 && rowStart.getMonth() !== m) break;   // a 5-row month
        var cells = '', wkTss = 0, wkSec = 0, wkN = 0;
        for(var i = 0; i < 7; i++){
          var d = new Date(rowStart.getFullYear(), rowStart.getMonth(), rowStart.getDate() + i);
          var k = dayKey(d.getTime()), list = byDay[k] || [];
          var out = d.getMonth() !== m;
          // Planned workouts don't count toward the week's done totals.
          list.forEach(function(r){ if(r.planned) return; wkTss += effLoad(r); wkSec += r.durationSec || 0; wkN++; });
          var future = k >= todayKey;   // today and later get the plan +
          var sel = mobile && k === dockDay;
          cells += '<div class="log-day' + (out ? ' out' : '') + (i >= 5 ? ' weekend' : '') + (k === todayKey ? ' today' : '') + (sel ? ' sel' : '') + '" data-day="' + k + '">' +
            '<span class="log-date">' + d.getDate() + '</span>' +
            // Phone: a block a day. The day's detail lives in the dock below.
            (mobile ? '<span class="log-blocks">' + dayBlocks(list) + '</span>' :
            list.map(function(r){
              var det = entryDetail(r);
              // An activity feeds Fitness/Fatigue/Form only through TSS, or failing
              // that an RPE. With neither it's invisible to those charts — flag it.
              var ld = r.planned ? 0 : effLoad(r), needsRpe = !r.planned && !ld && !r.rpe, ldTxt = loadText(r);
              var tip = (r.planned ? 'Planned · ' : '') + entryName(r) + (det ? ' · ' + det : '') + (ld ? ' · TSS ' + ldTxt : needsRpe ? ' · rate how hard it was so it counts' : '');
              return '<button type="button" class="log-entry' + (r.planned ? ' planned' : '') + (needsRpe ? ' needs-rpe' : '') + (r.id === selectedId ? ' selected' : '') + '" data-id="' + r.id + '" style="--c:' + entryColor(r) + ';--ci:' + (r.type === 'indoor' && r.zone && ZONES[r.zone] ? 'var(--on-' + r.zone + ')' : 'var(--bg)') +
                ';--h:' + Math.round(26 + Math.min(1, (r.planned ? 0 : effLoad(r) || 0) / 120) * 34) + 'px" title="' + tip.replace(/"/g, '&quot;') + '">' +
                '<i></i><span>' + entryName(r) + '</span>' + (ld ? '<b>' + ldTxt + '</b>' : needsRpe ? '<em class="rpe-flag">RPE</em>' : '') +
                (r.planned ? '<span class="plan-del" data-del="' + r.id + '" title="Delete plan" aria-label="Delete plan">×</span>' : '') + '</button>';
            }).join('') +
            (future ? '<button type="button" class="log-day-add" data-plan="' + k + '" title="Plan a workout on this day" aria-label="Plan a workout">+</button>' : '')) +
          '</div>';
        }
        html += '<div class="log-row">' + cells +
          '<div class="log-week">' + (wkN ? '<b>' + wkTss + '</b><span>TSS</span><b>' + fmtHours(wkSec) + '</b><span>' + wkN + (wkN === 1 ? ' activity' : ' activities') + '</span>' : '<span class="log-week-empty">—</span>') + '</div>' +
        '</div>';
      }
      els.logGrid.innerHTML = html;
      logByDay = byDay; logTodayKey = todayKey;
      if(mobile){
        els.logDock.hidden = false;
        if(!dockDay || dockDay.slice(0, 7) !== monthKey(y, m)) dockDay = defaultDockDay(y, m, todayKey);
        markDockSel();
        renderDock(dockDay);
      } else if(els.logDock){
        els.logDock.hidden = true;
      }
    }).catch(function(e){
      els.logGrid.innerHTML = '<p class="log-error">The log couldn’t be opened: ' + (e && e.message) + '</p>';
    });
  }

  // ---- mobile day dock ----
  function markDockSel(){
    [].forEach.call(els.logGrid.querySelectorAll('.log-day'), function(el){
      el.classList.toggle('sel', el.getAttribute('data-day') === dockDay);
    });
  }
  function selectDockDay(k){ dockDay = k; dockAdding = false; markDockSel(); renderDock(k); }
  function zoneLabel(r){
    if(r.type === 'indoor') return (r.zone && ZONES[r.zone]) ? ZONES[r.zone].label : 'Indoor';
    return typeSpec(r.type).label;
  }
  function dockThumb(r){
    if(r.type === 'indoor' && r.key && typeof byKey === 'function'){ var wo = byKey(r.key); if(wo && typeof thumbSvg === 'function') return thumbSvg(wo, 116, 40); }
    if(r.route && typeof routeSvg === 'function') return routeSvg(decodePolyline(r.route), 64, 42);
    return '';
  }
  function dockDoneCard(r){
    var thumb = dockThumb(r);
    var bits = [];
    if(r.durationSec) bits.push('<span class="dock-stat">' + Math.round(r.durationSec / 60) + ' min</span>');
    var ld = r.planned ? 0 : effLoad(r);
    if(ld) bits.push('<span class="dock-stat">TSS ' + loadText(r) + '</span>');
    else if(r.rpe) bits.push('<span class="dock-stat">RPE ' + r.rpe + '</span>');
    var struct = r.type === 'indoor'
      ? (r.key && typeof byKey === 'function' && byKey(r.key) && typeof shortLabel === 'function' ? shortLabel(byKey(r.key)) : '')
      : entryDetail(r);
    return '<button type="button" class="dock-card" data-id="' + r.id + '">' +
      (thumb ? '<span class="dock-thumb">' + thumb + '</span>' : '') +
      '<span class="dock-cbody">' +
        '<span class="dock-crow"><span class="dock-cname">' + entryName(r) + '</span><span class="dock-chev">&#8250;</span></span>' +
        '<span class="dock-cmeta"><span class="dock-ztag" style="--c:' + entryColor(r) + '">' + zoneLabel(r) + '</span>' +
          bits.map(function(b){ return '<span class="dock-sep">&middot;</span>' + b; }).join('') + '</span>' +
        (struct ? '<span class="dock-cstruct">' + struct + '</span>' : '') +
      '</span></button>';
  }
  function dockPlannedCard(r){
    return '<button type="button" class="dock-card planned" data-id="' + r.id + '">' +
      '<span class="dock-pl-dot" style="--c:' + (r.type === 'indoor' && r.zone && ZONES[r.zone] ? ZONES[r.zone].color : entryColor(r)) + '"></span>' +
      '<span class="dock-cbody">' +
        '<span class="dock-crow"><span class="dock-cname">' + entryName(r) + '</span><span class="dock-chev">&#8250;</span></span>' +
        '<span class="dock-cmeta"><span class="dock-sub">Planned &middot; ' + zoneLabel(r) + '</span></span>' +
      '</span></button>';
  }
  function dockPlanPrompt(another){
    return '<div class="dock-plan"><p class="dock-plan-lead">' + (another ? 'Add another &mdash; pick a type' : 'Nothing planned. Add something?') + '</p>' +
      '<div class="dock-chips">' + PLAN_CATS.map(function(c){
        return '<button type="button" class="dock-chip" data-dock-cat="' + c.key + '"><i style="background:' + entryColor({type:c.type}) + '"></i>' + c.label + '</button>';
      }).join('') + '</div></div>';
  }
  // When a day already has entries, offer to stack another plan onto it.
  function dockAddMore(){ return '<button type="button" class="dock-addmore" data-dock-add>&#43; Add another workout</button>'; }
  function dockHead(k, tag){ return '<div class="dock-date"><b>' + prettyDate(k) + '</b><span>' + tag + '</span></div>'; }
  function renderDock(k){
    if(!els.logDock) return;
    var all = logByDay[k] || [], done = all.filter(function(r){ return !r.planned; }),
        planned = all.filter(function(r){ return r.planned; }), future = k >= logTodayKey;
    var body;
    if(done.length || planned.length){
      body = done.map(dockDoneCard).join('') + planned.map(dockPlannedCard).join('');
      // A day with entries can still take more while it's today or ahead.
      if(future) body += dockAdding ? dockPlanPrompt(true) : dockAddMore();
    } else if(future){
      body = dockPlanPrompt();
    } else {
      body = '<div class="dock-rest"><b>Rest day</b><span>Nothing logged.</span></div>';
    }
    els.logDock.innerHTML = dockHead(k, k === logTodayKey ? 'Today' : (future ? 'Upcoming' : 'Done')) + body;
  }
  // Chip → that type's targets, in the dock; target → create the plan.
  function dockPlanStep2(catKey){
    var c = PLAN_CATS.filter(function(x){ return x.key === catKey; })[0];
    els.logDock.innerHTML = dockHead(dockDay, 'Plan &middot; ' + c.label) +
      '<div class="dock-targets">' + c.targets.map(function(t){
        return '<button type="button" class="dock-target" data-dock-cat="' + catKey + '" data-dock-t="' + t[0] + '">' + t[1] + '</button>';
      }).join('') + '</div>' +
      '<button type="button" class="dock-back" data-dock-back>&#8249; Types</button>';
  }
  els.logDock.addEventListener('click', function(e){
    var card = e.target.closest('.dock-card');
    if(card){ var id = +card.getAttribute('data-id'); rideGet(id).then(function(r){ if(r) openEntry(r); }); return; }
    if(e.target.closest('[data-dock-add]')){ dockAdding = true; renderDock(dockDay); return; }
    var tgt = e.target.closest('[data-dock-cat][data-dock-t]');
    if(tgt){
      dockAdding = false;                 // created — fall back to cards + "Add another"
      planDay = dockDay;
      createPlan(PLAN_CATS.filter(function(x){ return x.key === tgt.getAttribute('data-dock-cat'); })[0], tgt.getAttribute('data-dock-t'));
      return;
    }
    var chip = e.target.closest('[data-dock-cat]');
    if(chip){ dockPlanStep2(chip.getAttribute('data-dock-cat')); return; }
    if(e.target.closest('[data-dock-back]')){ renderDock(dockDay); }
  });
  // Re-render when crossing the mobile breakpoint so the right layout shows.
  mqCal.addEventListener('change', function(){ if(els.logModal.style.display !== 'none') renderLog(); });

  els.logGrid.addEventListener('click', function(e){
    // Mobile: a tap anywhere on a day docks that day's detail below.
    if(mqCal.matches){
      var dayEl = e.target.closest('.log-day');
      if(dayEl){ selectDockDay(dayEl.getAttribute('data-day')); return; }
    }
    // Quick-delete a plan from its chip — no confirm; a plan is 3 clicks to remake.
    var del = e.target.closest('[data-del]');
    if(del){
      e.stopPropagation();
      var did = +del.getAttribute('data-del');
      rideDelete(did).then(function(){ renderLog(); });
      return;
    }
    var plan = e.target.closest('[data-plan]');
    if(plan){ openPlanPop(plan.getAttribute('data-plan'), plan); return; }
    var en = e.target.closest('.log-entry');
    if(!en) return;
    var id = +en.getAttribute('data-id');
    rideGet(id).then(function(r){ if(r) openEntry(r); });
  });

  // ---- plan a workout ----
  // The + on a future day opens this: pick a category, then one quick target,
  // and a planned entry lands on the calendar (3 clicks). Planned entries carry
  // planned:true and no actuals; they're kept out of the charts and totals.
  var PLAN_CATS = [
    {key:'indoor', label:'Indoor Trainer', type:'indoor', noun:'ride', targets:[
      ['recovery','Recovery'],['endurance','Endurance'],['sweetspot','Sweet Spot'],['threshold','Threshold'],['vo2','VO₂']]},
    {key:'ride', label:'Outdoor Ride', type:'ride', noun:'ride', targets:[
      ['easy','Easy'],['endurance','Endurance'],['tempo','Tempo'],['long','Long']]},
    {key:'run', label:'Run', type:'run', noun:'run', targets:[
      ['easy','Easy'],['long','Long'],['tempo','Tempo'],['intervals','Intervals']]},
    {key:'gym', label:'Gym', type:'gym', noun:'', targets:[
      ['full','Full body'],['lower','Lower body'],['upper','Upper body'],['core','Core'],['mobility','Mobility']]},
    {key:'other', label:'Other', type:'other', noun:'', targets:[
      ['swim','Swim'],['yoga','Yoga'],['walk','Walk'],['hike','Hike'],['rest','Rest day']]}
  ];
  var planDay = null, planCat = null;
  function placePlanPop(anchor){
    var pop = els.planPop; pop.classList.add('open');
    var r = anchor.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    var left = r.right + 8; if(left + w > window.innerWidth - 10) left = Math.max(10, r.left - w - 8);
    var top = r.top - 4; if(top + h > window.innerHeight - 10) top = Math.max(10, window.innerHeight - 10 - h);
    pop.style.left = Math.round(left) + 'px'; pop.style.top = Math.round(top) + 'px';
  }
  function openPlanPop(day, anchor){
    planDay = day;
    renderPlanStep1();
    placePlanPop(anchor);
  }
  function closePlanPop(){ els.planPop.classList.remove('open'); els.planPop.innerHTML = ''; planDay = null; }
  function planHead(sub){
    return '<div class="plan-head"><span class="plan-title">Add a planned workout</span>' +
      '<span class="plan-sub">' + (sub || prettyDate(planDay)) + '</span></div>';
  }
  function renderPlanStep1(){
    planCat = null;
    els.planPop.innerHTML = planHead() +
      '<div class="plan-cats">' + PLAN_CATS.map(function(c){
        return '<button type="button" class="plan-cat" data-cat="' + c.key + '"><i style="background:' + entryColor({type:c.type}) + '"></i>' + c.label + '<span class="plan-chev">›</span></button>';
      }).join('') + '</div>';
  }
  function renderPlanStep2(catKey){
    planCat = catKey;
    var c = PLAN_CATS.filter(function(x){ return x.key === catKey; })[0];
    els.planPop.innerHTML = planHead(c.label) +
      '<div class="plan-targets">' + c.targets.map(function(t){
        return '<button type="button" class="plan-target" data-t="' + t[0] + '">' + t[1] + '</button>';
      }).join('') + '</div>' +
      '<button type="button" class="plan-back" data-back>‹ Categories</button>';
  }
  // One delegated listener; stopPropagation keeps the outside-click closer from
  // firing when a click re-renders the popover (detaching the clicked node).
  els.planPop.addEventListener('click', function(e){
    e.stopPropagation();
    var cat = e.target.closest('[data-cat]'); if(cat){ renderPlanStep2(cat.getAttribute('data-cat')); return; }
    if(e.target.closest('[data-back]')){ renderPlanStep1(); return; }
    var t = e.target.closest('[data-t]');
    if(t && planCat){ createPlan(PLAN_CATS.filter(function(x){ return x.key === planCat; })[0], t.getAttribute('data-t')); }
  });
  function createPlan(cat, targetKey){
    var t = cat.targets.filter(function(x){ return x[0] === targetKey; })[0], label = t[1];
    var name = cat.noun ? label + ' ' + cat.noun : label;
    var parts = planDay.split('-').map(Number);
    var noon = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0).getTime();
    var rec = {
      id: noon + (Date.now() % 1000), type: cat.type, day: planDay, startDateMs: noon,
      planned: true, name: name, plan: {cat: cat.key, target: targetKey, label: label}, savedAt: Date.now()
    };
    if(cat.type === 'indoor') rec.zone = targetKey;
    if(cat.type === 'gym') rec.fields = {groups: [targetKey]};
    rideSave(rec).then(function(){ closePlanPop(); renderLog(); });
  }
  document.addEventListener('click', function(e){
    if(els.planPop.classList.contains('open') && !els.planPop.contains(e.target) && !e.target.closest('[data-plan]')) closePlanPop();
  });
  document.addEventListener('keydown', function(e){ if(e.key === 'Escape' && els.planPop.classList.contains('open')) closePlanPop(); });

  // Strava brand mark (orange, keeps its own colour) + an open-in-new-window glyph.
  var STRAVA_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M15.387 17.944l-2.089-4.116h-3.065L15.387 24l5.15-10.172h-3.066M12.825 10.2l1.46 2.874h-2.92l1.46-2.874" fill="#FC4C02"/></svg>';
  function esc(s){ return String(s).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;'); }
  function prettyDate(day){
    var p = String(day).split('-').map(Number), d = new Date(p[0], p[1]-1, p[2]);
    var days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'], mons = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return days[d.getDay()] + ' ' + d.getDate() + ' ' + mons[d.getMonth()] + ' ' + d.getFullYear();
  }

  // ---- route map ----
  // Strava's summary_polyline is a Google-encoded polyline; decode to [lat,lng]
  // pairs, then draw the shape so a rider recognises the route at a glance.
  function decodePolyline(str){
    if(!str) return [];
    var index = 0, lat = 0, lng = 0, out = [], len = str.length;
    while(index < len){
      var b, shift = 0, result = 0;
      do { b = str.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while(b >= 0x20);
      lat += (result & 1) ? ~(result >> 1) : (result >> 1);
      shift = 0; result = 0;
      do { b = str.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while(b >= 0x20);
      lng += (result & 1) ? ~(result >> 1) : (result >> 1);
      out.push([lat * 1e-5, lng * 1e-5]);
    }
    return out;
  }
  // Projects lat/lng (equirectangular, longitude squeezed by cos(lat)) into a
  // w×h box, aspect preserved and centred, with start (green) and end (red) dots.
  function routeSvg(pts, w, h){
    if(!pts || pts.length < 2) return '';
    var pad = 8, k = Math.cos(pts[Math.floor(pts.length/2)][0] * Math.PI / 180);
    var xs = pts.map(function(p){ return p[1] * k; }), ys = pts.map(function(p){ return -p[0]; });
    var minX = Math.min.apply(null, xs), maxX = Math.max.apply(null, xs);
    var minY = Math.min.apply(null, ys), maxY = Math.max.apply(null, ys);
    var sw = (maxX - minX) || 1e-6, sh = (maxY - minY) || 1e-6;
    var scale = Math.min((w - 2*pad) / sw, (h - 2*pad) / sh);
    var ox = (w - sw*scale) / 2, oy = (h - sh*scale) / 2;
    function X(i){ return ox + (xs[i] - minX) * scale; }
    function Y(i){ return oy + (ys[i] - minY) * scale; }
    var d = pts.map(function(p, i){ return (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(i).toFixed(1); }).join('');
    var last = pts.length - 1;
    return '<svg class="route-map" viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '" role="img" aria-label="Route map">' +
      '<path d="' + d + '" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>' +
      '<circle cx="' + X(0).toFixed(1) + '" cy="' + Y(0).toFixed(1) + '" r="3.2" fill="var(--ok)"/>' +
      '<circle cx="' + X(last).toFixed(1) + '" cy="' + Y(last).toFixed(1) + '" r="3.2" fill="var(--danger)"/>' +
      '</svg>';
  }

  function gymLabel(g){ var o = MANUAL_TYPES.gym.fields[1].options.filter(function(x){ return x[0] === g; })[0]; return o ? o[1] : g; }
  // ---- heart-rate zone distribution ----
  // Time in each HR zone (Strava-style), as vertical bars, using the app's max
  // HR setting for the boundaries and marking the ride's average. The HR series
  // is the indoor samples or a Strava import's streams (fetched once, cached).
  function hrSeriesFor(rec){
    if(rec.type === 'indoor' && rec.samples && rec.samples.length){
      return rec.samples.map(function(s){ return s.hr; }).filter(function(v){ return v != null; });
    }
    if(rec.streams && rec.streams.hr){ return rec.streams.hr.filter(function(v){ return v != null; }); }
    return null;
  }
  // bpm bounds for each zone at a given max HR (Z5 is open-ended).
  function hrZoneBpm(m){
    return HR_ZONES.map(function(z){ return {z:z.z, label:z.label, color:z.color,
      lo: Math.round(m * z.lo / 100), hi: z.hi === null ? null : Math.round(m * z.hi / 100) - 1 }; });
  }
  function hrZoneOf(bpm, m){
    var pct = bpm / m * 100;
    for(var i = 0; i < HR_ZONES.length; i++){ if(HR_ZONES[i].hi === null || pct < HR_ZONES[i].hi) return i; }
    return HR_ZONES.length - 1;
  }
  function hideSide(){ els.logAdd.style.display = 'none'; }   // the Strava import panel

  // ---- import from Strava ----
  // The athlete's activities done elsewhere (outdoor rides, runs, gym) come
  // in as log entries, mapped onto the same fields as a manual entry. Rides
  // we synced here — and anything imported before — are skipped by id.
  var SPORT_MAP = {
    Ride:'ride', VirtualRide:'ride', MountainBikeRide:'ride', GravelRide:'ride', EBikeRide:'ride', Velomobile:'ride', Handcycle:'ride',
    Run:'run', TrailRun:'run', VirtualRun:'run', Walk:'run', Hike:'run',
    WeightTraining:'gym', Workout:'gym', Crossfit:'gym', HighIntensityIntervalTraining:'gym', Yoga:'gym', Pilates:'gym', Elliptical:'gym', StairStepper:'gym',
    // Everything else with no natural home lands in Gym (time kept, name kept)
    // rather than being mislabelled a bike ride.
    Swim:'gym', Rowing:'gym', Kayaking:'gym', Canoeing:'gym', StandUpPaddling:'gym', Rock:'gym', Golf:'gym', Skateboard:'gym', Soccer:'gym'
  };
  function mapSport(a){
    var t = SPORT_MAP[a.sport_type || a.type];
    return t || 'gym';   // unknown → Gym (editable after); never a false bike ride
  }
  function stravaToRecord(a){
    var type = mapSport(a), startMs = Date.parse(a.start_date), sec = a.moving_time || a.elapsed_time || 0;
    var fields = {};
    var km = a.distance ? Math.round(a.distance / 1000 * 100) / 100 : null;
    if(km) fields.distanceKm = km;
    if(a.total_elevation_gain) fields.elevationM = Math.round(a.total_elevation_gain);
    if(a.average_watts) fields.avgPower = Math.round(a.average_watts);
    if(type === 'ride' && sec > 0 && km) fields.avgSpeedKmh = Math.round(km / (sec / 3600) * 10) / 10;
    if(type === 'run' && km && sec > 0) fields.paceSec = Math.round(sec / km);
    // TSS from Strava's normalised power (weighted_average_watts) at our FTP.
    var np = a.weighted_average_watts, tss = null;
    if(np && hasFtp() && sec > 0){ var IF = np / ftp; tss = Math.round(sec / 3600 * IF * IF * 100); }
    var rec = {
      id: startMs, type:type, day:dayKey(startMs), startDateMs:startMs,
      durationSec: sec, tss:tss, name: a.name || typeSpec(type).label, fields:fields,
      stravaActivityId: a.id, imported:true, savedAt: Date.now()
    };
    // The route shape, so the rider recognises the ride. Only GPS activities
    // carry one; the list endpoint returns it as map.summary_polyline.
    if(a.map && a.map.summary_polyline) rec.route = a.map.summary_polyline;
    // Summary heart rate, so the detail pane isn't missing HR entirely.
    if(a.average_heartrate) rec.avgHr = Math.round(a.average_heartrate);
    if(a.max_heartrate) rec.maxHr = Math.round(a.max_heartrate);
    // For the FTP check (08f): normalised power, and whether it came from a real
    // power meter — without one Strava *estimates* watts, which mustn't count.
    // Virtual rides (Zwift etc.) are indoor power, so they skip the outdoor allowance.
    if(type === 'ride'){
      if(np) fields.np = Math.round(np);
      rec.devWatts = !!a.device_watts;
      rec.virtual = (a.sport_type || a.type) === 'VirtualRide' || !!a.trainer;
    }
    return rec;
  }
  function showImportPanel(){
    if(!stravaConnected()){
      if(confirm('Connect to Strava to import your activities? You’ll come back here after.')) stravaConnect();
      return;
    }
    if(!stravaCanRead()){
      alert('This Strava connection can’t read your activities. Disconnect and reconnect, keeping "View data about your activities" ticked.');
      return;
    }
    els.logAdd.style.display = '';
    els.logAdd.innerHTML = '<div class="log-import"><h3>Import from Strava</h3><p class="log-import-msg">Fetching your recent activities…</p></div>';
    var days = 90;
    Promise.all([stravaFetchActivities(Date.now() - days * 86400000), rideAll()]).then(function(res){
      var acts = res[0], have = {};
      res[1].forEach(function(r){ markStravaHave(have, r); });
      var rows = acts.map(function(a){ return {a:a, rec:stravaToRecord(a), inLog: !!have[a.id]}; })
                     .sort(function(x, y){ return y.rec.startDateMs - x.rec.startDateMs; });
      renderImportRows(rows, days);
    }).catch(function(e){
      els.logAdd.querySelector('.log-import').innerHTML = '<h3>Import from Strava</h3><p class="log-error">' + (e && e.message || 'Couldn’t reach Strava.') + '</p>' +
        '<div class="log-form-actions"><button type="button" class="action-btn" id="impClose">Close</button></div>';
      els.logAdd.querySelector('#impClose').addEventListener('click', hideSide);
    });
  }
  function fmtDayShort(ms){
    var d = new Date(ms), mons = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return d.getDate() + ' ' + mons[d.getMonth()];
  }
  function renderImportRows(rows, days){
    var newCount = rows.filter(function(r){ return !r.inLog; }).length;
    var body = rows.length ? rows.map(function(r, i){
      return '<label class="imp-row' + (r.inLog ? ' in-log' : '') + '">' +
        '<input type="checkbox" data-i="' + i + '"' + (r.inLog ? ' disabled' : ' checked') + '>' +
        '<span class="imp-date">' + fmtDayShort(r.rec.startDateMs) + '</span>' +
        '<span class="imp-dot" style="--c:' + typeSpec(r.rec.type).color + '"></span>' +
        '<span class="imp-type">' + typeSpec(r.rec.type).label + '</span>' +
        '<span class="imp-name">' + esc(r.a.name || typeSpec(r.rec.type).label) + '</span>' +
        (r.inLog ? '<span class="imp-tag">in log</span>' : '') +
      '</label>';
    }).join('') : '<p class="log-import-msg">No activities in the last ' + days + ' days.</p>';
    els.logAdd.querySelector('.log-import').innerHTML =
      '<h3>Import from Strava <span class="imp-count">' + newCount + ' new · last ' + days + ' days</span></h3>' +
      (newCount ? '<div class="imp-bulk"><button type="button" class="imp-link" id="impAll">Select all</button><button type="button" class="imp-link" id="impNone">Clear selection</button></div>' : '') +
      '<div class="imp-list">' + body + '</div>' +
      '<div class="log-form-actions">' +
        (newCount ? '<button type="button" class="action-btn primary" id="impSave">Import selected</button>' : '') +
        '<button type="button" class="action-btn" id="impClose">Close</button>' +
      '</div>';
    var listEl = els.logAdd.querySelector('.imp-list');
    function boxes(){ return [].slice.call(listEl.querySelectorAll('input[type=checkbox]:not([disabled])')); }
    var all = els.logAdd.querySelector('#impAll'); if(all) all.addEventListener('click', function(){ boxes().forEach(function(b){ b.checked = true; }); });
    var none = els.logAdd.querySelector('#impNone'); if(none) none.addEventListener('click', function(){ boxes().forEach(function(b){ b.checked = false; }); });
    els.logAdd.querySelector('#impClose').addEventListener('click', hideSide);
    var save = els.logAdd.querySelector('#impSave');
    if(save) save.addEventListener('click', function(){
      var picked = boxes().filter(function(b){ return b.checked; }).map(function(b){ return rows[+b.getAttribute('data-i')].rec; });
      if(!picked.length){ hideSide(); return; }
      save.disabled = true; save.textContent = 'Importing…';
      picked.reduce(function(p, rec){ return p.then(function(){ return rideSave(rec); }); }, Promise.resolve())
        .then(dedupeIndoorTwins)
        .then(function(){ hideSide(); renderLog(); refreshDoneMarks(); });
    });
  }
  els.logImportStrava.addEventListener('click', showImportPanel);

  els.logBtn.addEventListener('click', openLog);
  els.logCloseBtn.addEventListener('click', closeLog);
  els.logPrev.addEventListener('click', function(){ shiftLogMonth(-1); });
  els.logNext.addEventListener('click', function(){ shiftLogMonth(1); });
  document.addEventListener('keydown', function(e){
    if(e.key === 'Escape' && els.logModal.style.display !== 'none' && !mqMobile.matches) closeLog();   // on a phone it's a tab, not a window
  });
