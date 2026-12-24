  // ============================================================
  // TRAINING CHARTS
  // ============================================================
  // Everything is computed from the ride log. Load is TSS where a power ride
  // recorded it, otherwise estimated from RPE and duration — so runs and gym
  // sessions still count toward the picture. This file holds the sums, the
  // Fitness chart and the page's tabs; 08h lays the tabs out.
  var DAY_MS = 86400000;

  // A single load number, on the TSS scale, for any activity, and where it came
  // from. In order of trust:
  //   power       the ride's TSS
  //   rating      hours × (RPE/10)² × 100, an hour at 7 being about 49
  //   heart rate  the same sum with effort read from average heart rate: 60 bpm
  //               is no effort, 90% of max (about threshold) is an all-out hour.
  //               Needs a max heart rate.
  // A run from Strava can carry a TSS too, but it is running watts against the
  // cycling FTP, which reads far too hard. It only counts when there is no
  // rating or heart rate to go on. One typed in by hand (tssOwn) is trusted.
  function loadOf(a){
    var has = a.tss !== null && a.tss !== undefined;
    if(has && !foreignTss(a)) return {v:a.tss, from:'power'};
    var hrs = (a.durationSec || 0) / 3600, hr = a.avgHr || (a.stats && a.stats.avgHr);
    if(a.rpe && hrs) return {v:Math.round(hrs * a.rpe * a.rpe), from:'rating'};
    if(hr && hrs && maxHr){
      var f = Math.max(0, Math.min(1.1, (hr - 60) / (maxHr * 0.9 - 60)));
      return {v:Math.round(hrs * f * f * 100), from:'heart rate'};
    }
    return has ? {v:a.tss, from:'running power'} : {v:0, from:null};
  }
  function foreignTss(a){ return a.type !== 'ride' && a.type !== 'indoor' && !!a.stravaActivityId && !a.tssOwn; }
  // The load as shown: ~ marks an estimate, nothing when there is none.
  function loadText(a){ var l = loadOf(a); return l.v ? (l.from === 'power' ? '' : '~') + l.v : ''; }
  function effLoad(a){ return loadOf(a).v; }

  // CTL/ATL/TSB day by day from the first activity to today.
  //   CTL (Fitness) — 42-day exponential average of daily load
  //   ATL (Fatigue) — 7-day
  //   TSB (Form)    — yesterday's Fitness minus yesterday's Fatigue
  function computePMC(acts){
    if(!acts.length) return {series:[], today:null};
    var byDay = {};
    acts.forEach(function(a){ byDay[a.day] = (byDay[a.day] || 0) + effLoad(a); });
    var first = new Date(acts[0].startDateMs); first.setHours(0,0,0,0);
    var today = new Date(); today.setHours(0,0,0,0);
    var series = [], ctl = 0, atl = 0;
    // Step by calendar day with setDate rather than a fixed 24h: a daylight-
    // saving day is 23/25h, and adding DAY_MS across it would skip or double a
    // local day in the running averages.
    var d = new Date(first.getTime()), endMs = today.getTime();
    while(d.getTime() <= endMs){
      var prevCtl = ctl, prevAtl = atl;
      var load = byDay[dayKey(d.getTime())] || 0;
      ctl = ctl + (load - ctl) / 42;
      atl = atl + (load - atl) / 7;
      series.push({t:d.getTime(), load:load, ctl:ctl, atl:atl, tsb:prevCtl - prevAtl});
      d.setDate(d.getDate() + 1);
    }
    var last = series[series.length - 1];
    return {series:series, today:{ctl:Math.round(last.ctl), atl:Math.round(last.atl), tsb:Math.round(last.tsb)}};
  }

  function mondayOf(ms){ var d = new Date(ms); d.setHours(0,0,0,0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); }
  function weekStats(acts, weekStartMs){
    // Week end via setDate (DST-safe): + 7 * DAY_MS would land an hour off
    // across a daylight-saving change and mis-bin a ride near the boundary.
    var endD = new Date(weekStartMs); endD.setDate(endD.getDate() + 7);
    var end = endD.getTime(), tss = 0, sec = 0, n = 0;
    acts.forEach(function(a){
      if(a.startDateMs >= weekStartMs && a.startDateMs < end){ tss += effLoad(a); sec += a.durationSec || 0; n++; }
    });
    return {tss:tss, sec:sec, n:n};
  }

  // Best average power for each target duration, across every ride with
  // samples. Also flags a target where the most recent ride beat all before it.
  var PC_TARGETS = [[15,'15s'],[30,'30s'],[60,'1m'],[120,'2m'],[300,'5m'],[480,'8m'],[1200,'20m'],[3600,'60m']];
  function bestForRide(powers, d){
    if(powers.length < d) return null;
    var sum = 0, i;
    for(i = 0; i < d; i++) sum += powers[i] || 0;
    var best = sum;
    for(i = d; i < powers.length; i++){ sum += (powers[i] || 0) - (powers[i - d] || 0); if(sum > best) best = sum; }
    return best / d;
  }
  // Best average power at each PB duration, keyed by seconds — a *light* per-ride
  // summary (~8 numbers) that SYNCS, unlike the raw `samples` array which cloud
  // sync strips out. Stamped on save (rideRecordFromLive) and backfilled for old
  // rides (pbBackfill), so the power curve is identical on every device.
  function pbCurveFor(samples){
    if(!samples || !samples.length) return null;
    var powers = samples.map(function(s){ return s.power || 0; }), out = {}, any = false;
    PC_TARGETS.forEach(function(tg){
      var b = bestForRide(powers, tg[0]);
      if(b !== null && b > 0){ out[tg[0]] = Math.round(b); any = true; }
    });
    return any ? out : null;
  }
  function powerCurve(acts){
    // Prefer the stored pbCurve (light, synced); fall back to computing from raw
    // samples for any ride that predates the summary and still has them locally.
    var rides = acts.filter(function(a){ return a.pbCurve || (a.samples && a.samples.length); })
                    .sort(function(a, b){ return a.startDateMs - b.startDateMs; });
    var overall = PC_TARGETS.map(function(){ return null; });
    var prs = [];
    rides.forEach(function(r, ri){
      var pc = r.pbCurve || pbCurveFor(r.samples) || {};
      PC_TARGETS.forEach(function(tg, i){
        var b = pc[tg[0]];
        if(b === undefined || b === null) return;
        // A new best from the newest ride is a PR (only when there was prior data to beat).
        if(ri === rides.length - 1 && overall[i] !== null && b > overall[i].w + 0.5){
          prs.push({label:tg[1], w:Math.round(b), prev:Math.round(overall[i].w)});
        }
        if(overall[i] === null || b > overall[i].w){ overall[i] = {w:b, t:r.startDateMs}; }
      });
    });
    return {points:overall, prs:prs, rides:rides.length};
  }

  // ---- drawing ----
  function cssVar(name){ return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  // Theme-aware gridline colour (ink at low alpha — visible in both themes,
  // unlike the old hardcoded white which vanished on the light default).
  function gridColor(){ return 'rgba(' + (cssVar('--ink-rgb') || '128,128,128') + ',0.09)'; }
  // A soft tint from a design token, so chart fills read as the app's zone/ink
  // tints rather than one-off rgba literals.
  function tint(name, a){
    var c = cssVar(name);
    if(c && c.charAt(0) === '#'){
      var h = c.slice(1); if(h.length === 3) h = h[0]+h[0]+h[1]+h[1]+h[2]+h[2];
      var n = parseInt(h, 16);
      return 'rgba(' + ((n>>16)&255) + ',' + ((n>>8)&255) + ',' + (n&255) + ',' + a + ')';
    }
    return c || 'rgba(128,128,128,' + a + ')';
  }
  function setupCanvas(cv, w, h){
    var dpr = Math.min(3, window.devicePixelRatio || 1);
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    cv.style.width = w + 'px'; cv.style.height = h + 'px';
    var ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }
  function niceMax(v){ if(v <= 0) return 10; var p = Math.pow(10, Math.floor(Math.log10(v))); var f = v / p; return (f <= 1 ? 1 : f <= 1.5 ? 1.5 : f <= 2 ? 2 : f <= 3 ? 3 : f <= 4 ? 4 : f <= 5 ? 5 : f <= 6 ? 6 : f <= 8 ? 8 : 10) * p; }
  function roundRect(ctx, x, y, w, h, r){ r = Math.min(r, h/2, w/2); ctx.beginPath(); ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r); ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath(); }

  function rangeView(series, rangeDays){ return rangeDays ? series.slice(Math.max(0, series.length - rangeDays)) : series; }
  function monthTicks(ctx, view, x, H, faint){
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    var mons = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'], lastM = -1;
    view.forEach(function(d){ var dt = new Date(d.t); if(dt.getMonth() !== lastM && dt.getDate() <= 7){ lastM = dt.getMonth(); ctx.fillStyle = faint; ctx.fillText(mons[dt.getMonth()], x(d.t), H - 8); } });
  }

  // Fitness (CTL) and Fatigue (ATL) share one axis, scaled to just those two so
  // the lines fill the chart. The vertical gap between them is Form — shaded
  // green where fitness leads (fresh), red where fatigue leads (buried).
  // The Fitness/Fatigue chart paints itself in on appearance: the axes hold
  // still while the Form shading, both lines, and month ticks are revealed
  // left-to-right by a growing clip, on an ease-out — so the data looks drawn
  // on rather than snapped in. Honours prefers-reduced-motion.
  var fitAnim = null;
  function drawFitness(cv, series, rangeDays, noAnim){
    var W = cv.clientWidth || 720, H = W < 600 ? 250 : 400, ctx = setupCanvas(cv, W, H);
    var padL = 34, padR = 12, padT = 12, padB = 26, thick = 2;
    var accent = cssVar('--accent') || '#6E8BFF';
    var faint = cssVar('--text-faint') || '#7E869E', grid = gridColor();
    var freshFill = tint('--ok', 0.34), fatigFill = tint('--danger', 0.30);
    if(fitAnim){ cancelAnimationFrame(fitAnim); fitAnim = null; }
    if(series.length < 2){ ctx.clearRect(0, 0, W, H); ctx.fillStyle = faint; ctx.font = '13px ' + IMG_SANS; ctx.textAlign = 'center'; ctx.fillText('Not enough history yet', W/2, H/2); return; }
    var view = rangeView(series, rangeDays);
    var t0 = view[0].t, t1 = view[view.length - 1].t, span = Math.max(1, t1 - t0);
    var vMax = niceMax(Math.max.apply(null, view.map(function(d){ return Math.max(d.ctl, d.atl); })) || 10);
    function x(t){ return padL + (t - t0) / span * (W - padL - padR); }
    function y(v){ return H - padB - v / vMax * (H - padT - padB); }
    function line(key, colour, width){
      ctx.beginPath();
      view.forEach(function(d, i){ var px = x(d.t), py = y(d[key]); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
      ctx.strokeStyle = colour; ctx.lineWidth = width; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
    }
    // Draw one frame at reveal fraction p (0..1): axes full, data clipped in.
    function frame(p){
      ctx.clearRect(0, 0, W, H);
      ctx.font = '500 12px ' + IMG_MONO; ctx.textBaseline = 'middle';
      for(var g = 0; g <= 2; g++){
        var lv = vMax * g / 2, gy = y(lv);
        ctx.strokeStyle = grid; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(W - padR, gy); ctx.stroke();
        ctx.fillStyle = faint; ctx.textAlign = 'left'; ctx.fillText(Math.round(lv), 0, gy);
      }
      ctx.save();
      ctx.beginPath(); ctx.rect(padL, 0, Math.max(0, (W - padL - padR) * p), H); ctx.clip();
      // the gap = Form, filled per segment by which line is on top
      for(var i = 1; i < view.length; i++){
        var a = view[i-1], b = view[i];
        ctx.beginPath();
        ctx.moveTo(x(a.t), y(a.ctl)); ctx.lineTo(x(b.t), y(b.ctl));
        ctx.lineTo(x(b.t), y(b.atl)); ctx.lineTo(x(a.t), y(a.atl)); ctx.closePath();
        ctx.fillStyle = ((a.ctl + b.ctl) >= (a.atl + b.atl)) ? freshFill : fatigFill;
        ctx.fill();
      }
      // no Fatigue line: the band's outer edge is Fatigue, its colour says which leads
      line('ctl', accent, thick);                                             // fitness, solid ink
      monthTicks(ctx, view, x, H, faint);
      ctx.restore();
      if(p >= 1){   // today
        var e = view[view.length - 1];
        ctx.fillStyle = accent; ctx.beginPath(); ctx.arc(x(e.t), y(e.ctl), 4.5, 0, Math.PI * 2); ctx.fill();
      }
    }
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if(reduce || noAnim){ frame(1); return; }   // static when drawn on a tab switch (the reveal can stall if the pane isn't painting)
    var start = null, DUR = 620;
    function stepFrame(ts){
      if(start === null) start = ts;
      var p = Math.min(1, (ts - start) / DUR), e = 1 - Math.pow(1 - p, 3);   // ease-out cubic
      frame(e);
      fitAnim = (p < 1) ? requestAnimationFrame(stepFrame) : null;
    }
    fitAnim = requestAnimationFrame(stepFrame);
  }

  // ---- the view ----
  var trendsRange = 90;   // days; 0 = all
  var RANGES = [[42,'6w'],[90,'3m'],[180,'6m'],[0,'All']];
  var pcUnit = 'w';       // power-curve unit: 'w' or 'wkg'
  var lastCurve = null;   // kept so the unit toggle can redraw without recomputing
  var WEEKMETRIC_KEY = 'ftpPlan_weekMetric_v1';
  var weekMetric = 'tss'; // 12-week trend metric: 'tss' or 'hours' — remembered
  try{ var _wm = localStorage.getItem(WEEKMETRIC_KEY); if(_wm === 'hours' || _wm === 'tss') weekMetric = _wm; }catch(e){}
  var lastActs = null;    // kept so the trend toggle can redraw without recomputing
  var lastPmc = null;     // kept so a sub-tab switch can redraw its charts
  var trendsTab = 'summary';   // Fitness sub-tab: 'summary' | 'form' | 'power' | 'beta'
  function fmtHrs(sec){ var h = Math.floor(sec/3600), m = Math.round((sec%3600)/60); return h ? h + 'h ' + (m<10?'0':'') + m + 'm' : m + 'm'; }

  // ---- the last 12 weeks ----
  function computeWeeks(acts){
    // Build each week-start with setDate rather than fixed-ms subtraction, so
    // every one is a true local-midnight Monday. With fixed ms a daylight-saving
    // change makes a 23/25-hour week land an hour off, and its rides (hashed
    // with mondayOf) never match the exact === — so whole weeks bucketed as zero.
    var weeks = [], base = new Date(mondayOf(Date.now()));
    for(var i = 11; i >= 0; i--){ var d = new Date(base); d.setDate(d.getDate() - i * 7); weeks.push({start: d.getTime(), tss: 0, sec: 0}); }
    acts.forEach(function(a){
      var ws = mondayOf(a.startDateMs);
      for(var j = 0; j < 12; j++){ if(weeks[j].start === ws){ weeks[j].tss += effLoad(a) || 0; weeks[j].sec += a.durationSec || 0; break; } }
    });
    return weeks;
  }
  // Lighter weeks by the coach's rule: under 70% of the three before, or empty.
  function weekChartInfo(acts){
    var base = new Date(mondayOf(Date.now())), wk = [], light = [];
    for(var i = 14; i >= 1; i--){ var d = new Date(base); d.setDate(d.getDate() - i * 7); wk.push(weekStats(acts, d.getTime()).tss); }
    for(var j = 3; j < 14; j++){ var prev = (wk[j - 1] + wk[j - 2] + wk[j - 3]) / 3; light.push(wk[j] <= 0 || (prev > 0 && wk[j] < prev * 0.7)); }
    light.push(false);   // this week, in progress
    return {light:light};
  }
  var WK_MONS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  function formWord(tsb){
    if(tsb > 15) return 'Fresh'; if(tsb > 5) return 'Rested'; if(tsb >= -10) return 'Maintaining';
    if(tsb >= -30) return 'Building'; return 'Overreaching';
  }

  function stravaOn(){ return typeof stravaConnected === 'function' && stravaConnected(); }
  // Boot, Strava, auto-sync and saves all call this: it refreshes the front
  // page strip and the FTP chip's hint.
  var lastHistActs = null;
  function refreshReadiness(){ if(typeof refreshCoach === 'function') refreshCoach(); }

  // Slide the sub-tab indicator under the active tab (relative to the list).
  function moveSubUnderline(){
    if(!els.trendsBody) return;
    var list = els.trendsBody.querySelector('.tr-subtab-list'); if(!list) return;
    var on = list.querySelector('.tr-subtab.on'), u = list.querySelector('.tr-subunderline');
    if(!on || !u) return;
    u.style.left = on.offsetLeft + 'px';
    u.style.width = on.offsetWidth + 'px';
  }

  function renderTrends(){
    rideAll().then(function(acts){
      var all = acts;                                            // plans included, for the coach's "today"
      acts = acts.filter(function(a){ return !a.planned; });   // plans aren't done yet
      var pmc = computePMC(acts), curve = powerCurve(acts);
      var chk = ftpCheck(acts);
      paintFtpHint(chk);
      lastHistActs = acts;
      lastCurve = curve;
      if(!hasWeight()) pcUnit = 'w';   // W/kg needs a weight
      lastPmc = pmc;
      lastActs = acts;

      function pane(k, html){ return '<section class="tr-tab' + (trendsTab === k ? ' on' : '') + '" data-pane="' + k + '">' + html + '</section>'; }
      els.trendsBody.innerHTML = '<div class="tr-subtabs"><div class="tr-subtab-list">' +
        [['summary', 'Summary'], ['form', 'Form'], ['power', 'Power'], ['beta', 'Beta']].map(function(t){
          return '<button type="button" class="tr-subtab' + (trendsTab === t[0] ? ' on' : '') + '" data-pane="' + t[0] + '">' + t[1] + '</button>';
        }).join('') + '<span class="tr-subunderline"></span></div></div>' +
        pane('summary', fpSummaryHTML(all, acts, pmc, chk)) + pane('form', fpFormHTML(pmc)) + pane('power', fpPowerHTML(curve, chk)) +
        betaPaneHTML(acts, trendsTab === 'beta');
      drawTab(trendsTab);
      moveSubUnderline();
      requestAnimationFrame(moveSubUnderline);   // settle after layout/font
    }).catch(function(e){
      els.trendsBody.innerHTML = '<p class="log-error">Charts couldn’t be built: ' + (e && e.message) + '</p>';
    });
  }
  // Draw only the charts in the active sub-tab — hidden canvases size to 0, so
  // each is (re)drawn when its tab becomes visible.
  function drawTab(t){
    if(t === 'form'){
      var fc = document.getElementById('fitCanvas');
      if(fc && lastPmc) drawFitness(fc, lastPmc.series, trendsRange, true);
    }
    else if(t === 'power'){ if(lastHistActs) drawFtpHistory(document.getElementById('ftpHistCanvas'), lastHistActs); }
    else if(t === 'beta') drawBeta();
  }

  function openTrends(){ els.trendsModal.style.display = 'flex'; renderTrends(); }
  function closeTrends(){ els.trendsModal.style.display = 'none'; }
  // Sub-tab switch: show the chosen pane and draw its (previously hidden) charts.
  els.trendsBody.addEventListener('click', function(e){
    var b = e.target.closest('.tr-subtab'); if(!b) return;
    showPane(b.getAttribute('data-pane'));
  });
  function showPane(t){
    if(t === trendsTab) return;
    trendsTab = t;
    [].forEach.call(els.trendsBody.querySelectorAll('.tr-subtab'), function(x){ x.classList.toggle('on', x.getAttribute('data-pane') === t); });
    [].forEach.call(els.trendsBody.querySelectorAll('.tr-tab'), function(x){ x.classList.toggle('on', x.getAttribute('data-pane') === t); });
    els.trendsBody.scrollTop = 0;   // a new pane starts at its top, not mid-scroll under the sticky tabs
    drawTab(t);
    moveSubUnderline();
  }
  // Sticky sub-tabs (mobile) lift off the charts with a shadow once scrolled.
  els.trendsBody.addEventListener('scroll', function(){
    var row = els.trendsBody.querySelector('.tr-subtabs');
    if(row) row.classList.toggle('is-stuck', els.trendsBody.scrollTop > 2);
  }, {passive:true});
  els.trendsBtn.addEventListener('click', openTrends);
  els.trendsCloseBtn.addEventListener('click', closeTrends);
  document.addEventListener('keydown', function(e){ if(e.key === 'Escape' && els.trendsModal.style.display !== 'none' && !mqMobile.matches) closeTrends(); });
  window.addEventListener('resize', function(){ if(els.trendsModal.style.display !== 'none') renderTrends(); });
