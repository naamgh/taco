  // ============================================================
  // FITNESS PAGE — what each tab shows
  // ============================================================
  // Numbers come from 08d (load, charts) and 08f (today's call, the block, the
  // FTP check). This file only lays them out, each fact once:
  //   Summary  Today (what to ride), This week (load so far), Last 12 weeks
  //   Form     the Form number, the Fitness line, what each level means
  //   Power    FTP, what the rides say about it, its history, best efforts
  var FP_GO = '<svg class="fp-go" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>';
  var fpBs = null, fpBack = null, fpWeekSel = null;

  function fpEmpty(){
    return '<section class="fp-empty"><h2>Nothing here yet</h2><p class="fp-say">Once your rides are in, this shows how hard to go, how your weeks are building and how fresh you are.</p>' +
      (stravaOn() ? '' : '<div class="fp-acts"><button type="button" class="fp-pill go" data-strip-strava>Connect Strava</button></div>') + '</section>';
  }

  // ---- Summary ----
  function fpSummaryHTML(all, acts, pmc, chk){
    if(!pmc.today) return fpEmpty();
    fpBs = blockState(acts, pmc); fpBack = comeback(acts); fpWeekSel = null;
    var hint = ftpHintOn(chk)
      ? '<button type="button" class="fp-hint" data-pane-go="power"><span>Your rides suggest an FTP of <b>' + chk.to + ' W</b></span>' + FP_GO + '</button>' : '';
    return hint + '<div class="fp-tri">' + fpTodayHTML(all, acts, pmc) + fpWeekHTML(all, acts) + '<section class="fp-sec" id="fpWeeks">' + fpWeeksHTML(acts, pmc) + '</section></div>';
  }
  function fpTodayHTML(all, acts, pmc){
    var early = pmc.series.length < STRIP_MIN_DAYS;   // same rule as the strip: too early to call
    var t = early ? {v:'Getting to know you', why:'After about two weeks of rides, this will show how hard to go each day.', picks:[]} : todayCall(all, acts, pmc);
    var form = early ? '' : '<button type="button" class="fp-form" data-pane-go="form" aria-label="Form ' + signed(t.tsb) + '. See what it means">Form <b>' + signed(t.tsb) + '</b>' + FP_GO + '</button>';
    return '<section class="fp-today' + (t.zone ? '' : ' plain') + '" style="' + zoneStyle(t.zone) + '">' +
      '<div class="fp-k"><span>Today</span>' + form + '</div><h2>' + t.v + '</h2><p class="fp-say">' + t.why + (t.note ? ' ' + t.note : '') + '</p>' +
      (t.picks.length ? '<div class="fp-picks">' + t.picks.map(function(w){
        return '<button type="button" class="fp-pick" data-coach-view="' + w.key + '">' + thumbSvg(w, 84, 38) +
          '<span><b>' + escTxt(w.name) + '</b><small>' + zLabel(w.zone) + ', ' + w.durationMin + ' min</small></span>' + FP_GO + '</button>';
      }).join('') + '</div>' : '') + '</section>';
  }
  // The week's yardstick: a ceiling in a recovery week, otherwise the load that
  // would build fitness. None while there is too little history, or when fitness
  // is slipping (the advice then is to rebuild gently, not to chase a number).
  function fpAim(){
    if(!fpBs || fpBack) return null;
    if(fpBs.easy) return {tss:fpBs.easyTss, max:true};
    return fpBs.ramp < -1 ? null : {tss:fpBs.buildTss, max:false};
  }
  function fpWeekHTML(all, acts){
    var mon = mondayOf(Date.now()), wk = weekStats(acts, mon), aim = fpAim(), tk = dayKey(Date.now());
    var days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(function(l, i){
      var d = new Date(mon); d.setDate(d.getDate() + i);
      var k = dayKey(d.getTime());
      return {l:l, k:k, on:all.filter(function(a){ return a.day === k && !(a.planned && (k < tk || (a.plan && a.plan.target === 'rest'))); })};
    });
    var top = Math.max.apply(null, [100].concat(days.map(function(d){ return d.on.reduce(function(s, a){ return s + effLoad(a); }, 0); })));
    return '<section class="fp-sec"><h3>This week</h3><div class="fp-wn"><b>' + Math.round(wk.tss) + '</b><span>' +
        (aim ? (aim.max ? 'of ' + aim.tss + ' TSS max' : 'of about ' + aim.tss + ' TSS') : 'TSS') + '</span>' +
        '<em>' + fmtHrs(wk.sec) + '<i>, </i><br>' + wk.n + (wk.n === 1 ? ' activity' : ' activities') + '</em></div>' +
      '<div class="fp-days">' + days.map(function(d){
        return '<div' + (d.k === tk ? ' class="now"' : '') + '>' + (d.on.length ? d.on.map(function(a){
          var h = a.planned ? 34 : Math.max(9, Math.round(effLoad(a) / top * 92)), nm = escTxt(entryName(a));
          return '<i class="' + (a.planned ? 'plan' : '') + '" style="height:' + h + 'px;--c:' + entryColor(a) + '" title="' + nm + (a.planned ? ', planned' : '') + '"></i>';
        }).join('') : '<i class="none"></i>') + '<span>' + d.l + '</span></div>';
      }).join('') + '</div></section>';
  }
  // Where the block is heading, in one line.
  function fpBlockLine(pmc){
    var b = fpBs;
    if(!b) return '<b>Building your picture.</b> This needs about three weeks of rides.';
    if(fpBack) return '<b>' + (fpBack.day ? 'Easing back in.' : 'Time to ease back in.') + '</b> You’ve had ' + fpBack.off + ' off. ' + (fpBack.day ? 'Keep rides easy or steady until ' + fpBack.until + ', then build.' : 'Ride easy for a week, steady for another, then build.');
    if(b.ramp > 7) return '<b>Building too fast.</b> Take an easy week now, about ' + b.easyTss + ' TSS with nothing above tempo.';
    if(b.streak >= 3) return '<b>Recovery week due.</b> That’s ' + b.streak + ' build weeks in a row. Keep this one to about ' + b.easyTss + ' TSS, then build again.';
    if(b.ramp < -1){
      var was = b.back.ctl, now = pmc.series[pmc.series.length - 1].ctl;
      return '<b>Fitness is slipping</b>, down ' + (was > 0 ? Math.round((was - now) / was * 100) : 0) + '% in 4 weeks. Riding a little more often each week will turn it around.';
    }
    if(b.ramp < 2) return (pmc.today.tsb > 5 ? '<b>Fresh, time to build.</b> Aim' : '<b>Holding steady.</b> To build, aim') + ' for about ' + b.buildTss + ' TSS a week.';
    return '<b>Building well.</b> ' + (b.streak === 2 ? 'One more week at about ' + b.buildTss + ' TSS, then an easy one.' : 'Keep to about ' + b.buildTss + ' TSS a week.');
  }
  function fpWeeksHTML(acts, pmc){
    var weeks = computeWeeks(acts), light = weekChartInfo(acts).light, tss = weekMetric === 'tss', aim = tss ? fpAim() : null;
    var vals = weeks.map(function(w){ return tss ? w.tss : w.sec / 3600; }), top = Math.max.apply(null, vals.concat([aim ? aim.tss : 0, 1])) * 1.04;
    var bars = vals.map(function(v, i){
      return '<div data-wk-i="' + i + '" class="' + (i === 11 ? 'now' : light[i] ? 'lite' : '') + (fpWeekSel === i ? ' sel' : '') + '"><i style="height:' + (v > 0 ? Math.max(2, v / top * 100) : 0).toFixed(1) + '%"></i></div>';
    }).join('');
    var line = aim ? '<u class="' + (aim.max ? 'cap' : '') + '" style="bottom:' + (aim.tss / top * 100).toFixed(1) + '%">' + '</u>' + (aim.max ? '' : '<span>To build, ' + aim.tss + '</span>') : '';
    function tg(m, l){ return '<button type="button" data-wk="' + m + '" aria-pressed="' + (weekMetric === m) + '">' + l + '</button>'; }
    return '<div class="fp-hd"><h3>Last 12 weeks</h3><div class="fp-tg">' + tg('tss', 'TSS') + tg('hours', 'Hours') + '</div></div>' +
      '<p class="fp-say">' + fpBlockLine(pmc) + '</p>' +
      '<div class="fp-bars" role="img" aria-label="' + (tss ? 'Training stress' : 'Hours') + ' for each of the last 12 weeks">' + bars + line + '</div>' +
      '<div class="fp-cap" id="fpWkCap">' + fpWkCap(weeks) + '</div>' + fpMixHTML(acts);
  }
  // Under the bars: the dates at each end, or the week being pointed at.
  function fpWkCap(weeks){
    function day(w){ var d = new Date(w.start); return d.getDate() + ' ' + WK_MONS[d.getMonth()]; }
    if(fpWeekSel !== null){
      var w = weeks[fpWeekSel];
      return '<span><b>Week of ' + day(w) + '</b></span><span>' + Math.round(w.tss) + ' TSS, ' + fmtHrs(w.sec) + '</span>';
    }
    var aim = fpAim();
    return '<span>' + day(weeks[0]) + '</span><span>This week' + (aim && aim.max && weekMetric === 'tss' ? ', ' + aim.tss + ' max' : '') + '</span>';
  }
  // Easy / moderate / hard, from time in power zones over 28 days. Trainer rides
  // only: Strava's list gives outdoor rides no time in zone.
  function fpMixHTML(acts){
    var mix = [0, 0, 0], since = daysAgoKey(28);
    acts.forEach(function(a){
      if(a.day < since || !a.tiz || !a.tiz.power) return;
      var p = a.tiz.power;
      mix[0] += (p[0] || 0) + (p[1] || 0); mix[1] += (p[2] || 0) + (p[3] || 0); mix[2] += (p[4] || 0) + (p[5] || 0) + (p[6] || 0);
    });
    var tot = mix[0] + mix[1] + mix[2];
    if(tot < 3 * 3600) return '';
    var rows = [['Easy', 'endurance'], ['Moderate', 'tempo'], ['Hard', 'anaerobic']].map(function(r, i){ return {l:r[0], c:'var(--c-' + r[1] + ')', v:mix[i], pct:Math.round(mix[i] / tot * 100)}; }).filter(function(r){ return r.pct > 0; });
    return '<div class="fp-mix"><p>How hard you rode indoors, last 4 weeks</p><div class="fp-mb">' + rows.map(function(r){ return '<i style="flex:' + r.pct + ' 1 0;background:' + r.c + '"></i>'; }).join('') + '</div>' +
      '<div class="fp-ky">' + rows.map(function(r){ return '<span><i style="background:' + r.c + '"></i>' + r.l + ' <b>' + r.pct + '%</b></span>'; }).join('') + '</div>' +
      (mix[0] / tot < .5 ? '<p class="fp-say">Less than half was easy. Make one ride a week easy endurance.</p>' : '') + '</div>';
  }

  // ---- Form ----
  // Same limits as formWord(), so the number and its word always agree.
  var FORM_LEVELS = [
    ['Fresh', 'Above +15', 'Race ready. Stay here too long and fitness drops.'],
    ['Rested', '+6 to +15', 'Ready for a hard day or a test.'],
    ['Maintaining', '−10 to +5', 'Balanced. Fine for quality work.'],
    ['Building', '−30 to −11', 'Normal tiredness from training well.'],
    ['Overreaching', 'Below −30', 'Too much. Take it easy.']
  ];
  function fpFormHTML(pmc){
    var t = pmc.today; if(!t) return fpEmpty();
    var word = formWord(t.tsb);
    return '<div class="fp-fm"><section class="fp-fa"><div class="fp-hero"><span>Form</span><b>' + signed(t.tsb) + '</b></div>' +
        '<div><span><i class="fit"></i>Fitness</span><b>' + t.ctl + '</b><small>last 6 weeks</small></div>' +
        '<div><span><i class="fat"></i>Fatigue</span><b>' + t.atl + '</b><small>last 7 days</small></div></section>' +
      '<section class="fp-fc"><canvas class="tr-canvas" id="fitCanvas" role="img" aria-label="Fitness over time. Shaded where you were fresher or more tired than usual"></canvas>' +
        '<div class="fp-rg">' + RANGES.map(function(r){ return '<button type="button" data-days="' + r[0] + '" aria-pressed="' + (r[0] === trendsRange) + '">' + r[1] + '</button>'; }).join('') + '</div>' +
        '<div class="fp-ky"><span><i class="fre"></i>Fresher than usual</span><span><i class="fat"></i>More tired than usual</span></div></section>' +
      '<section class="fp-fs"><h3>What Form means</h3>' + FORM_LEVELS.map(function(l){
        return '<div class="fp-lv' + (l[0] === word ? ' me' : '') + '"' + (l[0] === word ? ' aria-current="true"' : '') + '><b>' + l[0] + '</b><em>' + l[1] + '</em><p>' + l[2] + '</p></div>';
      }).join('') + '</section></div>';
  }

  // ---- Power ----
  function fpPowerHTML(curve, chk){
    return '<div class="fp-duo"><div>' + fpFtpHTML(chk) + fpSignalsHTML(chk) + '</div><div>' +
      '<section class="fp-sec"><div class="fp-hd"><h3>FTP history</h3><span id="ftpHistNote"></span></div><canvas class="tr-canvas" id="ftpHistCanvas"></canvas></section>' +
      '<section class="fp-sec" id="fpBests">' + fpBestsHTML(curve) + '</section></div></div>';
  }
  function fpFtpHTML(chk){
    var test = '<button type="button" class="fp-pill" data-show-tests>Test your FTP</button>';
    if(!chk) return '<section class="fp-ftp"><h2>What’s your FTP?</h2><p class="fp-say">Every target in the app comes from this number. A ramp or 20-minute test will find it.</p><div class="fp-acts"><button type="button" class="fp-pill go" data-show-tests>Test your FTP</button></div></section>';
    var undo = ftpUndo && ftpUndo.to === ftp, move = !undo && chk.to !== chk.cur;
    var v, why, acts;
    if(undo){
      v = 'FTP updated'; why = 'Every workout now uses ' + ftp + ' W.';
      acts = '<button type="button" class="fp-pill" data-ftp-undo>Back to ' + ftpUndo.from + ' W</button>';
    } else {
      v = {up:'Your FTP looks low', down:'Your FTP may be too high', hold:'Your FTP looks right', thin:'Not enough to go on yet'}[chk.state];
      why = chk.state === 'thin' ? 'Ride 3 sweet spot or threshold workouts within 6 weeks and your rides can check it for you.'
          : move ? chk.agree + ' of ' + chk.avail + ' signs from your last 6 weeks point to ' + chk.to + ' W.'
          : 'Your last 6 weeks of riding agree with it.';
      acts = move ? '<button type="button" class="fp-pill go" data-ftp-apply="' + chk.to + '">Change to ' + chk.to + ' W</button>' + test +
          (ftpSnoozed(chk) ? '' : '<button type="button" class="fp-pill bare" data-ftp-snooze>Not now</button>') : test;
    }
    var since = undo || !chk.since ? '' : 'Set ' + chk.since + (chk.since === 1 ? ' week' : ' weeks') + ' ago';
    return '<section class="fp-ftp"><div class="fp-fa"><div class="fp-hero"><span>FTP</span><b>' + chk.cur + '<small>W</small></b></div>' +
        (move ? '<div class="to"><span>Suggested</span><b>' + chk.to + '<small>W</small></b></div>' : '') +
        (hasWeight() ? '<div><span>Per kilo</span><b>' + (chk.cur / weight).toFixed(1) + '<small>W/kg</small></b></div>' : '') + '</div>' +
      '<h2>' + v + '</h2><p class="fp-say">' + why + (since ? ' ' + since + '.' : '') + '</p><div class="fp-acts">' + acts + '</div></section>';
  }
  function fpSignalsHTML(chk){
    if(!chk || (ftpUndo && ftpUndo.to === ftp)) return '';
    var IC = {up:'M5 14l7-7 7 7', down:'M5 10l7 7 7-7'}, SAY = {up:'Points higher', down:'Points lower', hold:'Agrees with your FTP', na:'No signal'};
    return '<section class="fp-sec"><h3>What your rides say<span class="co-beta">Beta</span></h3>' + chk.signals.map(function(s){
      return '<div class="fp-sig ' + s.dir + '"><svg viewBox="0 0 24 24" role="img" aria-label="' + SAY[s.dir] + '"><path d="' + (IC[s.dir] || 'M6 12h12') + '"/></svg><p>' + s.text + (s.sub ? '<small>' + s.sub + '</small>' : '') + '</p></div>';
    }).join('') + workingHTML(chk) + '</section>';
  }
  // Best average for each length. Gold marks a best set on the newest ride.
  function fpBestsHTML(curve){
    var wkg = pcUnit === 'wkg' && hasWeight();
    var pts = curve.points.map(function(p, i){ return p ? {l:BT_LBL[PC_TARGETS[i][0]], k:PC_TARGETS[i][1], w:Math.round(p.w)} : null; }).filter(Boolean);
    function tg(u, l){ return '<button type="button" data-unit="' + u + '" aria-pressed="' + (pcUnit === u) + '">' + l + '</button>'; }
    var head = '<div class="fp-hd"><h3>Best efforts</h3>' + (pts.length && hasWeight() ? '<div class="fp-tg">' + tg('w', 'W') + tg('wkg', 'W/kg') + '</div>' : '') + '</div>';
    if(!pts.length) return head + '<p class="fp-say">Ride indoors with power and your best efforts show up here.</p>';
    var top = Math.max.apply(null, pts.map(function(p){ return p.w; })), isNew = {};
    curve.prs.forEach(function(p){ isNew[p.label] = true; });
    return head + '<p class="fp-say">Your highest average for each length, from ' + curve.rides + ' indoor ' + (curve.rides === 1 ? 'ride' : 'rides') + '.' + (curve.prs.length ? ' Gold is new from your last ride.' : '') + '</p>' +
      '<div class="fp-pb">' + pts.map(function(p){
        return '<div' + (isNew[p.k] ? ' class="new"' : '') + '><span>' + p.l + '</span><i style="width:' + (p.w / top * 100).toFixed(1) + '%"></i><b>' + (wkg ? (p.w / weight).toFixed(1) : p.w) + '</b></div>';
      }).join('') + '</div>';
  }

  // ---- taps ----
  els.trendsBody.addEventListener('click', function(e){
    var b;
    if((b = e.target.closest('[data-pane-go]'))){ showPane(b.getAttribute('data-pane-go')); return; }
    if((b = e.target.closest('[data-days]'))){
      trendsRange = +b.getAttribute('data-days');
      [].forEach.call(b.parentNode.children, function(x){ x.setAttribute('aria-pressed', x === b); });
      drawTab('form'); return;
    }
    if((b = e.target.closest('.fp-tg [data-wk]'))){
      weekMetric = b.getAttribute('data-wk');
      try{ localStorage.setItem(WEEKMETRIC_KEY, weekMetric); }catch(err){}
      fpRedo('fpWeeks', fpWeeksHTML(lastActs, lastPmc), '[data-wk="' + weekMetric + '"]'); return;
    }
    if((b = e.target.closest('.fp-tg [data-unit]'))){
      pcUnit = b.getAttribute('data-unit');
      fpRedo('fpBests', fpBestsHTML(lastCurve), '[data-unit="' + pcUnit + '"]');
    }
  });
  function fpRedo(id, html, focus){
    var el = document.getElementById(id); el.innerHTML = html;
    var f = el.querySelector(focus); if(f) f.focus({preventScroll:true});
  }
  // Point at (or tap) a week to read its load and hours under the bars.
  function fpPickWeek(i){
    if(i === fpWeekSel || !lastActs) return;
    fpWeekSel = i;
    [].forEach.call(els.trendsBody.querySelectorAll('[data-wk-i]'), function(x){ x.classList.toggle('sel', +x.getAttribute('data-wk-i') === i && i !== null); });
    var c = document.getElementById('fpWkCap'); if(c) c.innerHTML = fpWkCap(computeWeeks(lastActs));
  }
  els.trendsBody.addEventListener('pointerover', function(e){
    var b = e.target.closest('[data-wk-i]');
    if(b) fpPickWeek(+b.getAttribute('data-wk-i')); else if(e.pointerType === 'mouse') fpPickWeek(null);
  });
  els.trendsBody.addEventListener('mouseleave', function(){ fpPickWeek(null); });
