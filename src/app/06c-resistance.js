  // ============================================================
  // ERG OR RESISTANCE
  // ============================================================
  // ERG: the trainer holds the target watts. Resistance: it behaves like a road
  // on a hill of the rider's choosing, and the watts come from their legs and
  // gears; the needle shows how close they are. The choice can change mid-ride
  // and is remembered. Every ride starts on the flat, and the hill only ever
  // moves when the rider moves it.
  var RIDE_MODE_KEY = 'ftpPlan_rideMode_v1', HILL_MAX = 15;
  var ridePref = 'erg', hill = 0;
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
  function moveHill(d){
    var next = Math.max(0, Math.min(HILL_MAX, hill + d));
    if(next === hill) return;
    hill = next;
    setHill(hill);
    renderLivePlayer();
  }

  // Under, on or over: a three-second average, so one hard pedal stroke doesn't
  // throw the needle. On target is within 5%; the bar covers 30% either side.
  var ON_TARGET = 0.05, NEEDLE_SPAN = 0.3;
  function steadyPower(){
    if(liveReadouts.power === null) return null;
    var s = liveState.samples, v = [liveReadouts.power];
    for(var i = s.length - 1; i >= 0 && v.length < 3; i--) if(s[i].power !== null) v.push(s[i].power);
    return v.reduce(function(a, b){ return a + b; }, 0) / v.length;
  }
  function needleTarget(){
    var step = liveState.flat[liveState.idx];
    return step && hasFtp() && rideMode(step) === 'res' ? targetWatts(step) : null;
  }
  function paintNeedle(){
    var p = steadyPower(), tw = needleTarget();
    // On the skyline, a mark on the playhead at the height a block of this many
    // watts would be: level with the block's top is on target.
    lvEach(LV.f.level, function(n){
      n.hidden = p === null || !hasFtp();
      if(!n.hidden) n.style.bottom = 'calc((100% - 8px) * ' + Math.min(1, blockFrac(p / rideFtp() * 100)).toFixed(3) + ')';   // the playhead stands 8px taller than the blocks
    });
    if(tw === null) return;
    var d = p === null ? 0 : Math.round(p - tw), on = Math.abs(d) <= tw * ON_TARGET;
    lvEach(LV.f.needle, function(n){
      n.style.left = (50 + Math.max(-1, Math.min(1, d / tw / NEEDLE_SPAN)) * 49).toFixed(1) + '%';
      n.hidden = p === null;
    });
    lvPut('pwNote', p === null ? '' : on ? 'On target' : Math.abs(d) + (d < 0 ? ' under' : ' over'));
  }
  function paintRideMode(step){
    var res = rideMode(step) === 'res', needle = needleTarget() !== null, forced = !!forcedMode(step);
    var was = LV.tank.className;
    LV.tank.classList.toggle('res', res);
    LV.tank.classList.toggle('needle', needle);
    lvPut('hill', hill + '%');
    lvEach(LV.c.mode, function(n){
      n.classList.toggle('locked', forced);
      [].forEach.call(n.children, function(b){
        var on = (b.getAttribute('data-mode') === 'res') === res;
        b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); b.disabled = forced;
      });
    });
    els.liveIntensity.setAttribute('aria-label', res ? 'Gradient' : 'Effort');
    els.intMinus.setAttribute('aria-label', res ? 'Flatter' : 'Easier');
    els.intPlus.setAttribute('aria-label', res ? 'Steeper' : 'Harder');
    if(was !== LV.tank.className) layoutLive();   // the needle takes a row, so the clock and plots resize
  }
  document.getElementById('liveMode').addEventListener('click', function(e){
    var b = e.target.closest('[data-mode]'); if(b) setRideMode(b.getAttribute('data-mode'));
  });
