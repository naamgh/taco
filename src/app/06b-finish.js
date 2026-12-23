  // ============================================================
  // FINISHING A RIDE: the Done moment and the summary
  // ============================================================
  // At zero the liquid floods back up and the ride screen says Done. The ride is
  // saved there and then. Tapping (or stopping pedalling) drains the colour one
  // last time and leaves the ride standing as blocks along the bottom, with the
  // numbers above. Ending early, or reopening a ride, goes straight to the summary.
  var DONE = {on:false, raf:0, poll:0, el:document.getElementById('liveDone')};
  var DONE_STOP = {minMs:2500, holdMs:3000, freshMs:3000};   // how "stopped pedalling" is judged
  function calmMotion(){ return LV.calm.matches; }

  // The water line used on the way up and on the way down.
  function waterPath(W, y, H, t, amp){
    var d = 'M0 ' + H, wide = W > 600;
    for(var i = 0; i <= 24; i++){
      var u = i / 24;
      d += 'L' + (W * u).toFixed(1) + ' ' + (y + Math.sin(u * (wide ? 11 : 5) + t * 1.5) * amp + Math.sin(u * (wide ? 17 : 8) - t * 1.1) * amp * 0.5).toFixed(1);
    }
    return 'path("' + d + 'L' + W + ' ' + H + 'Z")';
  }
  function animateDone(ms, frame, end){
    if(DONE.raf) cancelAnimationFrame(DONE.raf);
    if(calmMotion()){ DONE.raf = 0; frame(1, 0); end(); return; }
    var t0 = now();
    (function step(){
      var t = now() - t0, u = Math.min(1, t / ms);
      frame(u, t / 1000);
      if(u < 1) DONE.raf = requestAnimationFrame(step); else { DONE.raf = 0; end(); }
    })();
  }

  function showDone(){
    var wo = liveState.workout, zone = wo && ZONES[wo.zone] ? wo.zone : 'endurance', el = DONE.el;
    DONE.on = true;
    DONE.leaving = false;
    DONE.sinceMs = now();
    DONE.stoppedAt = 0;
    el.style.setProperty('--z', 'var(--c-' + zone + ')');
    el.style.setProperty('--zi', 'var(--on-' + zone + ')');
    document.getElementById('doneName').textContent = wo ? wo.name : 'Your ride';
    document.getElementById('doneHint').hidden = !trainerState.connected;
    // The workout's skyline comes along, minus any watt labels.
    var sky = document.getElementById('doneSky');
    sky.innerHTML = LV.sky[0].ahead.innerHTML;
    [].forEach.call(sky.querySelectorAll('text'), function(n){ n.parentNode.removeChild(n); });
    [].forEach.call(sky.querySelectorAll('[data-i]'), function(n){ n.setAttribute('opacity', 0.24); });
    el.hidden = false;
    var W = el.clientWidth, H = el.clientHeight;
    animateDone(1100, function(u, t){
      var e = 1 - Math.pow(1 - u, 3);
      el.style.clipPath = u < 1 ? waterPath(W, H + 20 - (H + 50) * e, H, t, 8) : '';
    }, function(){ els.livePlayer.style.display = 'none'; });
    document.getElementById('doneBtn').focus({preventScroll:true});
    // Something light to spin against instead of the pedals falling away.
    if(trainerState.connected && trainerState.controlChar && hasFtp()) setErgTarget(watts(45));
    if(DONE.poll) clearInterval(DONE.poll);
    DONE.poll = setInterval(pollDone, 250);
  }
  // Stopped pedalling = ready to look. Only readings that are arriving count, so
  // a trainer that drops out never moves the screen on by itself.
  function pollDone(){
    if(!DONE.on || DONE.leaving) return;
    var t = now(), pw = liveReadouts.power, cad = liveReadouts.cadence;
    var fresh = trainerState.connected && t - liveReadouts.trainerAtMs <= DONE_STOP.freshMs;
    var still = fresh && ((cad !== null && cad === 0) || (cad === null && pw !== null && pw <= AUTO_PAUSE.power));
    if(!still){ DONE.stoppedAt = 0; return; }
    if(!DONE.stoppedAt) DONE.stoppedAt = t;
    if(t - DONE.stoppedAt >= DONE_STOP.holdMs && t - DONE.sinceMs >= DONE_STOP.minMs) leaveDone();
  }
  function leaveDone(){
    if(!DONE.on || DONE.leaving) return;
    DONE.leaving = true;
    clearInterval(DONE.poll); DONE.poll = 0;
    releaseWakeLock();
    if(trainerState.connected && trainerState.controlChar) stopTrainer();
    els.livePlayer.style.display = 'none';
    showSummary({fromDone:true});
    var el = DONE.el, W = el.clientWidth, H = el.clientHeight, landed = false;
    animateDone(1700, function(u, t){
      var e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
      el.style.clipPath = waterPath(W, -20 + (H + 40) * e, H, t, 4 + 8 * (1 - u));
      countSummary((u - 0.25) / 0.75);
      if(u > 0.72 && !landed){ landed = true; SUM.kick = now(); }   // the colour reaches the blocks
    }, function(){
      el.hidden = true; el.style.clipPath = '';
      DONE.on = DONE.leaving = false;
      countSummary(1);
      els.summaryCloseBtn.focus({preventScroll:true});
    });
  }
  document.getElementById('doneBtn').addEventListener('click', leaveDone);
  // Before the summary's own Escape handler, so one press doesn't do both.
  document.addEventListener('keydown', function(e){
    if(e.key === 'Escape' && DONE.on){ e.preventDefault(); e.stopImmediatePropagation(); leaveDone(); }
  }, true);

  // ---- the ride as blocks ----
  // One block per planned leg, as it was actually ridden: height is real power,
  // colour is the zone it landed in. `work` marks the efforts, which ripple.
  var RIDE_BIN = 10;
  function riddenBlocks(){
    var s = liveState.samples, n = s.length, f = rideFtp(), wo = liveState.workout, main = wo ? wo.zone : null;
    var hasP = s.some(function(x){ return x.power; });
    function mean(a, b){ var t = 0, c = 0; for(var i = a; i < b; i++) if(s[i].power !== null && s[i].power !== undefined){ t += s[i].power; c++; } return c ? t / c : null; }
    // A hair either side of a boundary still counts as the zone that was asked for.
    function zoneOf(w, asked){
      if(w === null || !f) return ZONES[asked] ? asked : 'recovery';
      var p = w / f * 100;
      if(ZONES[asked] && asked !== 'test' && (zoneForPct(p - 3) === asked || zoneForPct(p + 3) === asked)) return asked;
      return zoneForPct(p);
    }
    var laps = (liveState.laps || []).filter(function(l){ return l.end > l.start && l.start < n; });
    // A ride saved without intervals: line it up with the plan it followed.
    if(!laps.length && wo){
      var at = 0, i0 = 0;
      expandBlocks(wo.blocks).forEach(function(b){
        at += Math.round(b.min * 60);
        var i1 = i0;
        while(i1 < n && (s[i1].p || i1 + 1) <= at) i1++;
        if(i1 > i0) laps.push({start:i0, end:i1, type:b.type, pct:b.pct, prep:!!b.prep, work:!!b.work});
        i0 = i1;
      });
    }
    if(!laps.length) laps = [{start:0, end:n, type:main, work:false}];
    var secs = {}, list = laps.map(function(l){
      var end = Math.min(n, l.end), pts = [], a;
      for(a = l.start; a < end; a += RIDE_BIN){
        var b = Math.min(end, a + RIDE_BIN), w = mean(a, b), z = zoneOf(w, l.type);
        pts.push(w);
        if(w !== null) secs[z] = (secs[z] || 0) + b - a;
      }
      var avg = mean(l.start, end);
      return {start:l.start, end:end, pts:pts, avg:avg, pct:l.pct, zone:zoneOf(avg, l.type), work:!l.prep && !!(l.work || l.type === main || l.type === 'test')};
    });
    return {list:list, secs:secs, total:n, hasPower:hasP};
  }

  // Quick to draw every frame: only the efforts are redrawn once it has settled.
  var SUM = {kick:-1e9, raf:0, blocks:null};
  function drawRide(){
    var box = els.summaryRide, W = box.clientWidth, H = box.clientHeight, R = SUM.ride;
    SUM.blocks = null;
    if(!R || !R.total || !W || !H){ box.innerHTML = ''; return; }
    var small = W < 600, f = rideFtp(), gap = small ? 1.5 : 3, head = small ? 20 : 34, top = f ? f * 1.2 : 1;
    R.list.forEach(function(l){ l.pts.forEach(function(w){ if(w) top = Math.max(top, w); }); });
    // With no power recorded, the plan stands in for the shape.
    function y(w, pct){ return Math.min(H - 3, H - (R.hasPower ? (w || 0) / top : blockFrac(pct)) * (H - head)); }
    var B = R.list.map(function(l){
      var x0 = l.start / R.total * W + (l.start ? gap / 2 : 0), x1 = Math.max(l.end / R.total * W - (l.end < R.total ? gap / 2 : 0), x0 + 0.8);
      var n = Math.max(2, Math.ceil((x1 - x0) / (small ? 7 : 12))), ys = [], m = l.pts.length;
      for(var i = 0; i <= n; i++){
        // A light average hides the second-by-second flicker, not the shape.
        var c = (m - 1) * i / n, a = Math.max(0, Math.round(c - 2)), b = Math.min(m - 1, Math.round(c + 2)), t = 0, k = 0;
        for(var j = a; j <= b; j++) if(l.pts[j] !== null){ t += l.pts[j]; k++; }
        ys.push(y(k ? t / k : 0, l.pct));
      }
      return {x0:x0, x1:x1, ys:ys, work:l.work, r:Math.min(small ? 3 : 6, (x1 - x0) / 2), zone:l.zone, avg:l.avg};
    });
    var px = small ? 0 : 32, out = B.map(function(b){ return '<path style="fill:var(--c-' + b.zone + ')"/>'; }).join('');
    if(px && R.hasPower) B.forEach(function(b){
      if(!b.work || b.avg === null) return;
      var text = Math.round(b.avg) + ' W', low = Math.max.apply(null, b.ys);
      if(b.x1 - b.x0 > text.length * px * 0.44 + 10 && H - low > px + 24) out += '<text x="' + ((b.x0 + b.x1) / 2).toFixed(1) + '" y="' + (H - 14) + '" text-anchor="middle" font-size="' + px + '" style="fill:var(--on-' + b.zone + ')">' + text + '</text>';
    });
    box.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Your power and heart rate over the ride">' + out + ridePulse(W, H, small) + '</svg>';
    [].forEach.call(box.querySelectorAll('path'), function(n, i){ if(B[i]) B[i].el = n; });
    SUM.blocks = B; SUM.small = small; SUM.H = H;
    B.forEach(function(b){ blockPath(b, 0, 0); });
  }
  // Heart rate over the top. It never moves.
  function ridePulse(W, H, small){
    var s = liveState.samples, n = s.length, step = Math.max(1, Math.round(n / (W / 3))), pts = [], lo = 1e9, hi = 0;
    for(var i = 0; i < n; i += step){
      var t = 0, c = 0;
      for(var j = i; j < Math.min(n, i + step); j++) if(s[j].hr){ t += s[j].hr; c++; }
      var v = c ? t / c : null;
      pts.push(v);
      if(v !== null){ lo = Math.min(lo, v); hi = Math.max(hi, v); }
    }
    if(!hi) return '';
    lo = Math.min(lo, 90); hi = Math.max(hi, lo + 60);
    var d = '', pen = false;
    pts.forEach(function(v, i){
      if(v === null){ pen = false; return; }
      d += (pen ? 'L' : 'M') + ((i + 0.5) / pts.length * W).toFixed(1) + ' ' + (H * 0.8 - (v - lo) / (hi - lo) * H * 0.64).toFixed(1);
      pen = true;
    });
    return '<path d="' + d + '" fill="none" stroke="currentColor" stroke-width="' + (small ? 2.5 : 4) + '" stroke-linejoin="round" stroke-linecap="round"/>';
  }
  function blockPath(b, amp, t){
    var n = b.ys.length - 1, H = SUM.H, wl = SUM.small ? 74 : 150, r = b.r, p = b.ys.map(function(y, k){
      var x = b.x0 + (b.x1 - b.x0) * k / n;
      return [x, amp ? Math.min(H - 3, y - amp * (Math.sin((x / wl - t * 0.5) * 6.283) * 0.72 + Math.sin((x / wl * 1.7 + t * 0.36) * 6.283) * 0.28)) : y];
    });
    function f(v){ return v.toFixed(1); }
    var a = p[0], z = p[n], d = 'M' + f(a[0]) + ' ' + (H + 2) + 'L' + f(a[0]) + ' ' + f(a[1] + r) + 'Q' + f(a[0]) + ' ' + f(a[1]) + ' ' + f(a[0] + r) + ' ' + f(a[1]);
    for(var k = 1; k < n; k++){
      var q = p[k], nx = p[k + 1];
      if(q[0] > b.x0 + r && q[0] < b.x1 - r) d += 'Q' + f(q[0]) + ' ' + f(q[1]) + ' ' + f((q[0] + Math.min(nx[0], b.x1 - r)) / 2) + ' ' + f((q[1] + nx[1]) / 2);
    }
    b.el.setAttribute('d', d + 'L' + f(z[0] - r) + ' ' + f(z[1]) + 'Q' + f(z[0]) + ' ' + f(z[1]) + ' ' + f(z[0]) + ' ' + f(z[1] + r) + 'L' + f(z[0]) + ' ' + (H + 2) + 'Z');
  }
  // A small swell as the colour lands, then a slow, shallow ripple. Efforts only:
  // warm-up, rests and cool-down are drawn once and left alone.
  function rippleFrame(){
    SUM.raf = 0;
    if(els.summaryModal.style.display === 'none') return;
    var t = now(), a = (t - SUM.kick) / 1000;
    if(SUM.blocks && a >= 0 && !calmMotion()){
      var amp = ((SUM.small ? 1.7 : 3) + (SUM.small ? 5 : 9) * Math.exp(-a / 1.6)) * Math.min(1, a / 0.5);
      SUM.blocks.forEach(function(b){ if(b.work) blockPath(b, amp, t / 1000); });
    }
    SUM.raf = requestAnimationFrame(rippleFrame);
  }

  // ---- numbers ----
  function countSummary(u){
    var e = 1 - Math.pow(1 - Math.max(0, Math.min(1, u)), 3);
    [].forEach.call(els.summaryModal.querySelectorAll('[data-n]'), function(n){ n.textContent = Math.round(+n.getAttribute('data-n') * e); });
  }
  // The big number fills the space beside the stats, whatever its length.
  function sizeHero(){
    var b = els.summaryTss, box = b.parentNode, w = box.clientWidth, h = box.clientHeight - b.offsetTop, text = b.textContent, em = 0;
    if(!w || h < 40) return;
    // Sized for the final number, so counting up doesn't make it jump.
    if(b.firstElementChild && b.firstElementChild.hasAttribute('data-n')) text = b.firstElementChild.getAttribute('data-n');
    for(var i = 0; i < text.length; i++) em += text[i] === ':' ? 0.27 : 0.51;
    b.style.fontSize = Math.floor(Math.min(w / Math.max(0.9, em), h / 0.86, 640)) + 'px';
  }
  function renderSummaryNumbers(st){
    var big = st.tss !== null;
    document.getElementById('summaryHeroLabel').textContent = big ? 'Training stress' : 'Ridden';
    els.summaryTss.innerHTML = big ? '<span data-n="' + st.tss + '">' + st.tss + '</span>' : clockText(st.duration);
    els.summaryGrid.innerHTML = [
      ['Normalised', st.np, 'W'], ['Average power', st.avgPower, 'W', 'Avg power'], ['Work', st.kj, 'kJ'],
      ['Heart rate', st.avgHr, 'bpm'], ['Max heart rate', st.maxHr, 'bpm', 'Max HR'], ['Cadence', st.avgCadence, 'rpm']
    ].map(function(r){
      var none = r[1] === null || r[1] === undefined;
      return '<div class="lv-num"><span>' + (r[3] ? '<span class="l-long">' + r[0] + '</span><span class="l-short">' + r[3] + '</span>' : r[0]) + '</span>' +
        '<b' + (none ? ' class="dash">\u2014' : '><span data-n="' + r[1] + '">' + r[1] + '</span><small>' + r[2] + '</small>') + '</b></div>';
    }).join('');
  }
  function zoneTimeHtml(R){
    if(!R.hasPower || !rideFtp()) return '';
    var zs = Object.keys(ZONES).filter(function(z){ return z !== 'test' && R.secs[z] >= 10; });
    if(!zs.length) return '';
    var top = zs.slice().sort(function(a, b){ return R.secs[b] - R.secs[a]; }).slice(0, 4);
    return '<p class="sum-l">Time in zone</p><div class="tz-bar">' + zs.map(function(z){ return '<i style="flex:' + R.secs[z] + ' 1 0;background:var(--c-' + z + ')"></i>'; }).join('') + '</div>' +
      '<div class="tz-key">' + zs.filter(function(z){ return top.indexOf(z) >= 0; }).map(function(z){
        return '<span' + (z === 'recovery' ? ' class="easy"' : '') + '><i style="background:var(--c-' + z + ')"></i>' + plainLabel(ZONES[z].label) + ' <b>' + clockText(R.secs[z]) + '</b></span>';
      }).join('') + '</div>';
  }

  // The same screen serves a ride that just finished and one reopened from
  // the log; `opts.fromLog` only changes which buttons show.
  function showSummary(opts){
    opts = opts || {};
    var stats = computeSummary(liveState.samples), wo = liveState.workout, m = els.summaryModal;
    var zone = wo ? wo.zone : liveState.zone, zoneDef = ZONES[zone] || null;
    m.style.setProperty('--z', zoneDef ? 'var(--c-' + zone + ')' : 'var(--text-strong)');
    m.style.setProperty('--zi', zoneDef ? 'var(--on-' + zone + ')' : 'var(--bg)');
    els.summaryWorkoutName.textContent = wo ? wo.name : 'Your ride';
    els.summaryMeta.textContent = (zoneDef ? plainLabel(zoneDef.label) + ', ' : '') + Math.max(1, Math.round(stats.duration / 60)) + ' min. ' +
      (liveState.startDateMs ? fmtRideDate(liveState.startDateMs) : '');
    SUM.ride = riddenBlocks();
    renderSummaryNumbers(stats);
    var test = !!(wo && wo.test);
    m.classList.toggle('is-test', test);
    els.summaryZones.innerHTML = test ? '' : zoneTimeHtml(SUM.ride);
    renderFtpEstimate();
    paintRpe();
    // Strava state for this ride: already synced (from the log, or earlier in
    // this session) shows the link; otherwise offer the sync. Not connected
    // yet? Connect and sync in one go — the ride is parked first, since the
    // consent round-trip reloads the page.
    var synced = !!liveState.stravaActivityId;
    els.summaryStravaBtn.style.display = synced ? 'none' : '';
    els.summaryStravaBtn.disabled = false;
    els.summaryStravaBtn.classList.remove('busy');
    els.summaryStravaText.textContent = stravaConnected() ? 'Sync to' : 'Connect & sync to';
    els.summaryStravaLink.style.display = synced ? '' : 'none';
    if(synced) els.summaryStravaLink.href = 'https://www.strava.com/activities/' + liveState.stravaActivityId;
    els.summaryStravaStatus.style.display = 'none';
    // From the log it's a Delete; fresh off a ride it's a Discard (the ride is
    // already saved by the time you're here, so discard removes it).
    els.summaryDeleteBtn.textContent = opts.fromLog ? 'Delete' : 'Discard';
    els.summaryCloseBtn.textContent = opts.fromLog ? 'Close' : 'Save';
    liveState.summaryFromLog = !!opts.fromLog;
    m.style.display = 'flex';
    m.scrollTop = 0;
    layoutSummary();
    SUM.kick = opts.fromDone ? 1e15 : now();   // from Done, the ripple waits for the colour to land
    if(opts.fromDone) countSummary(0);
    if(!SUM.raf) SUM.raf = requestAnimationFrame(rippleFrame);
    if(!opts.fromLog && !opts.fromDone) playFinishChime();   // Done has already played it
    if(!opts.fromLog) saveCurrentRide();                     // a no-op when Done has saved it
  }
  function layoutSummary(){
    if(els.summaryModal.style.display === 'none') return;
    sizeHero();
    drawRide();
  }
  window.addEventListener('resize', layoutSummary);
  if(window.ResizeObserver) new ResizeObserver(layoutSummary).observe(els.summaryRide);
  if(document.fonts && document.fonts.ready) document.fonts.ready.then(layoutSummary);

