  // ---------- ONE ACTIVITY ----------
  // The page behind a calendar entry: outside rides, runs and gym sessions, the
  // form that edits them, and planned sessions. A full page above the tab bar on
  // a phone, a panel on desktop. Indoor rides recorded on this device skip it
  // and open their summary.
  var ACT = {view:null, back:null};   // view: detail | form | plan
  var ACT_X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg>';

  var ACT_STRAVA = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.387 17.944l-2.089-4.116h-3.065L15.387 24l5.15-10.172h-3.066m-7.008-5.599l2.836 5.598h4.172L10.463 0l-7 13.828h4.169" fill="#FC4C02"/></svg>';

  // The load this activity counts for, saying so when it is an estimate.
  function actLoadHtml(rec){
    var l = loadOf(rec); if(!l.v && rec.tss == null) return '';
    return '<div class="act-hero"><span>Training stress</span><b>' + l.v + '</b>' + (l.from === 'power' ? '' : '<small>Estimated from<br>' + (l.from === 'rating' ? 'your rating' : l.from) + '</small>') + '</div>';
  }

  function openEntry(rec){
    if(rec.type === 'indoor' && !rec.planned && rec.samples && rec.samples.length) openSavedRide(rec.id);
    else showDetail(rec);
  }
  function actEl(sel){ return els.actPage.querySelector(sel); }
  function actOpen(view, html, opts){
    opts = opts || {};
    var box = els.actPage;
    ACT.view = view; ACT.back = opts.back || null;
    box.style.setProperty('--z', opts.zone ? 'var(--c-' + opts.zone + ')' : 'var(--taco)');
    box.style.setProperty('--zi', opts.zone ? 'var(--on-' + opts.zone + ')' : 'var(--on-taco)');
    box.setAttribute('aria-label', opts.label || 'Activity');
    box.innerHTML = '<div class="act-in' + (opts.two ? ' two' : '') + '">' + html +
      '<button class="act-x" type="button" aria-label="' + (opts.back ? 'Back without saving' : 'Close') + '">' + ACT_X + '</button></div>';
    box.hidden = false; box.scrollTop = 0;
    els.logModal.inert = true;
    document.getElementById('appShell').inert = !mqMobile.matches;   // the phone's tabs stay live
    actEl('.act-x').focus({preventScroll:true});
  }
  function hideAct(){
    if(!ACT.view) return;
    ACT.view = ACT.back = null;
    els.actPage.hidden = true; els.actPage.innerHTML = '';
    els.logModal.inert = false; document.getElementById('appShell').inert = false;
    selectedId = null; markSelected();
  }
  function actLeave(){ if(ACT.back) ACT.back(); else hideAct(); }
  function actBand(name, sub, route){
    return '<header class="act-band"><h2' + (name.length > 20 ? ' class="long"' : '') + '>' + esc(name) + '</h2>' + (sub ? '<p>' + esc(sub) + '</p>' : '') + (route || '') + '</header>';
  }

  // The route as the page's picture. It draws itself in once, from the start dot.
  function actRoute(str){
    var pts = decodePolyline(str); if(pts.length < 2) return '';
    var W = 350, H = 210, pad = 7, k = Math.cos(pts[pts.length >> 1][0] * Math.PI / 180);
    var x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    pts = pts.map(function(p){ var q = [p[1] * k, -p[0]]; x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); return q; });
    var s = Math.min((W - 2 * pad) / ((x1 - x0) || 1e-6), (H - 2 * pad) / ((y1 - y0) || 1e-6));
    var ox = (W - (x1 - x0) * s) / 2, oy = (H - (y1 - y0) * s) / 2;
    var at = pts.map(function(q){ return (ox + (q[0] - x0) * s).toFixed(1) + ' ' + (oy + (q[1] - y0) * s).toFixed(1); });
    var dot = at[0].split(' ');
    return '<svg class="act-route" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Route"><path pathLength="1" d="M' + at.join('L') + '"/><circle cx="' + dot[0] + '" cy="' + dot[1] + '" r="5.5"/></svg>';
  }

  function actNums(rec){
    var out = [], f = rec.fields || {}, s = rec.stats || {};
    function add(label, v, unit, cls){
      if(v === null || v === undefined || v === '') return;
      out.push('<div' + (cls ? ' class="' + cls + '"' : '') + '><span>' + label + '</span><b>' + esc(v) + (unit ? '<small>' + unit + '</small>' : '') + '</b></div>');
    }
    if(rec.type === 'indoor'){
      add('Duration', secToClock(rec.durationSec)); add('Normalised', s.np, 'W'); add('Avg power', s.avgPower, 'W');
      add('Work', s.kj, 'kJ'); add('Avg HR', s.avgHr, 'bpm'); add('Cadence', s.avgCadence, 'rpm');
      return out.join('');
    }
    add('Distance', f.distanceKm || null, 'km'); add('Duration', secToClock(rec.durationSec));
    if(rec.type === 'run') add('Pace', f.paceSec ? secToClock(f.paceSec) : null, '/km');
    if(rec.type === 'ride') add('Avg speed', f.avgSpeedKmh || null, 'km/h');
    add('Elevation', f.elevationM || null, 'm'); add('Avg power', f.avgPower || null, 'W'); add('Avg HR', rec.avgHr || null, 'bpm');
    if(f.groups && f.groups.length) add('Focus', f.groups.map(gymLabel).join(', '), '', 'wide');
    return out.join('');
  }

  // The bar shows the whole ride; only its two main zones are named.
  function actHrHtml(hr, ref){
    var secs = HR_ZONES.map(function(){ return 0; });
    hr.forEach(function(v){ secs[hrZoneOf(v, ref)]++; });
    var rows = HR_ZONES.map(function(z, i){ return {z:z, share:secs[i] / hr.length}; }).filter(function(r){ return r.share >= 0.005; });
    var top = rows.slice().sort(function(a, b){ return b.share - a.share; }).slice(0, 2);
    return '<p class="sum-l">Heart rate zones</p><div class="tz-bar">' + rows.map(function(r){ return '<i style="flex:' + r.share.toFixed(4) + ' 1 0;background:var(--c-' + r.z.key + ')"></i>'; }).join('') + '</div>' +
      '<div class="tz-key">' + top.map(function(r){ return '<span><i style="background:var(--c-' + r.z.key + ')"></i>' + r.z.label + ' <b>' + Math.round(r.share * 100) + '%</b></span>'; }).join('') + '</div>';
  }
  // The climbs, as a shadow behind the route. Stretched to one height whatever
  // the ride, like Strava does (his pick), so compare shapes, not sizes.
  function actHills(alt){
    var lo = Math.min.apply(null, alt), hi = Math.max.apply(null, alt), rg = Math.max(hi - lo, 5), n = alt.length;
    return '<svg class="act-hills" viewBox="0 0 1000 100" preserveAspectRatio="none" role="img" aria-label="Elevation, from ' + Math.round(lo) + ' to ' + Math.round(hi) + ' metres"><path d="M0 100L' +
      alt.map(function(v, i){ return (i / (n - 1) * 1000).toFixed(1) + ' ' + (1 + (hi - v) / rg * 78).toFixed(1); }).join('L') + 'L1000 100Z"/></svg>';
  }

  // Heart rate zones and hills both come from Strava's detail of the ride,
  // fetched once and kept on this device.
  function renderActStreams(rec){
    var box = actEl('#actHr'), band = actEl('.act-band'); if(!box) return;
    var outside = !!rec.route && rec.type !== 'indoor';
    function show(html){ if(box.isConnected){ box.innerHTML = html; box.hidden = !html; } }   // gone if the page has moved on
    function paint(){
      var hr = hrSeriesFor(rec), ref = maxHr || rec.maxHr;
      if(!hr || !hr.length) show('');
      else show(ref ? actHrHtml(hr, ref) : '<p class="act-quiet">Set your max HR to see heart rate zones.</p>');
      var alt = rec.streams && rec.streams.alt;
      if(outside && alt && band.isConnected && !band.querySelector('.act-hills')) band.insertAdjacentHTML('afterbegin', actHills(alt));
    }
    var hasHr = !!hrSeriesFor(rec);
    // Rides opened before elevation was kept have streams without `alt`.
    var need = rec.streams ? outside && rec.streams.alt === undefined : outside || !hasHr;
    paint();
    if(!need || !rec.stravaActivityId || typeof stravaCanRead !== 'function' || !stravaCanRead()) return;
    if(!hasHr && !rec.streams) show('<p class="act-quiet">Loading heart rate</p>');
    stravaFetchStreams(rec.stravaActivityId).then(function(sr){
      if(sr){ rec.streams = sr; ridePatch(rec.id, {streams:sr}); }
      paint();
    }).catch(function(e){
      console.log('Ride detail not loaded:', e && e.message);
      if(!hasHr && !rec.streams) show('<p class="act-quiet">Couldn\u2019t load heart rate from Strava.</p>');
    });
  }

  function showDetail(rec){
    if(rec.planned){ showPlanDetail(rec); return; }
    var indoor = rec.type === 'indoor', label = indoor ? 'Indoor ride' : typeSpec(rec.type).label;
    var strava = rec.stravaActivityId
      ? '<a class="act-pill grow" href="https://www.strava.com/activities/' + rec.stravaActivityId + '" target="_blank" rel="noopener noreferrer">' + ACT_STRAVA + '<span>View on Strava</span></a>' : '';
    var route = rec.route ? actRoute(rec.route) : '';
    actOpen('detail',
      actBand(entryName(rec), label + ', ' + prettyDate(rec.day), route) +
      '<div class="act-main">' +
        '<div class="act-top">' + actLoadHtml(rec) +
          '<div class="act-nums">' + actNums(rec) + '</div></div>' +
        '<section id="actHr" hidden></section>' +
        '<section id="actRpe">' + rpeLadderHtml() + '</section>' +
        (rec.note ? '<p class="act-note">' + esc(rec.note) + '</p>' : '') +
        '<div class="act-acts">' + (indoor ? '<button class="act-pill" type="button" id="actDelete">Delete</button>' : '<button class="act-pill" type="button" id="actEdit">Edit</button>') + strava + '</div>' +
      '</div>', {two:!!route, zone:indoor && ZONES[rec.zone] ? rec.zone : null, label:entryName(rec)});
    selectedId = rec.id; markSelected();
    paintRpeLadder(actEl('#actRpe'), rec.rpe);
    renderActStreams(rec);
    actEl('#actRpe').addEventListener('click', function(e){
      var b = e.target.closest('[data-rpe]'); if(!b) return;
      var v = +b.getAttribute('data-rpe');
      rec.rpe = rec.rpe === v ? null : v;   // tap again to clear
      paintRpeLadder(this, rec.rpe);
      var h = actEl('.act-hero'); if(h) h.remove();   // the rating can change an estimated load
      actEl('.act-top').insertAdjacentHTML('afterbegin', actLoadHtml(rec));
      ridePatch(rec.id, {rpe:rec.rpe}).then(function(){ renderLog(); refreshDoneMarks(); refreshReadiness(); });
    });
    var edit = actEl('#actEdit'); if(edit) edit.addEventListener('click', function(){ showLogForm(rec); });
    var del = actEl('#actDelete'); if(del) del.addEventListener('click', function(){ deleteActivity(rec.id); });
  }
  function deleteActivity(id){
    if(!confirm('Delete this activity?')) return;
    rideDelete(id).then(function(){ hideAct(); renderLog(); refreshDoneMarks(); });
  }

  // A planned session: find a workout for it, move it, or remove it.
  function showPlanDetail(rec){
    var label = rec.type === 'indoor' ? 'indoor ride' : rec.type === 'other' ? ((rec.plan && rec.plan.label) || 'session') : typeSpec(rec.type).label.toLowerCase();
    actOpen('plan',
      actBand(entryName(rec), 'Planned ' + label + ', ' + prettyDate(rec.day)) +
      '<div class="act-main">' + planBrowseHtml(rec) +
        '<div class="act-rows"><label><span>Date</span><input type="date" id="actPlanDate" value="' + rec.day + '"></label></div>' +
        '<button class="act-del" type="button" id="actDelete">Remove from calendar</button>' +
      '</div>', {zone:rec.type === 'indoor' && ZONES[rec.zone] ? rec.zone : null, label:entryName(rec)});
    selectedId = rec.id; markSelected();
    var durs = actEl('.act-chips');
    if(durs) durs.addEventListener('click', function(e){
      var b = e.target.closest('[data-dur]'); if(b) browsePlanZone(planBase(rec), +b.getAttribute('data-dur') || null);
    });
    actEl('#actDelete').addEventListener('click', function(){
      rideDelete(rec.id).then(function(){ hideAct(); renderLog(); });   // a plan is quick to remake, so no prompt
    });
    actEl('#actPlanDate').addEventListener('change', function(){
      var day = this.value; if(!day) return;
      var p = day.split('-').map(Number), noon = new Date(p[0], p[1] - 1, p[2], 12, 0, 0).getTime();
      ridePatch(rec.id, {day: day, startDateMs: noon}).then(function(){ rec.day = day; rec.startDateMs = noon; renderLog(); showPlanDetail(rec); });
    });
  }
  // The library filter an indoor plan maps to. Recovery has no library zone, so
  // it means the easiest endurance rides.
  function planBase(rec){
    var z = rec.zone, fz = FILTER_ZONES.indexOf(z) >= 0 ? z : (z === 'recovery' ? 'endurance' : null);
    return {zone: fz, spice: (z === 'recovery') ? 1 : null};
  }
  // Durations that actually have a workout for this zone (+ spice), so every
  // button lands on results.
  function planDurations(base){
    var set = {};
    WORKOUTS.forEach(function(w){
      if(w.zone === 'test') return;
      if(base.zone !== null && w.zone !== base.zone) return;
      if(base.spice !== null && SPICE_GROUPS[spiceGroupOf(base.spice)].indexOf(w.spice) < 0) return;
      set[w.durationMin] = true;
    });
    return Object.keys(set).map(Number).sort(function(a, b){ return a - b; });
  }
  function planBrowseHtml(rec){
    if(rec.type !== 'indoor') return '';
    return '<p class="sum-l">Find a workout for it</p><div class="act-chips">' + planDurations(planBase(rec)).map(function(d){
      return '<button type="button" data-dur="' + d + '">' + d + ' min</button>'; }).join('') + '<button type="button" data-dur="0">Any length</button></div>';
  }
  // Apply the filter and jump back to the library; clears the rest so the list
  // isn't accidentally empty.
  function browsePlanZone(base, duration){
    if(LOG_MODE){   // hand the same filter to the full app
      location.href = APP_URL + '#browse=' + encodeURIComponent([base.zone || '', base.spice != null ? base.spice : '', duration || ''].join(','));
      return;
    }
    filters.zone = base.zone; filters.spice = base.spice != null ? spiceGroupOf(base.spice) : null; filters.duration = duration || null; filters.shape = null;
    filters.search = ''; filters.starredOnly = false;
    if(els.searchBox) els.searchBox.value = '';
    renderFilters(); renderWorkoutCards();
    hideAct(); hideSide(); closeLog(); setMobileTab('workouts');
  }

  // ---- the form ----
  // Edits a ride, run or gym session. Also logs a new one when the seed has no
  // id (nothing in the app opens it that way at the moment).
  function showLogForm(seed){
    var editing = !!seed.id;
    var type = seed.type && MANUAL_TYPES[seed.type] ? seed.type : 'ride';   // old 'outdoor' records are rides
    var rpe = seed.rpe || null;
    var groups = (seed.fields && seed.fields.groups) ? seed.fields.groups.slice() : [];
    var noun = function(){ return type === 'gym' ? 'gym session' : typeSpec(type).label.toLowerCase(); };
    var trioTouched = [];   // recency order of the distance/rate/time fields

    function row(label, input, unit){ return '<label><span>' + label + '</span><span class="act-field">' + input + (unit ? '<em>' + unit + '</em>' : '') + '</span></label>'; }
    function fieldInput(f){
      var sf = seed.fields || {};
      if(f.kind === 'multi'){
        return '<div class="act-multi"><p class="sum-l">' + f.label + '</p><div class="act-chips" id="lf_' + f.key + '">' + f.options.map(function(o){
          return '<button type="button" data-g="' + o[0] + '" aria-pressed="' + (groups.indexOf(o[0]) >= 0) + '">' + o[1] + '</button>'; }).join('') + '</div></div>';
      }
      var val = f.kind === 'time' ? (seed.durationSec ? secToClock(seed.durationSec) : '') : f.kind === 'pace' ? (sf.paceSec ? secToClock(sf.paceSec) : '') : (sf[f.key] !== undefined && sf[f.key] !== null ? sf[f.key] : '');
      var num = f.kind === 'num';
      return row(f.label, '<input ' + (num ? 'type="number" inputmode="decimal" min="0" step="any"' : 'type="text"') + ' id="lf_' + f.key + '"' +
        (f.trio ? ' data-trio="' + f.trio + '"' : '') + (f.rate ? ' data-rate="' + f.rate + '"' : '') +
        ' placeholder="' + (f.kind === 'time' ? 'h:mm:ss' : f.kind === 'pace' ? 'm:ss' : 'Add') + '" value="' + val + '">', f.unit);
    }

    actOpen('form',
      actBand((editing ? 'Edit ' : 'Log ') + (editing ? noun() : 'an activity')) +
      '<form class="act-main act-form" novalidate>' +
        (editing ? '' : '<div class="act-chips" id="lfType">' + Object.keys(MANUAL_TYPES).map(function(k){
          return '<button type="button" data-type="' + k + '" aria-pressed="' + (type === k) + '">' + MANUAL_TYPES[k].label + '</button>'; }).join('') + '</div>') +
        '<div class="act-rows">' +
          row('Name', '<input type="text" id="lfName" maxlength="60" placeholder="' + typeSpec(type).label + '" value="' + esc(seed.name || '') + '">') +
          row('Date', '<input type="date" id="lfDate" value="' + (seed.day || dayKey(Date.now())) + '">') +
          '<div id="lfFields"></div>' +
          row('Training stress', '<input type="number" inputmode="numeric" id="lfTss" min="0" max="999" placeholder="Add" value="' + (foreignTss(seed) ? '' : seed.tss || '') + '">') +
          row('Note', '<input class="txt" type="text" id="lfNote" maxlength="80" placeholder="Add" value="' + esc(seed.note || '') + '">') +
        '</div>' +
        '<section id="lfRpe">' + rpeLadderHtml() + '</section>' +
        '<p class="act-err" id="lfErr" role="alert" hidden></p>' +
        '<div class="act-acts"><button class="act-pill go" type="submit">Save</button></div>' +
        (editing ? '<button class="act-del" type="button" id="lfDelete">Delete ' + noun() + '</button>' : '') +
      '</form>', {back: editing ? function(){ showDetail(seed); } : null, label: editing ? 'Edit activity' : 'Log an activity'});

    // distance / rate / time reconcile: fill whichever the rider omitted.
    function wireTrio(){
      var box = actEl('#lfFields');
      var dEl = box.querySelector('[data-trio="dist"]'), rEl = box.querySelector('[data-trio="rate"]'), tEl = box.querySelector('[data-trio="time"]');
      if(!dEl || !tEl || !rEl) return;   // gym has no trio
      function num(el){ var v = parseFloat(el.value); return isNaN(v) ? null : v; }
      function recompute(changed){
        // Newest first. The two most-recently-touched fields are authoritative;
        // the third is the one we fill.
        trioTouched = [changed].concat(trioTouched.filter(function(x){ return x !== changed; }));
        var dist = num(dEl), time = clockToSec(tEl.value), rate = rEl.value.trim();
        var pace = rEl.getAttribute('data-rate') === 'pace';
        var rateVal = pace ? clockToSec(rate) : (rate === '' ? null : parseFloat(rate));
        var recent = trioTouched.slice(0, 2);
        var fill = ['dist','rate','time'].filter(function(x){ return recent.indexOf(x) < 0; })[0];
        if(fill === 'time' && dist && rateVal) tEl.value = secToClock(pace ? rateVal * dist : dist / rateVal * 3600);
        else if(fill === 'rate' && dist && time) rEl.value = pace ? secToClock(time / dist) : Math.round(dist / (time / 3600) * 10) / 10;
        else if(fill === 'dist' && rateVal && time) dEl.value = Math.round((pace ? time / rateVal : rateVal * (time / 3600)) * 100) / 100;
      }
      dEl.addEventListener('input', function(){ recompute('dist'); });
      rEl.addEventListener('input', function(){ recompute('rate'); });
      tEl.addEventListener('input', function(){ recompute('time'); });
    }
    function renderFields(){
      var box = actEl('#lfFields'); trioTouched = [];
      box.innerHTML = typeSpec(type).fields.map(fieldInput).join('');
      wireTrio();
    }
    renderFields();
    paintRpeLadder(actEl('#lfRpe'), rpe);
    var form = actEl('.act-form');
    form.addEventListener('click', function(e){
      var b;
      if((b = e.target.closest('[data-rpe]'))){
        var v = +b.getAttribute('data-rpe'); rpe = rpe === v ? null : v;
        paintRpeLadder(actEl('#lfRpe'), rpe);
      } else if((b = e.target.closest('[data-g]'))){
        var g = b.getAttribute('data-g'), i = groups.indexOf(g);
        if(i >= 0) groups.splice(i, 1); else groups.push(g);
        b.setAttribute('aria-pressed', i < 0);
      } else if((b = e.target.closest('[data-type]'))){
        type = b.getAttribute('data-type'); groups = [];
        [].forEach.call(form.querySelectorAll('[data-type]'), function(x){ x.setAttribute('aria-pressed', x === b); });
        actEl('#lfName').placeholder = typeSpec(type).label;
        renderFields();
      } else if(e.target.closest('#lfDelete')) deleteActivity(seed.id);
    });
    form.addEventListener('submit', function(e){
      e.preventDefault();
      function fail(msg, id){ var p = actEl('#lfErr'); p.textContent = msg; p.hidden = false; actEl(id).focus(); }
      var day = actEl('#lfDate').value;
      if(!day){ fail('Pick a date first.', '#lfDate'); return; }
      var spec = typeSpec(type), fields = {}, durationSec = null;
      spec.fields.forEach(function(f){
        if(f.kind === 'multi'){ if(groups.length) fields.groups = groups.slice(); return; }
        var el = actEl('#lf_' + f.key);
        if(f.kind === 'time'){ durationSec = clockToSec(el.value); return; }
        if(f.kind === 'pace'){ var pv = clockToSec(el.value); if(pv) fields.paceSec = pv; return; }
        var v = parseFloat(el.value); if(!isNaN(v)) fields[f.key] = v;
      });
      if(!(durationSec > 0)){ fail('Add a time so it counts toward your week.', '#lf_durationSec'); return; }
      var tss = parseInt(actEl('#lfTss').value, 10);
      var parts = day.split('-').map(Number);
      var noon = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0).getTime();
      // A record that's been saved keeps its timestamp unless the date was
      // actually changed (so an imported ride's real start time survives).
      var startMs = editing ? (day !== seed.day ? noon : seed.startDateMs) : noon + (Date.now() % 1000);
      var rec = {
        id: editing ? seed.id : startMs, type:type, day:day, startDateMs:startMs,
        durationSec: durationSec, tss: isNaN(tss) ? null : tss, rpe:rpe,
        note: actEl('#lfNote').value.trim() || null,
        name: actEl('#lfName').value.trim() || spec.label, fields: fields, savedAt: Date.now()
      };
      // Preserve the Strava link, route, HR and cached streams on an edit.
      ['stravaActivityId', 'imported', 'route', 'avgHr', 'maxHr', 'streams'].forEach(function(k){ if(seed[k] !== undefined && seed[k] !== null) rec[k] = seed[k]; });
      if(rec.tss !== null) rec.tssOwn = true;   // what's in the box is the rider's own number
      rideSave(rec).then(function(){ renderLog(); refreshDoneMarks(); showDetail(rec); });
    });
  }

  els.actPage.addEventListener('click', function(e){
    if(e.target.closest('.act-x')) actLeave();
    else if(e.target === els.actPage && ACT.view !== 'form') hideAct();   // a stray click mustn't lose an edit
  });
  // Changing tab on the phone leaves the page.
  document.addEventListener('click', function(e){ if(ACT.view && e.target.closest('.mtab')) hideAct(); }, true);
  document.addEventListener('keydown', function(e){
    if(!ACT.view) return;
    if(e.key === 'Escape') actLeave();
    e.stopImmediatePropagation();   // the pages underneath mustn't react
  }, true);
