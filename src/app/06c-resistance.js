  // ============================================================
  // ERG OR RESISTANCE
  // ============================================================
  // ERG: the trainer holds the target watts. Resistance: it behaves like a flat
  // road, and the watts come from the rider's legs and gears; the needle shows
  // how close they are. The arrows move the target in both. The choice can
  // change mid-ride and is remembered.
  var RIDE_MODE_KEY = 'ftpPlan_rideMode_v1';
  var ridePref = 'erg';
  try{ if(localStorage.getItem(RIDE_MODE_KEY) === 'res') ridePref = 'res'; }catch(e){}

  // Tests decide for themselves: the ramp needs each step held, an all-out
  // effort needs the trainer to let go.
  function forcedMode(step){
    if(liveState.workout && liveState.workout.test === 'ramp') return 'erg';
    return step && step.pct === null ? 'res' : null;
  }
  function rideMode(step){ return forcedMode(step) || ridePref; }

  function setRideMode(m){
    if(!liveState.active || forcedMode(liveState.flat[liveState.idx]) || m === ridePref) return;
    ridePref = m;
    try{ localStorage.setItem(RIDE_MODE_KEY, m); }catch(e){}
    if(!liveState.paused) applyCurrentTarget();
    renderLivePlayer();
  }
  // Averages of every reading the trainer sent in the last few seconds. The
  // number, and the under/over text below it, use 2 s. The needle and the mark
  // on the skyline use 5 s, so they glide; they only count readings from this
  // leg, or a new target would be judged on the last one's watts. Display only:
  // the ride is recorded from raw readings.
  // On target is within 5%; the bar covers 30% either side.
  var ON_TARGET = 0.05, NEEDLE_SPAN = 0.3, NUMBER_MS = 2000, NEEDLE_MS = 5000, recentPower = [];
  function notePower(w){
    var t = now();
    recentPower.push({t:t, w:w, leg:liveState.idx});
    while(recentPower[0].t <= t - NEEDLE_MS) recentPower.shift();
  }
  function steadyPower(ms, thisLeg){
    if(liveReadouts.power === null) return null;
    var t = now(), v = recentPower.filter(function(r){ return r.t > t - ms && (!thisLeg || r.leg === liveState.idx); });
    if(!v.length) return liveReadouts.power;
    return Math.round(v.reduce(function(a, r){ return a + r.w; }, 0) / v.length);
  }
  // ---- guides for the two FTP tests ----
  // 20-minute test: the rider's goal FTP, as the watts to hold (FTP is 95% of
  // the average). It steers the needle; it never touches the result.
  var GOAL_KEY = 'ftpPlan_goalFtp_v1', FTP20_SHARE = 0.95, RAMP_SHARE = 0.75, goalFtp = null;
  var goalInput = document.getElementById('wdGoalInput');
  function goalWatts(){
    return goalFtp && liveState.workout && liveState.workout.test === 'ftp20' ? Math.round(goalFtp / FTP20_SHARE) : null;
  }
  function validGoal(v){ v = Math.round(+v); return v >= 80 && v <= 500 ? v : null; }
  // Opens on the last goal, or today's FTP once that has been reached.
  function loadGoal(){
    var saved = null;
    try{ saved = validGoal(localStorage.getItem(GOAL_KEY)); }catch(e){}
    goalFtp = Math.max(saved || 0, hasFtp() ? ftp : 0) || null;
    goalInput.value = goalFtp || '';
  }
  function paintGoal(){
    var w = goalWatts();
    document.getElementById('wdGoal').hidden = !(liveState.workout && liveState.workout.test === 'ftp20');
    document.getElementById('wdGoalSay').textContent = w ? 'Hold ' + w + ' W for 20 minutes' : 'Leave empty to ride without a guide';
  }
  goalInput.addEventListener('input', function(){
    goalFtp = validGoal(goalInput.value);
    if(goalFtp) try{ localStorage.setItem(GOAL_KEY, String(goalFtp)); }catch(e){}
    paintGoal();
    renderLivePlayer(); layoutLive();
  });
  // Ramp test: what the step being ridden is worth, then the real result.
  function paintRampFtp(step){
    if(!liveState.workout || liveState.workout.test !== 'ramp') return;
    var on = /^Step /.test(step.label), done = !on && liveState.laps.length ? estimateFtp() : null;
    lvNum('ftpNow', on && hasFtp() ? Math.round(targetWatts(step) * RAMP_SHARE) : done && done.ok ? done.ftp : null);
    lvPut('ftpNote', on ? 'if you finish this step' : done && done.ok ? 'your result' : 'from step 1');
  }
  function needleTarget(){
    var step = liveState.flat[liveState.idx];
    if(step && step.pct === null) return goalWatts();
    return step && hasFtp() && rideMode(step) === 'res' ? targetWatts(step) : null;
  }
  function paintNeedle(){
    var p = steadyPower(NEEDLE_MS, true), num = steadyPower(NUMBER_MS), tw = needleTarget();
    // On the skyline, a mark on the playhead at the height a block of this many
    // watts would be: level with the block's top is on target.
    lvEach(LV.f.level, function(n){
      n.hidden = p === null || !hasFtp();
      if(!n.hidden) n.style.bottom = 'calc((100% - 8px) * ' + Math.min(1, blockFrac(p / rideFtp() * 100)).toFixed(3) + ')';   // the playhead stands 8px taller than the blocks
    });
    if(tw === null) return;
    var d = p === null ? 0 : p - tw, off = num === null ? 0 : num - tw;
    lvEach(LV.f.needle, function(n){
      n.style.left = (50 + Math.max(-1, Math.min(1, d / tw / NEEDLE_SPAN)) * 49).toFixed(1) + '%';
      n.hidden = p === null;
    });
    lvPut('pwNote', num === null ? '' : Math.abs(off) <= tw * ON_TARGET ? 'On target' : Math.abs(off) + (off < 0 ? ' under' : ' over'));
  }
  function paintRideMode(step){
    var res = rideMode(step) === 'res', needle = needleTarget() !== null, forced = !!forcedMode(step);
    var was = LV.tank.className;
    LV.tank.classList.toggle('res', res);
    LV.tank.classList.toggle('needle', needle);
    LV.tank.classList.toggle('ramp', !!liveState.workout && liveState.workout.test === 'ramp');
    lvEach(LV.c.mode, function(n){
      n.classList.toggle('locked', forced);
      [].forEach.call(n.children, function(b){
        var on = (b.getAttribute('data-mode') === 'res') === res;
        b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); b.disabled = forced;
      });
    });
    if(was !== LV.tank.className) layoutLive();   // the needle takes a row, so the clock and plots resize
  }
  document.getElementById('liveMode').addEventListener('click', function(e){
    var b = e.target.closest('[data-mode]'); if(b) setRideMode(b.getAttribute('data-mode'));
  });
