  // ============================================================
  // LIVE WORKOUT PLAYER
  // ============================================================
  var liveState = {
    active:false, workout:null, flat:[], idx:0, remaining:0, paused:false, timerId:null,
    elapsedTotal:0, totalSeconds:0, samples:[], startDateMs:null,
    // Wall-clock anchors so the session clock can't drift the way a plain
    // 1000 ms setInterval does over a 75-minute workout.
    clockOriginMs:0, pausedAccumMs:0, pausedAtMs:0,
    // 'waiting' (armed, watching for pedalling) -> 'countdown' -> 'running'
    phase:'running', pedalHoldMs:0, waitTimerId:null, countdownId:null,
    // Actual segment boundaries as ridden, in elapsed seconds. Recorded live
    // rather than derived from the plan, because skipping a segment moves them.
    laps:[], lapStartSec:0,
    // Rider-adjustable workout intensity, 1.0 = as written. Targets only:
    // recorded power is untouched, so TSS and .fit stay true to what was ridden.
    workFactor:1, 
    lastErgWatts:null
  };

  var INTENSITY_MIN = 50, INTENSITY_MAX = 150;

  // The FTP and max HR a ride is judged against are the ones it was ridden
  // at, snapshotted onto liveState at the start and restored with a saved
  // ride — so a ride from before a retest keeps its zones and TSS.
  function rideFtp(){ return liveState.ftp || ftp; }
  function rideMaxHr(){ return liveState.maxHr || maxHr; }

  // The workout arms itself when the window opens and only starts the clock
  // once the rider is actually turning the cranks.
  // holdMs 0: the count-in begins the moment both readouts are above threshold
  // (both sensor boxes "green"), rather than after a sustained hold.
  var PEDAL_START = {cadence:20, power:20, holdMs:0, countdownSec:3};
  var RESUME_ARM_MS = 2000;      // manual pause: how long stopped before pedal-to-resume arms
  var COUNTDOWN_ABORT_MS = 750;  // resume countdown: how long stopped before it's called off

  // ---- audio cues ----
  // Synthesised rather than loaded, so the file stays self-contained. The
  // context has to be created from a user gesture or browsers keep it
  // suspended, so it's initialised when a workout is started.
  var audioCtx = null;
  function initAudio(){
    try{
      var AC = window.AudioContext || window.webkitAudioContext;
      if(!AC) return;
      if(!audioCtx) audioCtx = new AC();
      if(audioCtx.state === 'suspended') audioCtx.resume();
    }catch(e){ audioCtx = null; }
  }
  function beep(freq, ms, level){
    try{
      if(!audioCtx || audioCtx.state !== 'running') return;
      var osc = audioCtx.createOscillator();
      var gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      var t = audioCtx.currentTime, dur = ms / 1000;
      // Ramp in and out: a square-edged gain change clicks audibly.
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(level, t + 0.012);
      gain.gain.setValueAtTime(level, t + dur - 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    }catch(e){}
  }
  function beepTick(){ beep(660, 150, 0.16); }   // 3 - 2 - 1
  function beepGo(){ beep(990, 340, 0.20); }     // go, and each new segment
  // A short celebratory arpeggio when a workout finishes — a C major chord
  // climbing to its octave, over a soft root pad. Reuses the ride's audio
  // context (already unlocked by the Start tap), so it plays without a gesture.
  function playFinishChime(){
    try{
      if(!audioCtx || audioCtx.state !== 'running') return;
      var t0 = audioCtx.currentTime, notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach(function(freq, i){
        var t = t0 + i * 0.085, osc = audioCtx.createOscillator(), g = audioCtx.createGain();
        osc.type = 'triangle'; osc.frequency.value = freq;
        osc.connect(g); g.connect(audioCtx.destination);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.17, t + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
        osc.start(t); osc.stop(t + 0.6);
      });
      var pad = audioCtx.createOscillator(), pg = audioCtx.createGain();
      pad.type = 'sine'; pad.frequency.value = 261.63;
      pad.connect(pg); pg.connect(audioCtx.destination);
      pg.gain.setValueAtTime(0.0001, t0);
      pg.gain.exponentialRampToValueAtTime(0.08, t0 + 0.03);
      pg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.85);
      pad.start(t0); pad.stop(t0 + 0.9);
    }catch(e){}
  }

  // Keep the screen awake for the length of the session where supported.
  var wakeLock = null;
  function acquireWakeLock(){
    try{
      if(!navigator.wakeLock) return;
      navigator.wakeLock.request('screen').then(function(lock){ wakeLock = lock; }, function(){});
    }catch(e){}
  }
  function releaseWakeLock(){
    try{ if(wakeLock){ wakeLock.release(); wakeLock = null; } }catch(e){}
  }
  document.addEventListener('visibilitychange', function(){
    // A wake lock is dropped when the tab is hidden, so re-take it on return.
    if(document.visibilityState === 'visible' && (liveState.active || DONE.on) && !wakeLock) acquireWakeLock();
  });

  function mmss(sec){
    sec = Math.max(0, Math.round(sec));
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }

  // Tag the recovery legs. Rule: any leg sitting between the
  // first and last work leg that isn't itself a work leg is a recovery — even
  // a steady or endurance block dropped between intervals counts, whatever its
  // own zone. Warm-up (before the first work leg) and cool-down (after the
  // last) are never rest, so lifting recoveries never stiffens them.
  function tagRestLegs(flat){
    var first = -1, last = -1, i;
    for(i = 0; i < flat.length; i++){ if(flat[i].work){ if(first < 0) first = i; last = i; } }
    for(i = 0; i < flat.length; i++){
      flat[i].rest = (first >= 0 && i > first && i < last && !flat[i].work);
    }
  }

  function startWorkout(key){
    var wo = byKey(key);
    if(!wo) return;
    els.liveWaiting.style.setProperty('--wz', 'var(--c-' + wo.zone + ')');   // the phone's start screen wears the workout's colour
    els.liveWaiting.style.setProperty('--wi', 'var(--on-' + wo.zone + ')');
    var flat = expandBlocks(wo.blocks).map(function(s){
      // Rounded: a 20 s leg is stored as 1/3 min and 1/3 * 60 isn't exact.
      return {type:s.type, min:s.min, pct:s.pct, pctEnd:s.pctEnd, label:s.label, seconds:Math.round(s.min * 60), prep:s.prep, work:s.work, rep:s.rep, reps:s.reps, cue:s.cue};
    });
    tagRestLegs(flat);
    liveState.workout = wo;
    liveState.flat = flat;
    liveState.idx = 0;
    liveState.shownCue = null;
    liveState.remaining = flat[0].seconds;
    liveState.elapsedTotal = 0;
    liveState.totalSeconds = flat.reduce(function(s, x){ return s + x.seconds; }, 0);
    liveState.active = true;
    liveState.paused = false;
    liveState.samples = [];
    liveState.startDateMs = Date.now();
    liveState.ftp = hasFtp() ? ftp : null;
    loadGoal();
    liveState.maxHr = maxHr || null;
    liveState.savedId = null;
    liveState.rpe = null;
    liveState.stravaActivityId = null;
    liveState.clockOriginMs = now();
    liveState.pausedAccumMs = 0;
    liveState.pausedAtMs = 0;
    liveState.phase = 'waiting';
    liveState.pedalHoldMs = 0;
    liveState.laps = [];
    liveState.lapStartSec = 0;
    liveState.workFactor = 1;
    liveState.resSec = 0;
    liveState.legFactor = [];
    liveState.rampBelow = 0;
    liveState.rampFailedAtStep = null;
    liveState.idleSec = 0;

    // Don't carry the last session's readouts into the new one.
    liveReadouts.power = null;
    recentPower = [];
    liveReadouts.cadence = null;
    liveReadouts.hr = null;

    els.livePlayer.style.display = 'flex';

    // Set the trainer up front so the resistance is already correct for the
    // first segment the moment the rider starts turning the cranks. ERG writes
    // are rejected until the control point grants control, so this has to wait
    // on the request/start handshake.
    if(trainerState.connected && trainerState.controlChar){
      requestControl().then(startTrainer).then(applyCurrentTarget);
    }
    initAudio();          // this call is inside the button's gesture
    LV.idx = -1; LV.fill = 1; LV.filling = false; LV.clock = null; LV.beat = LV.crank = 0;
    renderLivePlayer();
    layoutLive();
    armPedalStart('start');
  }

  // ---- armed start: wait for pedalling before the clock runs ----
  // Used for the initial start and for coming back from a pause, so the rider
  // is never dropped straight back into a running interval.
  function armPedalStart(mode, reason, armed){
    liveState.armMode = mode;                  // 'start' | 'resume'
    liveState.phase = 'waiting';
    liveState.pedalHoldMs = 0;
    // A manual pause is often pressed with the legs still turning (pausing
    // drops the ERG load, so spinning on is easy) — so pedal-to-resume only
    // arms once the rider has actually stopped. Otherwise the pause would
    // undo itself a second later. Auto-pause has already seen them stop.
    liveState.resumeArmed = armed || !(mode === 'resume' && reason === 'manual');
    liveState.stoppedMs = 0;
    showWaitingOverlay(mode, reason);
    if(liveState.waitTimerId) clearInterval(liveState.waitTimerId);
    liveState.waitTimerId = setInterval(pollPedalStart, 250);
  }

  function showWaitingOverlay(mode, reason){
    var resuming = mode === 'resume';
    liveState.armReason = reason;
    els.liveWaiting.style.display = 'flex';
    els.liveWaiting.style.opacity = '';            // belt and braces after a dissolve
    els.liveWaiting.classList.remove('dissolving', 'counting');
    els.waitingReadouts.style.visibility = '';
    els.waitingIcon.style.display = '';
    els.waitingIcon.classList.add('pulsing');
    els.waitingIcon.textContent = resuming ? '\u23f8' : '\ud83d\udeb4';
    els.waitingCountdown.style.display = 'none';
    els.waitingDevices.style.display = 'flex';
    if(resuming){
      els.waitingTitle.textContent = reason === 'auto' ? 'Auto-paused' : 'Paused';
    } else {
      els.waitingTitle.textContent = 'Pedal to begin';
    }
    els.waitingStartBtn.textContent = resuming ? 'Resume now' : 'Start now';
    els.waitingCancelBtn.textContent = resuming ? 'End workout' : 'Cancel';
    paintWaitingHead();
    refreshWaitingOverlay();
    els.waitingCadence.textContent = '\u2014';
    els.waitingPower.textContent = '\u2014';
    els.waitingCadenceChip.classList.remove('met');
    els.waitingPowerChip.classList.remove('met');
  }

  // The parts of the overlay that depend on what's connected. Re-run whenever
  // a device comes or goes, so connecting from the overlay itself swaps the
  // "nothing to detect" message for the live readouts without reopening it.
  function refreshWaitingOverlay(){
    if(liveState.phase !== 'waiting') return;
    var hasTrainer = trainerState.connected;
    els.waitingReadouts.style.display = hasTrainer ? 'flex' : 'none';
    // The chips go green on their own, so the thresholds don't need spelling
    // out; the missing-device block below says what isn't connected.
    els.waitingSub.textContent = waitingSubText();

    // Only the missing devices get a tile; both connected, the block goes.
    var noTrainer = !trainerState.connected, noHr = !hrState.connected;
    els.waitingDevices.style.display = (noTrainer || noHr) ? 'flex' : 'none';
    els.wdWarn.textContent = noTrainer && noHr ? 'Trainer and HR not connected:'
                           : noTrainer ? 'Trainer not connected:' : 'HR not connected:';
    paintWaitingDevice(trainerState, els.wdTrainerBtn, els.wdTrainerText, 'Connect trainer');
    paintWaitingDevice(hrState, els.wdHrBtn, els.wdHrText, 'Connect HR');
    paintWaitingFtp();
    paintGoal();
  }

  function waitingSubText(){
    if(liveState.armMode !== 'resume') return 'Or press Start now.';
    if(!liveState.resumeArmed) return 'Stop pedaling or press Resume now.';
    return (liveState.armReason === 'auto' ? 'No pedalling detected. ' : '') + 'Pedal to resume, or press Resume now.';
  }

  // Stopped = the same test auto-pause uses (≤5 W, or cadence exactly 0). With
  // no readings at all there's nothing turning to wait out.
  function riderStopped(){
    var pw = liveReadouts.power, cad = liveReadouts.cadence;
    if(pw === null && cad === null) return true;
    return (pw !== null && pw <= AUTO_PAUSE.power) || (cad !== null && cad === 0);
  }

  // Design-B header (desktop): the workout name + a zone · duration · TSS line
  // with the zone's colour swatch. Hidden on mobile via CSS.
  function paintWaitingHead(){
    if(!els.waitingWk) return;
    var wo = liveState.workout;
    if(!wo){ els.waitingWk.textContent = ''; if(els.waitingMetaText) els.waitingMetaText.textContent = ''; return; }
    els.waitingWk.textContent = wo.name;
    var z = ZONES[wo.zone];
    if(els.waitingSw) els.waitingSw.style.background = (z && z.color) || 'var(--text-dim)';
    var bits = [];
    if(z) bits.push(z.label);
    if(wo.durationMin != null) bits.push(wo.durationMin + ' min');
    if(wo.tss != null) bits.push('TSS ' + wo.tss);
    if(els.waitingMetaText) els.waitingMetaText.textContent = bits.join('  ·  ');
  }

  // The FTP row on the waiting screen. Reads as a warning until it's set,
  // because without it the player has no watt targets to hold.
  function paintWaitingFtp(){
    var row = document.getElementById('wdFtp');
    if(!row) return;
    var dot = document.getElementById('wdFtpDot');
    var text = document.getElementById('wdFtpText');
    var input = document.getElementById('wdFtpInput');
    var set = hasFtp();
    row.classList.toggle('unset', !set);
    row.classList.toggle('on', set);
    dot.className = 'device-dot' + (set ? ' on' : '');
    text.textContent = set ? 'FTP' : 'FTP not set — targets unavailable';
    if(document.activeElement !== input) input.value = set ? ftp : '';
  }

  function paintWaitingDevice(state, btn, text, label){
    btn.style.display = state.connected ? 'none' : '';
    text.textContent = state.busy ? 'Connecting\u2026' : state.reconnecting ? 'Reconnecting\u2026' : state.looking ? 'Looking\u2026' : label;
    btn.disabled = !!state.busy;
  }

  els.wdTrainerBtn.addEventListener('click', function(){ connectTrainer(); });
  els.wdHrBtn.addEventListener('click', function(){ connectHr(); });

  function pollPedalStart(){
    if(liveState.phase !== 'waiting') return;
    var cad = liveReadouts.cadence;
    var pw = liveReadouts.power;

    els.waitingCadence.textContent = cad !== null ? Math.round(cad) : '\u2014';
    els.waitingPower.textContent = pw !== null ? pw + ' W' : '\u2014';

    // Manual pause, legs still turning: wait for a real stop (~2 s) before
    // pedalling can bring the clock back. The chips stay unlit meanwhile —
    // green would promise a resume that isn't armed yet.
    if(!liveState.resumeArmed){
      liveState.stoppedMs = riderStopped() ? (liveState.stoppedMs || 0) + 250 : 0;
      if(liveState.stoppedMs < RESUME_ARM_MS){
        els.waitingCadenceChip.classList.remove('met');
        els.waitingPowerChip.classList.remove('met');
        return;
      }
      liveState.resumeArmed = true;
      els.waitingSub.textContent = waitingSubText();
    }

    var cadOk = cad !== null && cad > PEDAL_START.cadence;
    var pwOk = pw !== null && pw > PEDAL_START.power;
    els.waitingCadenceChip.classList.toggle('met', cadOk);
    els.waitingPowerChip.classList.toggle('met', pwOk);

    // Require both signals when the trainer sends both, but fall back to
    // whichever one it actually reports \u2014 plenty of trainers publish power
    // without cadence, and requiring both would leave those riders stuck here.
    var moving;
    if(cad !== null && pw !== null) moving = cadOk && pwOk;
    else if(cad !== null) moving = cadOk;
    else if(pw !== null) moving = pwOk;
    else moving = false;

    // Hold the threshold briefly so one stray packet can't trip the start.
    if(moving){
      liveState.pedalHoldMs += 250;
      if(liveState.pedalHoldMs >= PEDAL_START.holdMs) beginCountdown();
    } else {
      liveState.pedalHoldMs = 0;
    }
  }

  function beginCountdown(){
    if(liveState.phase !== 'waiting') return;
    liveState.phase = 'countdown';
    if(liveState.waitTimerId){ clearInterval(liveState.waitTimerId); liveState.waitTimerId = null; }

    var step = liveState.flat[liveState.idx] || liveState.flat[0];
    els.waitingIcon.style.display = 'none';
    els.liveWaiting.classList.add('counting');
    // The readouts stay through the countdown: they're the rider's own live
    // numbers, and they're what flies into the player when it starts.
    els.waitingDevices.style.display = 'none';
    els.waitingTitle.textContent = liveState.armMode === 'resume' ? 'Picking up where you left off' : 'Here we go';
    els.waitingSub.textContent = (liveState.armMode === 'resume' ? 'Back to: ' : 'First up: ') + step.label +
      (step.pct !== null ? ' \u2014 ' + targetWatts(step) + ' W' : '');
    els.waitingCountdown.style.display = 'block';

    var n = PEDAL_START.countdownSec;
    els.waitingCountdown.textContent = n;
    beepTick();
    // Resuming: stop pedalling mid-count and it's called off, back to the
    // paused screen (already armed, since the rider has just stopped).
    if(liveState.armMode === 'resume'){
      var stoppedMs = 0;
      liveState.waitTimerId = setInterval(function(){
        if(liveState.phase !== 'countdown') return;
        stoppedMs = riderStopped() ? stoppedMs + 250 : 0;
        if(stoppedMs >= COUNTDOWN_ABORT_MS){
          clearArmTimers();
          armPedalStart('resume', liveState.armReason, true);
        }
      }, 250);
    }
    liveState.countdownId = setInterval(function(){
      n--;
      if(n <= 0){
        clearInterval(liveState.countdownId);
        liveState.countdownId = null;
        beepGo();
        if(liveState.armMode === 'resume') resumeWorkout(); else beginWorkout();
        return;
      }
      els.waitingCountdown.textContent = n;
      beepTick();
    }, 1000);
  }

  function clearArmTimers(){
    if(liveState.waitTimerId){ clearInterval(liveState.waitTimerId); liveState.waitTimerId = null; }
    if(liveState.countdownId){ clearInterval(liveState.countdownId); liveState.countdownId = null; }
  }

  // The handover from the waiting screen to the player. The cadence and power
  // numbers the rider has been watching fly to their cells in the live grid
  // while the overlay fades out underneath, so the two screens read as one
  // thing rather than a cut. Purely cosmetic: the clock and the player start
  // immediately; this just decorates the reveal.
  function dissolveWaiting(){
    var ov = els.liveWaiting;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var chipsShowing = els.waitingReadouts.style.display !== 'none';
    if(!chipsShowing || reduce){ ov.style.display = 'none'; return; }

    var pairs = [[els.waitingCadence, els.trCadence], [els.waitingPower, els.trPower]];
    var clones = [];
    pairs.forEach(function(p){
      var from = p[0].getBoundingClientRect(), to = p[1].getBoundingClientRect();
      if(!from.width || !to.width) return;
      var c = document.createElement('div');
      c.className = 'fly-num';
      c.textContent = p[0].textContent.replace(/\s*W$/, '');   // the cell shows the unit itself
      c.style.left = from.left + 'px'; c.style.top = from.top + 'px';
      c.style.width = from.width + 'px'; c.style.height = from.height + 'px';
      c.style.fontSize = getComputedStyle(p[0]).fontSize;
      c.style.color = getComputedStyle(p[0]).color;
      document.body.appendChild(c);
      var sx = to.height / from.height;   // text scales by height; width follows the glyphs
      var dx = (to.left + to.width / 2) - (from.left + from.width / 2);
      var dy = (to.top + to.height / 2) - (from.top + from.height / 2);
      c.__to = 'translate(' + dx + 'px,' + dy + 'px) scale(' + sx + ')';
      clones.push(c);
    });
    // Source chips vanish the instant the clones exist, so nothing doubles up.
    els.waitingReadouts.style.visibility = 'hidden';
    ov.classList.add('dissolving');
    // rAF doesn't fire in a background tab, so if the page is hidden at this
    // moment the frame callback could run *after* the cleanup and leave the
    // overlay stuck transparent. The flag makes it a no-op once cleaned up.
    var done = false;
    requestAnimationFrame(function(){ requestAnimationFrame(function(){
      if(done) return;
      clones.forEach(function(c){ c.style.transform = c.__to; });
      ov.style.opacity = '0';
    }); });
    setTimeout(function(){
      done = true;
      clones.forEach(function(c){ if(c.parentNode) c.parentNode.removeChild(c); });
      ov.style.display = 'none';
      ov.style.opacity = '';
      ov.classList.remove('dissolving');
      els.waitingReadouts.style.visibility = '';
    }, 620);
  }

  function beginWorkout(){
    clearArmTimers();
    liveState.phase = 'running';
    liveState.paused = false;
    renderLivePlayer();          // the grid must be laid out before the numbers fly to it
    dissolveWaiting();

    // Anchor the session clock here, not when the window opened.
    liveState.clockOriginMs = now();
    liveState.pausedAccumMs = 0;
    liveState.pausedAtMs = 0;

    acquireWakeLock();
    renderLivePlayer();
    drawLivePlots();
    if(liveState.timerId) clearInterval(liveState.timerId);
    liveState.timerId = setInterval(tickLive, 250);
  }

  // Coming back from a pause: the clock must continue where it stopped, so the
  // whole paused stretch \u2014 including this re-arm and countdown \u2014 is discounted.
  function resumeWorkout(){
    clearArmTimers();
    liveState.phase = 'running';
    liveState.paused = false;
    liveState.pausedAccumMs += now() - liveState.pausedAtMs;
    renderLivePlayer();
    dissolveWaiting();

    if(trainerState.connected && trainerState.controlChar){
      startTrainer().then(applyCurrentTarget);
    }
    acquireWakeLock();
    renderLivePlayer();
    drawLivePlots();
  }

  els.waitingStartBtn.addEventListener('click', function(){
    initAudio();
    if(liveState.armMode === 'resume') resumeWorkout(); else beginWorkout();
  });
  // Cancel before the start throws the session away (no samples, no summary);
  // End from the paused overlay finishes it and shows the summary.
  els.waitingCancelBtn.addEventListener('click', function(){
    endWorkout(false);
  });

  function now(){
    return (window.performance && performance.now) ? performance.now() : Date.now();
  }

  // How far through the current step we are, 0..1.
  function stepFraction(){
    var step = liveState.flat[liveState.idx];
    if(!step || !step.seconds) return 0;
    return (step.seconds - liveState.remaining) / step.seconds;
  }

  // The intensity multiplier: one trim for the whole ride.
  function factorFor(){ return liveState.workFactor; }

  // The training zone a %FTP target falls in — bands follow the app's own zone
  // palette (sweet spot included), not the Coggan power pies. Monotonic so a
  // single cutoff decides each zone.
  function zoneForPct(pct){
    if(pct === null || pct === undefined) return null;
    if(pct <= 55) return 'recovery';
    if(pct <= 75) return 'endurance';
    if(pct <= 87) return 'tempo';
    if(pct <= 94) return 'sweetspot';
    if(pct <= 105) return 'threshold';
    if(pct <= 120) return 'vo2';
    return 'anaerobic';
  }
  // Which zone colour a live block should use. Keeps the planned colour at 100%,
  // but when the Effort trim pushes the leg into a different zone it recolours
  // to match — a rest lifted from recovery into endurance turns blue, a sweet-spot
  // block pushed past threshold turns red, and so on.
  function blockZone(step, sf){
    if(!step || step.pct === null) return step && step.type;   // all-out legs keep their colour
    var ref = isRamp(step) ? Math.max(step.pct, step.pctEnd || step.pct) : step.pct;
    var base = zoneForPct(ref);
    var adj = zoneForPct(ref * sf);
    return (adj && adj !== base) ? adj : step.type;
  }

  // The watts actually being asked for right now, after the intensity
  // adjustment. On a ramp this moves continuously through the step.
  function targetWatts(step, frac){
    if(!step || step.pct === null) return null;
    var pct = isRamp(step) ? pctAt(step, frac === undefined ? stepFraction() : frac) : step.pct;
    return Math.round(watts(pct) * factorFor(step));
  }

  function applyCurrentTarget(){
    var step = liveState.flat[liveState.idx];
    if(!step) return;
    if(trainerState.connected && trainerState.controlChar){
      if(rideMode(step) === 'res'){ setFlatRoad(); liveState.lastErgWatts = null; return; }
      var w = targetWatts(step);
      setErgTarget(w);
      liveState.lastErgWatts = w;
    }
  }

  // Ramps need the ERG target rewritten as they climb. Only write when the
  // number actually moves, to avoid spamming the trainer's control point.
  var ERG_RAMP_STEP_W = 2;
  function updateRampTarget(){
    var step = liveState.flat[liveState.idx];
    if(!step || !isRamp(step)) return;
    if(!(trainerState.connected && trainerState.controlChar) || rideMode(step) === 'res') return;
    var w = targetWatts(step);
    if(w === null) return;
    if(liveState.lastErgWatts === null || Math.abs(w - liveState.lastErgWatts) >= ERG_RAMP_STEP_W){
      setErgTarget(w);
      liveState.lastErgWatts = w;
    }
  }

  // The ramp test's steps ARE the measurement: adjusting them mid-test would
  // move the failure point and invalidate the estimate. An all-out effort has
  // no target to move unless the rider set a goal.
  function intensityLocked(){
    var step = liveState.flat[liveState.idx];
    return !!(liveState.workout && liveState.workout.test === 'ramp') || !!(step && step.pct === null && !goalWatts());
  }

  // Overall trim — scales every leg (the old single intensity control).
  function adjustOverall(deltaPct){
    if(!liveState.active || liveState.phase !== 'running') return;
    if(intensityLocked()) return;
    if(liveState.flat[liveState.idx].pct === null){   // the 20-minute test: 1 W of goal FTP a press
      goalFtp = Math.max(80, Math.min(500, goalFtp + deltaPct));
      renderLivePlayer();
      drawLiveBlocks();
      return;
    }
    var next = Math.round(liveState.workFactor * 100) + deltaPct;
    next = Math.max(INTENSITY_MIN, Math.min(INTENSITY_MAX, next));
    if(next === Math.round(liveState.workFactor * 100)) return;
    liveState.workFactor = next / 100;
    if(rideMode(liveState.flat[liveState.idx]) === 'erg') applyCurrentTarget();   // in Resistance only the screen changes
    renderLivePlayer();
    flashBlockWatts();
  }

  document.addEventListener('keydown', function(e){
    if(!liveState.active || liveState.phase !== 'running') return;
    if(e.key === 'ArrowUp' || e.key === 'ArrowDown'){
      e.preventDefault();  // otherwise the page scrolls behind the player
      adjustOverall(e.key === 'ArrowUp' ? 1 : -1);
    }
  });
  // Touch-first trims: the +/- buttons nudge 1% at a time (arrows match for the
  // Overall control).
  if(els.intMinus) els.intMinus.addEventListener('click', function(){ adjustOverall(-1); });
  if(els.intPlus) els.intPlus.addEventListener('click', function(){ adjustOverall(1); });

  // Full-screen toggle for the ride screen. It takes the whole page rather than
  // the player, so Done and the summary stay full screen too. Closing the
  // summary leaves it. Falls back silently if unsupported.
  function fsElement(){ return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function syncFsBtn(){
    if(!els.liveFullscreenBtn) return;
    var on = !!fsElement();
    els.liveFullscreenBtn.classList.toggle('is-fs', on);
    els.liveFullscreenBtn.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
  }
  function exitFullscreen(){
    try{ if(fsElement()){ var p = (document.exitFullscreen || document.webkitExitFullscreen).call(document); if(p && p.catch) p.catch(function(){}); } }catch(e){}
  }
  if(els.liveFullscreenBtn){
    els.liveFullscreenBtn.addEventListener('click', function(){
      var el = document.documentElement;
      try{
        var p;
        if(fsElement()){
          p = (document.exitFullscreen || document.webkitExitFullscreen).call(document);
        } else {
          var req = el.requestFullscreen || el.webkitRequestFullscreen;
          if(req) p = req.call(el);
        }
        if(p && p.catch) p.catch(function(){});   // rejected (blocked) — ignore
      }catch(e){ /* unsupported / blocked — leave the modal as-is */ }
    });
    document.addEventListener('fullscreenchange', syncFsBtn);
    document.addEventListener('webkitfullscreenchange', syncFsBtn);
  }
  function tickLive(){
    if(!liveState.active || liveState.paused || liveState.phase !== 'running') return;
    // Catch the session clock up to wall time rather than assuming each tick
    // is exactly one second — one sample per elapsed second, no drift.
    var target = Math.floor((now() - liveState.clockOriginMs - liveState.pausedAccumMs) / 1000);
    var stepped = false;
    while(liveState.active && liveState.elapsedTotal < target){
      liveState.remaining--;
      liveState.elapsedTotal++;
      liveState.samples.push({
        // Recorded-seconds, not plan position: skipping a segment jumps
        // elapsedTotal so the chart playhead stays aligned with the planned
        // profile, but the recording itself must stay contiguous at 1 Hz or
        // the exported laps end up describing time that has no samples.
        t: (liveState.samples.length + 1) * 1000,
        // Plan position drives the chart's x-axis. It differs from `t` once a
        // segment is skipped, and using `t` there left the traces drifting
        // behind the playhead.
        p: liveState.elapsedTotal,
        power: liveReadouts.power,
        cadence: liveReadouts.cadence !== null ? Math.round(liveReadouts.cadence) : null,
        hr: liveReadouts.hr
      });
      if(rideMode(liveState.flat[liveState.idx]) === 'res') liveState.resSec++;
      stepped = true;
      if(liveState.remaining <= 0){
        advanceLiveStep();
      } else {
        // 3-2-1 into the next segment, then the "go" from advanceLiveStep.
        // Not on the final segment: nothing follows it.
        if(liveState.remaining <= 3 && liveState.idx < liveState.flat.length - 1) beepTick();
        if(liveState.workout && liveState.workout.test === 'ramp') checkRampFailure();
      }
      if(liveState.active && !liveState.paused && checkAutoPause()){
        pauseWorkout('auto');
        break;
      }
    }
    if(stepped && liveState.active){
      updateRampTarget();
      renderLivePlayer();
      drawLivePlots();
      drawRidden();
    }
  }

  // Auto-pause: the rider has stopped. Power at or under a few watts, or a
  // cadence of exactly zero, held for a few consecutive seconds — one stray
  // packet or a gear change shouldn't stop the clock. "Or" rather than "and"
  // because many trainers never report cadence at all.
  var AUTO_PAUSE = {power:5, holdSec:5, staleMs:3000};
  function checkAutoPause(){
    // Only trust readings that are actually arriving. A drop-out leaves the
    // last values frozen, and that's the reconnect loop's problem, not this.
    if(!trainerState.connected || now() - liveReadouts.trainerAtMs > AUTO_PAUSE.staleMs){
      liveState.idleSec = 0;
      return false;
    }
    // Stopping mid-ramp is a failed test, which checkRampFailure handles by
    // moving to the cool-down. Pausing there would let the rider rest and
    // carry on, which makes the result meaningless.
    var step = liveState.flat[liveState.idx];
    if(liveState.workout && liveState.workout.test === 'ramp' && step && /^Step /.test(step.label)){
      liveState.idleSec = 0;
      return false;
    }
    var pw = liveReadouts.power, cad = liveReadouts.cadence;
    var idle = (pw !== null && pw <= AUTO_PAUSE.power) || (cad !== null && cad === 0);
    if(pw === null && cad === null) idle = false;
    liveState.idleSec = idle ? (liveState.idleSec || 0) + 1 : 0;
    return liveState.idleSec >= AUTO_PAUSE.holdSec;
  }

  // Shared by the Pause button and auto-pause. The overlay is the paused
  // state: pedalling (or Resume now) brings the clock back, End finishes.
  function pauseWorkout(reason){
    if(!liveState.active || liveState.paused) return;
    liveState.paused = true;
    liveState.pausedAtMs = now();
    liveState.idleSec = 0;
    if(trainerState.connected && trainerState.controlChar) pauseTrainer();
    renderLivePlayer();
    armPedalStart('resume', reason);
  }

  // Ramp test: the rider "fails" when they can no longer hold the step. In
  // ERG the trainer keeps demanding the target, so failure shows as measured
  // power collapsing beneath it. Once the 5-second average has sat under
  // ~88% of target for several consecutive seconds, the ramp is over and the
  // session jumps straight to its cool-down. Same rule TrainerRoad and Zwift
  // use; End remains the manual fallback.
  var RAMP_FAIL = {ratio:0.88, holdSec:4, graceSec:8};
  function checkRampFailure(){
    var step = liveState.flat[liveState.idx];
    if(!step || !/^Step /.test(step.label)) { liveState.rampBelow = 0; return; }
    var into = step.seconds - liveState.remaining;
    if(into < RAMP_FAIL.graceSec) return;        // ERG takes a moment to settle at a new step
    var s = liveState.samples, n = s.length;
    var sum = 0, cnt = 0;
    for(var i = Math.max(0, n - 5); i < n; i++){
      if(s[i].power !== null){ sum += s[i].power; cnt++; }
    }
    if(cnt < 3) return;                           // no device data: can't judge
    var avg = sum / cnt;
    var target = targetWatts(step);
    if(avg < target * RAMP_FAIL.ratio) liveState.rampBelow = (liveState.rampBelow || 0) + 1;
    else liveState.rampBelow = 0;
    if(liveState.rampBelow >= RAMP_FAIL.holdSec){
      liveState.rampBelow = 0;
      liveState.rampFailedAtStep = step.label;
      // Jump to the cool-down (last step) rather than ending: the rider still
      // needs to spin down, and the summary then arrives the normal way.
      closeLap();
      var last = liveState.flat.length - 1;
      var cdStart = 0;
      for(var k = 0; k < last; k++) cdStart += liveState.flat[k].seconds;
      // Move the plan clock to the cool-down's start so the chart playhead
      // lands there; recorded samples are unaffected.
      liveState.clockOriginMs -= (cdStart - liveState.elapsedTotal) * 1000;
      liveState.elapsedTotal = cdStart;
      liveState.idx = last;
      liveState.remaining = liveState.flat[last].seconds;
      beepGo();
      applyCurrentTarget();
    }
  }

  // Close the segment that just finished as a lap. Zero-length laps are
  // dropped so cancelling from the waiting overlay doesn't record one.
  function closeLap(){
    var step = liveState.flat[liveState.idx];
    if(!step) return;
    // Boundaries are sample indices, so they always line up with the records
    // in the exported file even when segments are skipped.
    var start = liveState.lapStartSec;
    var end = liveState.samples.length;
    if(end > start){
      liveState.laps.push({start:start, end:end, label:step.label, type:step.type, pct:step.pct, prep:!!step.prep, work:!!step.work});
    }
    liveState.lapStartSec = end;
  }

  function advanceLiveStep(){
    closeLap();
    liveState.idx++;
    if(liveState.idx >= liveState.flat.length){
      endWorkout(true);   // on to Done, then the summary (06b)
      return;
    }
    liveState.remaining = liveState.flat[liveState.idx].seconds;
    applyCurrentTarget();
    beepGo();          // new segment
  }

  function endWorkout(completed){
    // Ending early leaves the current segment open; a natural finish already
    // closed it in advanceLiveStep, where flat[idx] is now past the end.
    closeLap();
    if(liveState.timerId){ clearInterval(liveState.timerId); liveState.timerId = null; }
    if(liveState.waitTimerId){ clearInterval(liveState.waitTimerId); liveState.waitTimerId = null; }
    if(liveState.countdownId){ clearInterval(liveState.countdownId); liveState.countdownId = null; }
    liveState.phase = 'running';
    els.liveWaiting.style.display = 'none';
    liveState.active = false;
    // Ridden to the end: save it now, then the Done moment. It keeps the screen
    // awake and the trainer lightly loaded until the rider moves on.
    if(completed && liveState.samples.length > 0){
      playFinishChime();
      saveCurrentRide();
      showDone();
      return;
    }
    releaseWakeLock();
    if(trainerState.connected && trainerState.controlChar){
      stopTrainer();
    }
    els.livePlayer.style.display = 'none';
    if(liveState.samples.length > 0) showSummary();
    else exitFullscreen();
  }

  // ---- ride screen ----
  // The face is laid out once and cloned. The clone sits on the zone colour and
  // is clipped to the liquid, so every digit changes ink exactly at the surface.
  // Once a second the numbers and lines are rewritten; between seconds a light
  // loop moves the surface, the block marker, the heart dot and the crank.
  var LV = {
    fill:1, idx:-1, beat:0, crank:0, wave:0, last:0, raf:0, w:0, h:0,
    calm: window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : {matches:false}
  };
  (function buildWetFace(){
    var dry = document.getElementById('lvDry'), wet = dry.cloneNode(true);
    wet.className = 'lv-face lv-wet';
    wet.id = 'lvWet';
    wet.setAttribute('aria-hidden', 'true');
    wet.setAttribute('inert', '');
    [].forEach.call(wet.querySelectorAll('[id]'), function(n){ n.removeAttribute('id'); });
    [].forEach.call(wet.querySelectorAll('button'), function(n){ n.tabIndex = -1; });
    dry.parentNode.appendChild(wet);
    LV.tank = document.getElementById('lvTank');
    LV.inner = LV.tank.parentNode;
    LV.wet = wet;
    LV.clk = document.getElementById('lvClk');
    LV.sky = [].map.call(LV.tank.querySelectorAll('.lv-sky'), function(n){
      return {box:n, past:n.querySelector('.lv-past'), ahead:n.querySelector('.lv-ahead'), ridden:n.querySelector('.lv-ridden'), head:n.querySelector('u'), at:n.querySelector('em')};
    });
    LV.f = {};
    [].forEach.call(LV.tank.querySelectorAll('[data-f]'), function(n){
      var k = n.getAttribute('data-f'); (LV.f[k] = LV.f[k] || []).push(n);
    });
    LV.c = {};
    [].forEach.call(LV.tank.querySelectorAll('[data-c]'), function(n){
      var k = n.getAttribute('data-c'); (LV.c[k] = LV.c[k] || []).push(n);
    });
    LV.svg = {};
    [].forEach.call(LV.tank.querySelectorAll('[data-plot]'), function(n){
      var k = n.getAttribute('data-plot'); (LV.svg[k] = LV.svg[k] || []).push(n.querySelector('svg'));
    });
  })();
  function lvEach(list, fn){ (list || []).forEach(fn); }
  function lvPut(key, text){
    lvEach(LV.f[key], function(n){ if(n.textContent !== text) n.textContent = text; });
  }
  function lvNum(key, v){
    lvPut(key, v === null || v === undefined ? '\u2014' : '' + v);
    lvEach(LV.f[key], function(n){ n.classList.toggle('dash', v === null || v === undefined); });
  }
  function lvShow(key, text){
    lvEach(LV.f[key], function(n){ n.style.display = text ? '' : 'none'; if(text) n.textContent = text; });
  }

  function updateLiveReadoutsUI(){
    if(!liveState.active) return;
    lvNum('pw', LV.tank.classList.contains('res') ? steadyPower(NUMBER_MS) : liveReadouts.power);   // ERG holds it steady already
    paintNeedle();
    lvNum('hr', liveReadouts.hr);
    lvNum('cad', liveReadouts.cadence !== null ? Math.round(liveReadouts.cadence) : null);
  }

  // m:ss, without the leading zero the exports use.
  function clockText(sec){
    sec = Math.max(0, Math.round(sec));
    return Math.floor(sec / 60) + ':' + (sec % 60 < 10 ? '0' : '') + (sec % 60);
  }
  // The headline face has no subscript two.
  function plainLabel(s){ return String(s || '').replace(/\u2082/g, '2'); }
  // "Threshold 2 of 3". Micro-intervals are labelled just On and Off in the
  // library, which says nothing on its own, so those take the zone's name.
  function legName(step){
    var name = plainLabel(step.label), z = ZONES[step.type];
    if(/^On( \d+)?$/.test(name) && z) name = name.replace('On', z.label);
    else if(name === 'Off') name = 'Easy';
    return name + (step.work && !step.prep && step.reps > 1 ? ' of ' + step.reps : '');
  }

  function renderLivePlayer(){
    if(!liveState.active) return;
    var step = liveState.flat[liveState.idx];
    var next = liveState.flat[liveState.idx + 1];
    if(!step) return;
    liveState.legFactor[liveState.idx] = factorFor(step);
    var soon = next && next.work && !next.prep && liveState.remaining <= 10;
    lvPut('seg', soon ? 'Get ready' : legName(step));
    var nextW = !next ? null : next.pct === null ? goalWatts() : hasFtp() ? targetWatts(next, 0) : null;
    lvPut('nextLbl', next ? 'Next' : '');
    lvPut('next', next ? legName(next).replace(/ \d+ of \d+$/, '') : 'Last one');   // no count: "Threshold 1 255 W" reads as 1255
    lvPut('nextW', nextW !== null ? nextW + ' W' : '');
    lvPut('nextLen', next ? fmtMin(next.seconds / 60) : 'then you\u2019re done');

    var clock = clockText(liveState.remaining);
    if(clock !== LV.clock){
      LV.clock = clock;
      lvEach(LV.f.clk, function(n){
        n.innerHTML = clock.split('').map(function(ch){ return '<i' + (ch === ':' ? ' class="c"' : '') + '>' + ch + '</i>'; }).join('');
      });
      if(LV.clockLen !== clock.length){ LV.clockLen = clock.length; sizeClock(); }
    }
    var gone = clockText(liveState.elapsedTotal), whole = 'of ' + clockText(liveState.totalSeconds);
    lvPut('el', gone);
    lvPut('total', whole);
    lvPut('at', gone + ' ' + whole);   // phone: rides along above the skyline

    var intLocked = intensityLocked();
    var tw = hasFtp() ? targetWatts(step) : null;   // no FTP, no made-up target
    var goal = step.pct === null ? goalWatts() : null;
    if(step.pct === null) lvPut('tgt', goal ? '' + goal : 'Max');
    else lvNum('tgt', tw);
    // A ramp also says where it is heading, and a trimmed ride by how much.
    var note = goal ? ['for FTP ' + goalFtp] : [];
    if(step.pct !== null && isRamp(step) && hasFtp()) note.push('to ' + Math.round(watts(step.pctEnd) * factorFor(step)) + ' W');
    if(!intLocked && !goal && Math.round(liveState.workFactor * 100) !== 100) note.push('at ' + Math.round(liveState.workFactor * 100) + '%');
    lvPut('tgtNote', note.join(', '));
    lvShow('test', step.pct !== null ? '' : goal ? 'Keep the needle in the middle'
      : 'The hardest you can hold for 20 min');
    paintRampFtp(step);

    lvEach(LV.c.effort, function(n){ n.classList.toggle('locked', intLocked); });
    paintRideMode(step);

    var cue = step.pct === null ? '' : (step.cue || '');
    if(cue !== liveState.shownCue){
      liveState.shownCue = cue;
      lvShow('cue', cue);
    }

    // The liquid takes the zone the trimmed target really lands in.
    var zone = blockZone(step, factorFor(step)) || 'recovery';
    if(!ZONES[zone]) zone = 'recovery';
    LV.inner.style.setProperty('--z', 'var(--c-' + zone + ')');
    LV.inner.style.setProperty('--zi', 'var(--on-' + zone + ')');

    updateLiveReadoutsUI();
    updateLiveAverages();
    lvPut('pause', liveState.paused ? 'Resume' : 'Pause');
  }

  // Ride-so-far averages, together in one row under the plots. Power is the plain
  // mean of every recorded second; cadence drops coasting zeros (they'd drag
  // it down); HR is a straight mean. Built from the recorded samples, which
  // the target trims never touch, so they read true to what was ridden.
  function updateLiveAverages(){
    var s = liveState.samples, pS = 0, pC = 0, hS = 0, hC = 0, cS = 0, cC = 0;
    for(var i = 0; i < s.length; i++){
      var x = s[i];
      if(x.power != null){ pS += x.power; pC++; }
      if(x.hr != null){ hS += x.hr; hC++; }
      if(x.cadence != null && x.cadence > 0){ cS += x.cadence; cC++; }
    }
    lvNum('avP', pC ? Math.round(pS / pC) : null);
    lvNum('avH', hC ? Math.round(hS / hC) : null);
    lvNum('avC', cC ? Math.round(cS / cC) : null);
    lvPut('hrNote', !hC && liveReadouts.hr === null ? 'Not connected' : '');
    if(needleTarget() === null) lvPut('pwNote', '');   // Resistance: under or over (paintNeedle)
  }

  els.livePauseBtn.addEventListener('click', function(){
    if(!liveState.paused){
      pauseWorkout('manual');
    } else {
      // Only reachable if the overlay was somehow dismissed: re-arm it.
      armPedalStart('resume', 'manual');
    }
  });
  els.liveSkipBtn.addEventListener('click', function(){
    // Skipping shortens the session, so pull the clock origin forward by the
    // remaining seconds instead of letting tickLive replay them.
    if(liveState.remaining > 0){
      liveState.clockOriginMs -= liveState.remaining * 1000;
      liveState.elapsedTotal += liveState.remaining;
      liveState.remaining = 0;
    }
    advanceLiveStep();
    if(liveState.active){
      renderLivePlayer();
      drawLivePlots();
    }
  });
  els.liveEndBtn.addEventListener('click', function(){
    if(confirm('End this workout early? Progress won\u2019t be marked complete, but you can still export what you recorded.')){
      endWorkout(false);
    }
  });

  // The countdown fills whatever space the layout leaves it.
  function sizeClock(){
    var w = LV.clk.clientWidth, h = LV.clk.clientHeight, n = LV.clockLen || 4;
    if(!w || !h) return;
    LV.tank.style.setProperty('--ck', Math.floor(Math.min(w / ((n - 1) * 0.475 + 0.25), h / 0.86, 680)) + 'px');
  }
  function layoutLive(){
    if(!liveState.active || !LV.tank.clientWidth) return;
    LV.w = LV.tank.clientWidth; LV.h = LV.tank.clientHeight;
    sizeClock();
    drawLiveBlocks();
    drawLivePlots();
    paintLive(0);
    if(!LV.raf) LV.raf = requestAnimationFrame(liveFrame);
  }

  // The workout as a skyline, edge to edge along the bottom of the liquid and
  // drawn as shades of whatever colour is behind it, so it can never vanish into
  // a block's own colour. Heights follow the trims, except legs already ridden. No labels, except each
  // effort's new watts for a moment after a trim.
  function drawLiveBlocks(){
    var W = LV.sky[0].box.clientWidth, H = LV.sky[0].box.clientHeight, total = liveState.totalSeconds;
    if(!W || !H || !total) return;
    var small = W < 600, flash = Date.now() < (liveState.wattsFlashUntil || 0) && hasFtp();
    var gap = small ? 1.5 : 3, radius = small ? 3 : 6, px = small ? 13 : 20, at = 0, out = '', labels = '';
    liveState.flat.forEach(function(s, i){
      var sf = i < liveState.idx ? liveState.legFactor[i] || 1 : factorFor(s), aim = s.pct === null && hasFtp() && goalWatts() ? goalWatts() / ftp * 100 : null;
      var a = s.pct === null ? aim : s.pct * sf, b = s.pct === null ? aim : (isRamp(s) ? s.pctEnd : s.pct) * sf;
      var x0 = at / total * W + gap / 2; at += s.seconds;
      var x1 = at / total * W - gap / 2;
      if(x1 < x0 + 0.8){ var m = (x0 + x1) / 2; x0 = m - 0.4; x1 = m + 0.4; }
      var q = Math.min(radius, (x1 - x0) / 2), yA = H - blockFrac(a) * H, yB = H - blockFrac(b) * H;
      function f(v){ return v.toFixed(2); }
      // Runs past the bottom edge, so only the top corners are round.
      out += '<path data-i="' + i + '" d="M' + f(x0 + q) + ' ' + (H + 10) + 'L' + f(x0 + q) + ' ' + f(yA + q) + 'L' + f(x1 - q) + ' ' + f(yB + q) + 'L' + f(x1 - q) + ' ' + (H + 10) + 'Z"' +
        ' fill="currentColor" stroke="currentColor" stroke-width="' + f(q * 2) + '" stroke-linejoin="round"/>';
      if(flash && s.pct !== null){
        var w = '' + Math.round(watts(Math.max(s.pct, isRamp(s) ? s.pctEnd : s.pct)) * sf);
        if(x1 - x0 > w.length * px * 0.44 + 8) labels += '<text data-i="' + i + '" x="' + f((x0 + x1) / 2) + '" y="' + f(Math.min(H - 7, Math.max(yA, yB) + px + 3)) + '" text-anchor="middle" font-size="' + px + '" fill="currentColor">' + w + '</text>';
      }
    });
    LV.sky.forEach(function(s){
      s.past.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true"><g opacity=".12">' + out + '</g></svg>';
      s.ahead.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true">' + out + labels + '</svg>';
    });
    LV.skyIdx = null;
    drawRidden();
  }
  // Resistance only: the power actually ridden, a thin line over the blocks behind the
  // playhead. About 5 s of smoothing, more on a small screen, where that is
  // under a pixel or two. ERG stays clean.
  var RIDDEN_SEC = 5;
  function drawRidden(){
    var W = LV.sky[0].box.clientWidth, H = LV.sky[0].box.clientHeight, total = liveState.totalSeconds, f = rideFtp();
    var s = liveState.samples, n = s.length, d = '';
    if(!W || !H || !total) return;
    if(f && rideMode(liveState.flat[liveState.idx]) === 'res'){
      var size = Math.max(RIDDEN_SEC, Math.ceil(total / W * 2)), pts = [], run = [];
      for(var i = 0; i < n; i += size){
        var sum = 0, c = 0, z = Math.min(n, i + size);
        for(var j = i; j < z; j++) if(s[j].power !== null){ sum += s[j].power; c++; }
        // A drop-out or a skipped leg breaks the line instead of bridging it.
        if(!c || (run.length && s[z - 1].p - run[run.length - 1].p > size + 2)){ if(run.length) pts.push(run); run = []; }
        if(c) run.push({p:s[z - 1].p, x:((s[i].p + s[z - 1].p) / 2 / total * W).toFixed(1), y:(H - riddenFrac(sum / c / f * 100) * H).toFixed(1)});
      }
      if(run.length) pts.push(run);
      pts.forEach(function(r){
        if(r.length < 2) return;
        d += 'M' + r[0].x + ' ' + r[0].y;
        for(var k = 1; k < r.length - 1; k++) d += 'Q' + r[k].x + ' ' + r[k].y + ' ' + ((+r[k].x + +r[k + 1].x) / 2).toFixed(1) + ' ' + ((+r[k].y + +r[k + 1].y) / 2).toFixed(1);
        d += 'L' + r[r.length - 1].x + ' ' + r[r.length - 1].y;
      });
    }
    LV.sky.forEach(function(k){
      k.ridden.innerHTML = d ? '<svg viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true"><path d="' + d + '" fill="none" stroke="currentColor" stroke-width="' + (W < 600 ? 1.4 : 1.75) + '" opacity=".75" stroke-linejoin="round" stroke-linecap="round"/></svg>' : '';
    });
  }
  // The blocks' own scale, but easing down to nothing when the pedals stop.
  function riddenFrac(pct){ return pct < BLOCK_LO ? pct / BLOCK_LO * BLOCK_FLOOR : blockFrac(pct); }

  // The plots show the whole ride so far. The line grows across for the first
  // five minutes, then stays full width and draws the history in tighter.
  var PLOT_MIN_SEC = 300;
  function plotSpec(key){
    // The heart-rate scale stretches for a rider whose max goes past 190.
    return key === 'hr' ? {lo:80, hi:Math.max(190, rideMaxHr() || 0), mid:140, win:4}
                        : {lo:55, hi:120, mid:90, win:4};
  }
  function drawLivePlots(){
    if(!liveState.active) return;
    ['hr', 'cadence'].forEach(function(key){
      var box = LV.svg[key][0].parentNode, W = box.clientWidth, H = box.clientHeight;
      LV['tip_' + key] = null;
      if(W < 40 || H < 24) return;
      var sp = plotSpec(key), x0 = 30, x1 = W - 8;
      function y(v){ return H - 6 - Math.max(0, Math.min(1, (v - sp.lo) / (sp.hi - sp.lo))) * (H - 12); }
      // One quiet line through the middle to read against; more than that boxed the plot in.
      var ty = y(sp.mid).toFixed(1);
      var out = '<path d="M' + x0 + ' ' + ty + 'H' + x1 + '" stroke="currentColor" opacity=".2"/><text x="0" y="' + (+ty + 4) + '">' + sp.mid + '</text>';
      var vals = smoothSeries(liveState.samples, key, sp.win), d = '', pen = false, n = vals.length;
      var span = Math.max(PLOT_MIN_SEC, n - 1), step = 1;
      function x(i){ return x0 + i / span * (x1 - x0); }
      // About one point every 3px. Doubling the step (not stretching it) keeps
      // the points already drawn from shifting about every second.
      while(span / step > (x1 - x0) / 3) step *= 2;
      for(var i = 0; i < n; i += step){
        var end = Math.min(n, i + step), sum = 0, c = 0;
        for(var j = i; j < end; j++) if(vals[j] !== null){ sum += vals[j]; c++; }
        if(!c){ pen = false; continue; }   // a dropout stays a gap
        d += (pen ? 'L' : 'M') + x((i + end - 1) / 2).toFixed(1) + ' ' + y(sum / c).toFixed(1);
        pen = true;
      }
      if(pen && vals[n - 1] !== null) d += 'L' + x(n - 1).toFixed(1) + ' ' + y(vals[n - 1]).toFixed(1);   // meet the dot
      if(d) out += '<path d="' + d + '" fill="none" stroke="currentColor" stroke-width="' + (H < 90 ? 3 : 4.5) + '" stroke-linejoin="round" stroke-linecap="round"/>';
      var live = n ? vals[n - 1] : null;
      if(live !== null && liveReadouts[key] !== null){
        LV['tip_' + key] = {k:H < 90 ? 0.72 : 1};
        out += '<g transform="translate(' + x(n - 1).toFixed(1) + ' ' + y(live).toFixed(1) + ')">' + (key === 'hr'
          ? '<circle class="pulse" r="0" fill="none" stroke="currentColor" stroke-width="2"/><circle class="dot" r="7" fill="currentColor"/>'
          : '<circle class="ring" r="12" fill="none" stroke="currentColor" stroke-width="2.5"/><circle class="arm" r="5" fill="currentColor"/>') + '</g>';
      }
      LV.svg[key].forEach(function(s){ s.setAttribute('viewBox', '0 0 ' + W + ' ' + H); s.innerHTML = out; });
      LV['els_' + key] = LV.svg[key].map(function(s){
        return {a:s.querySelector('.dot, .ring'), b:s.querySelector('.pulse, .arm')};
      });
    });
    paintTips();
  }

  // One swell of the heart dot per beat at the current bpm, one lap of the
  // crank per revolution at the current cadence.
  function paintTips(){
    var calm = LV.calm.matches, t = LV.tip_hr, k;
    if(t){
      k = t.k;
      var p = LV.beat % 1, swell = calm ? 0 : p < 0.12 ? p / 0.12 : Math.max(0, 1 - (p - 0.12) / 0.33);
      LV.els_hr.forEach(function(e){
        e.a.setAttribute('r', (k * (7 + 8 * swell)).toFixed(2));
        e.b.setAttribute('r', (k * (8 + 18 * p)).toFixed(2));
        e.b.setAttribute('opacity', calm ? 0 : Math.max(0, 0.7 * (1 - p * 1.4)).toFixed(2));
      });
    }
    t = LV.tip_cadence;
    if(t){
      k = t.k;
      var a = calm ? 0 : LV.crank * Math.PI * 2;
      LV.els_cadence.forEach(function(e){
        e.a.setAttribute('r', k * 12);
        e.b.setAttribute('r', k * 5);
        e.b.setAttribute('cx', (Math.cos(a) * k * 12).toFixed(2));
        e.b.setAttribute('cy', (Math.sin(a) * k * 12).toFixed(2));
      });
    }
  }

  // Everything that moves between seconds.
  function paintLive(dt){
    var step = liveState.flat[liveState.idx];
    if(!step) return;
    var moving = liveState.phase === 'running' && !liveState.paused, t = liveState.elapsedTotal;
    if(moving){
      var exact = (now() - liveState.clockOriginMs - liveState.pausedAccumMs) / 1000;
      t = Math.max(t, Math.min(t + 1, exact));
      LV.wave += dt;
      if(liveReadouts.hr > 0) LV.beat += dt * liveReadouts.hr / 60;
      if(liveReadouts.cadence > 0) LV.crank += dt * liveReadouts.cadence / 60;
    }
    var began = liveState.elapsedTotal - (step.seconds - liveState.remaining);
    var full = Math.max(0, Math.min(1, 1 - (t - began) / step.seconds));
    // A new interval refills quickly instead of snapping to the top.
    if(LV.idx !== liveState.idx){ LV.idx = liveState.idx; LV.filling = dt > 0 && full > LV.fill; }
    if(LV.filling){ LV.fill += (full - LV.fill) * Math.min(1, dt * 7); if(full - LV.fill < 0.006) LV.filling = false; }
    if(!LV.filling) LV.fill = full;

    var W = LV.w, H = LV.h, y = H * (1 - LV.fill), amp = LV.calm.matches ? 0 : 4 * Math.min(1, LV.fill * 12);
    var d = 'M0 ' + H, wide = W > 600;
    for(var i = 0; i <= 24; i++){
      var u = i / 24;
      d += 'L' + (W * u).toFixed(1) + ' ' + (y + Math.sin(u * (wide ? 11 : 5) + LV.wave * 1.5) * amp + Math.sin(u * (wide ? 17 : 8) - LV.wave * 1.1) * amp * 0.5).toFixed(1);
    }
    LV.wet.style.clipPath = 'path("' + d + 'L' + W + ' ' + H + 'Z")';

    var pct = Math.min(100, t / liveState.totalSeconds * 100).toFixed(3) + '%';
    var here = LV.skyIdx !== liveState.idx;
    LV.skyIdx = liveState.idx;
    LV.sky.forEach(function(s){
      s.head.style.left = pct;
      s.at.style.setProperty('--at', pct);
      s.past.style.clipPath = 'inset(0 calc(100% - ' + pct + ') 0 0)';
      s.ahead.style.clipPath = 'inset(0 0 0 ' + pct + ')';
      if(here) [].forEach.call(s.ahead.querySelectorAll('[data-i]'), function(n){
        var i = +n.getAttribute('data-i');
        if(n.tagName === 'text') n.style.display = i > liveState.idx ? '' : 'none';
        else n.setAttribute('opacity', i === liveState.idx ? 0.46 : 0.24);   // the one you're in stands out
      });
    });
    paintTips();
  }
  function liveFrame(ts){
    LV.raf = 0;
    if(!liveState.active) return;
    LV.raf = requestAnimationFrame(liveFrame);
    var dt = (ts - LV.last) / 1000;
    if(dt < 0.03) return;                  // 30 a second is plenty, and easy on a battery
    LV.last = ts;
    if(liveState.phase !== 'running' || liveState.paused) return;   // the start screen covers it
    paintLive(Math.min(0.1, dt));
  }

  // Trailing moving average. Nulls stay null so gaps in the data stay gaps in
  // the line rather than being bridged with a straight segment.
  function smoothSeries(samples, key, win){
    var out = [], q = [], sum = 0;
    for(var i = 0; i < samples.length; i++){
      var v = samples[i][key];
      if(v === null || v === undefined){ out.push(null); continue; }
      q.push(v); sum += v;
      if(q.length > win) sum -= q.shift();
      out.push(sum / q.length);
    }
    return out;
  }

  // Blocks show their new watts for a beat after the last trim, then go back.
  var wattsFlashTimer = null;
  function flashBlockWatts(){
    liveState.wattsFlashUntil = Date.now() + 1600;
    if(wattsFlashTimer) clearTimeout(wattsFlashTimer);
    drawLiveBlocks();
    paintLive(0);
    wattsFlashTimer = setTimeout(function(){
      wattsFlashTimer = null;
      if(liveState.active){ liveState.wattsFlashUntil = 0; drawLiveBlocks(); paintLive(0); }
    }, 1650);
  }

  window.addEventListener('resize', layoutLive);
  if(window.ResizeObserver) [LV.tank, LV.clk, LV.sky[0].box].forEach(function(n){ new ResizeObserver(layoutLive).observe(n); });

  // ---- workout summary ----
  function computeSummary(samples){
    var powers = samples.map(function(s){ return s.power; }).filter(function(v){ return v !== null && v !== undefined; });
    var hrs = samples.map(function(s){ return s.hr; }).filter(function(v){ return v !== null && v !== undefined; });
    var cads = samples.map(function(s){ return s.cadence; }).filter(function(v){ return v !== null && v !== undefined; });
    function avg(arr){ return arr.length ? Math.round(arr.reduce(function(a,b){ return a+b; }, 0) / arr.length) : null; }
    function mx(arr){ return arr.length ? Math.round(Math.max.apply(null, arr)) : null; }
    var np = null;
    if(powers.length >= 30){
      var rolling = [];
      for(var i = 0; i < powers.length; i++){
        var start = Math.max(0, i - 29);
        var win = powers.slice(start, i + 1);
        var wAvg = win.reduce(function(a,b){ return a+b; }, 0) / win.length;
        rolling.push(Math.pow(wAvg, 4));
      }
      var meanQuad = rolling.reduce(function(a,b){ return a+b; }, 0) / rolling.length;
      np = Math.round(Math.pow(meanQuad, 0.25));
    }
    var avgP = avg(powers);
    var kj = avgP !== null ? Math.round(avgP * samples.length / 1000) : null;
    // Training stress from normalised power against the FTP ridden at.
    var f = rideFtp(), IF = (np !== null && f) ? np / f : null;
    var tss = IF !== null ? Math.round(samples.length / 3600 * IF * IF * 100) : null;
    return {duration:samples.length, avgPower:avgP, maxPower:mx(powers), np:np,
            avgHr:avg(hrs), maxHr:mx(hrs), avgCadence:avg(cads), maxCadence:mx(cads), kj:kj,
            IF:IF !== null ? Math.round(IF * 100) / 100 : null, tss:tss};
  }

  // ---- time-in-zone pies ----
  // Power against the Coggan seven at the FTP ridden; HR against % of max.
  // Solid slices with percentages, and one slice pushed out: the workout's
  // focus zone for power, the zone with the most time for HR.
  var POWER_PIE_ZONES = [
    {z:'Z1', label:'Recovery',      hi:55,  key:'recovery'},
    {z:'Z2', label:'Endurance',     hi:75,  key:'endurance'},
    {z:'Z3', label:'Tempo',         hi:90,  key:'tempo'},
    {z:'Z4', label:'Threshold',     hi:105, key:'threshold'},
    {z:'Z5', label:'VO\u2082max',        hi:120, key:'vo2'},
    {z:'Z6', label:'Anaerobic',     hi:150, key:'anaerobic'},
    {z:'Z7', label:'Neuromuscular', hi:null, key:'anaerobic', color:'#7450E0'}
  ];
  function powerZoneIndex(w){
    var f = rideFtp();
    if(w === null || w === undefined || !f) return -1;
    var pct = w / f * 100;
    for(var i = 0; i < POWER_PIE_ZONES.length; i++){ if(POWER_PIE_ZONES[i].hi === null || pct <= POWER_PIE_ZONES[i].hi + 0.5) return i; }
    return POWER_PIE_ZONES.length - 1;
  }
  // Which Coggan zone a workout's focus maps to. Sweet spot straddles Z3/Z4,
  // so it takes whichever of the two got more time.
  function focusZoneIndex(wo, secs){
    if(!wo || wo.test) return -1;
    var map = {recovery:0, endurance:1, tempo:2, threshold:3, vo2:4, anaerobic:5};
    if(wo.zone === 'sweetspot') return secs[2] >= secs[3] ? 2 : 3;
    return map[wo.zone] !== undefined ? map[wo.zone] : -1;
  }

  function fmtRideDate(ms){
    var d = new Date(ms);
    var days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'], mons = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    var h = d.getHours(), mm = d.getMinutes();
    return days[d.getDay()] + ' ' + d.getDate() + ' ' + mons[d.getMonth()] + ' ' + d.getFullYear() + ', ' +
      ((h % 12) || 12) + ':' + (mm < 10 ? '0' : '') + mm + (h < 12 ? ' am' : ' pm');
  }

  // ---- parked ride: survives the Strava consent round-trip ----
  var PENDING_RIDE_KEY = 'ftpPlan_pendingRide_v1';
  function stashRide(uploadIntent){
    try{
      localStorage.setItem(PENDING_RIDE_KEY, JSON.stringify({
        key: liveState.workout ? liveState.workout.key : null,
        startDateMs: liveState.startDateMs,
        samples: liveState.samples,
        laps: liveState.laps,
        ftp: liveState.ftp || null,
        maxHr: liveState.maxHr || null,
        rpe: liveState.rpe || null,
        resSec: liveState.resSec || 0,
        savedId: liveState.savedId || null,
        upload: !!uploadIntent
      }));
    }catch(e){ console.log('Could not park the ride:', e && e.message); }
  }
  function clearStashedRide(){ try{ localStorage.removeItem(PENDING_RIDE_KEY); }catch(e){} }

  // Rebuild enough of liveState for the summary, exports and the image.
  function restoreStashedRide(){
    var s = null;
    try{ s = JSON.parse(localStorage.getItem(PENDING_RIDE_KEY)); }catch(e){}
    if(!s || !s.samples || !s.samples.length) return false;
    var wo = s.key ? byKey(s.key) : null;
    var flat = wo ? expandBlocks(wo.blocks).map(function(x){
      return {type:x.type, min:x.min, pct:x.pct, pctEnd:x.pctEnd, label:x.label, seconds:Math.round(x.min * 60)};
    }) : [];
    liveState.workout = wo;
    liveState.flat = flat;
    liveState.totalSeconds = flat.reduce(function(a, x){ return a + x.seconds; }, 0) || s.samples.length;
    liveState.samples = s.samples;
    liveState.laps = s.laps || [];
    liveState.startDateMs = s.startDateMs;
    liveState.ftp = s.ftp || null;
    liveState.maxHr = s.maxHr || null;
    liveState.rpe = s.rpe || null;
    liveState.resSec = s.resSec || 0;
    liveState.savedId = s.savedId || null;   // already in the log; don't save it twice
    liveState.stravaActivityId = null;
    liveState.workFactor = 1;
    liveState.elapsedTotal = liveState.totalSeconds;
    liveState.active = false;
    showSummary();
    if(s.upload && stravaConnected()) stravaUpload();
    return true;
  }

  // ---- FTP estimate from a fitness test ----
  // Both formulas are the ones the mainstream platforms use: 95% of the
  // 20-minute average, or 75% of the best rolling minute on a ramp.
  function estimateFtp(){
    var wo = liveState.workout;
    if(!wo || !wo.test) return null;
    var s = liveState.samples, laps = liveState.laps;

    if(wo.test === 'ftp20'){
      var lap = laps.filter(function(l){ return l.type === 'test'; })[0];
      if(!lap) return {ok:false, why:'The 20-minute segment wasn’t reached.'};
      var vals = s.slice(lap.start, lap.end).map(function(x){ return x.power; }).filter(function(v){ return v !== null; });
      if(vals.length < 60) return {ok:false, why:'No power data was recorded during the test.'};
      var mins = (lap.end - lap.start) / 60;
      if(mins < 18) return {ok:false, why:'The test was cut short at ' + Math.round(mins) + ' minutes — it needs the full 20 for a reliable number.'};
      var avg = vals.reduce(function(a, b){ return a + b; }, 0) / vals.length;
      return {ok:true, ftp:Math.round(avg * FTP20_SHARE), basis:'20-min average ' + Math.round(avg) + ' W × 0.95'};
    }

    if(wo.test === 'ramp'){
      // Best rolling 60 s across the ramp steps only (not warm-up or cool-down).
      var steps = laps.filter(function(l){ return /^Step /.test(l.label); });
      if(!steps.length) return {ok:false, why:'No ramp steps were completed.'};
      var from = steps[0].start, to = steps[steps.length - 1].end;
      var pw = s.slice(from, to).map(function(x){ return x.power; });
      var best = 0, sum = 0, cnt = 0, q = [];
      for(var i = 0; i < pw.length; i++){
        var v = pw[i] === null ? 0 : pw[i];
        q.push(v); sum += v; cnt++;
        if(q.length > 60){ sum -= q.shift(); cnt--; }
        if(q.length === 60) best = Math.max(best, sum / 60);
      }
      if(pw.filter(function(v){ return v !== null; }).length < 60) return {ok:false, why:'No power data was recorded during the ramp.'};
      if(best === 0) return {ok:false, why:'Not enough of the ramp was ridden to estimate.'};
      var reached = liveState.rampFailedAtStep || steps[steps.length - 1].label;
      return {ok:true, ftp:Math.round(best * RAMP_SHARE), basis:'best 1-min ' + Math.round(best) + ' W × 0.75, reached ' + reached};
    }
    return null;
  }

  function renderFtpEstimate(){
    var est = estimateFtp();
    els.ftpEstimate.style.display = est ? 'block' : 'none';
    if(!est) return;
    if(!est.ok){
      els.ftpEstimate.innerHTML = '<div class="ftp-est-title">FTP estimate</div>' +
        '<p class="ftp-est-why">' + est.why + '</p>';
      return;
    }
    // No previous FTP to compare against on a first-ever test.
    var deltaStr;
    if(!hasFtp()){
      deltaStr = 'your first result';
    } else {
      var delta = est.ftp - ftp;
      deltaStr = delta === 0 ? 'unchanged' : (delta > 0 ? '+' : '') + delta + ' W from ' + ftp;
    }
    els.ftpEstimate.innerHTML =
      '<div class="ftp-est-title">Estimated FTP</div>' +
      '<div class="ftp-est-line"><div class="ftp-est-value">' + est.ftp + '<span>W</span></div>' +
      '<button class="lv-pill" id="applyFtpBtn">Set FTP to ' + est.ftp + ' W</button></div>' +
      '<p class="ftp-est-why">' + est.basis + ' · <b>' + deltaStr + '</b></p>';
    document.getElementById('applyFtpBtn').addEventListener('click', function(){
      ftp = est.ftp;
      try{ localStorage.setItem(FTP_KEY, String(ftp)); }catch(e){}
      els.ftpInput.value = ftp;
      render();
      this.textContent = 'FTP set to ' + ftp + ' W';
      this.disabled = true;
    });
  }

  // ---- first-run FTP prompt ----
  // Triggered by "we don't know your FTP", not by "first visit": the former is
  // a condition that self-heals across devices and stops the moment it's
  // answered, the latter is a flag that's wrong on every second browser.
  var INTRO_KEY = 'ftpPlan_introDone_v1';
  function introDismissed(){
    try{ return localStorage.getItem(INTRO_KEY) === '1'; }catch(e){ return false; }
  }
  function closeIntro(remember){
    document.getElementById('introModal').style.display = 'none';
    if(remember){ try{ localStorage.setItem(INTRO_KEY, '1'); }catch(e){} }
  }
  function maybeShowIntro(){
    if(hasFtp() || introDismissed()) return;
    var m = document.getElementById('introModal');
    if(!m || m.style.display === 'flex') return;
    // Name the actual ramp test so the button can't promise one that isn't there.
    var ramp = WORKOUTS.filter(function(w){ return w.test === 'ramp'; })[0];
    document.getElementById('introTestBtn').style.display = ramp ? '' : 'none';
    if(ramp) document.getElementById('introTestLen').textContent = ramp.durationMin + ' min';
    m.style.display = 'flex';
    setTimeout(function(){ document.getElementById('introFtp').focus(); }, 60);
  }
  document.getElementById('introSaveBtn').addEventListener('click', function(){
    var f = parseInt(document.getElementById('introFtp').value, 10);
    if(!(f >= 80 && f <= 500)){
      document.getElementById('introFtp').focus();
      return;
    }
    setFtp(f);
    var h = parseInt(document.getElementById('introHr').value, 10);
    if(h >= 120 && h <= 230) setMaxHr(h);
    closeIntro(true);
  });
  document.getElementById('introTestBtn').addEventListener('click', function(){
    var ramp = WORKOUTS.filter(function(w){ return w.test === 'ramp'; })[0];
    if(!ramp) return;
    closeIntro(true);
    selectWorkout(ramp.key, {scrollIntoView:true});
    startWorkout(ramp.key);
  });
  document.getElementById('introSkipBtn').addEventListener('click', function(){ closeIntro(true); });

  // FTP editable from the waiting screen, so a missing number doesn't mean
  // backing out of the player.
  document.getElementById('wdFtpInput').addEventListener('input', function(){
    var v = parseInt(this.value, 10);
    if(!(v >= 80 && v <= 500)) return;
    setFtp(v);
    paintWaitingFtp();
    loadGoal();
    paintGoal();
  });

  // Closing a ride opened from the log goes back to the log.
  function closeSummary(){
    els.summaryModal.style.display = 'none';
    exitFullscreen();
    clearStashedRide();   // the rider is done with it
    if(liveState.summaryFromLog){ liveState.summaryFromLog = false; reopenLog(); }
  }
  els.summaryCloseBtn.addEventListener('click', closeSummary);
  document.addEventListener('keydown', function(e){
    if(e.key === 'Escape' && els.summaryModal.style.display !== 'none') closeSummary();
  });
  els.summaryDeleteBtn.addEventListener('click', function(){
    var msg = liveState.summaryFromLog
      ? 'Delete this ride from the log? This can’t be undone.'
      : 'Discard this ride? It won’t be saved.';
    if(!liveState.savedId || !confirm(msg)) return;
    rideDelete(liveState.savedId).then(function(){
      liveState.savedId = null;
      refreshDoneMarks();
      closeSummary();
    });
  });
  function exportBasename(){
    var nameSlug = (liveState.workout ? liveState.workout.name : 'ride').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    var dateSlug = dayKey(liveState.startDateMs);   // the rider's own date: UTC is still yesterday on a Sydney morning
    return nameSlug + '-' + dateSlug;
  }

  els.summaryFitBtn.addEventListener('click', function(){
    var bytes = buildFitActivity(liveState.samples, liveState.startDateMs, liveState.laps);
    downloadBinary(bytes, exportBasename() + '.fit', 'application/octet-stream');
  });

  var IMG_SANS = '"Segoe UI", "Helvetica Neue", Arial, sans-serif';   // the Fitness charts use these two
  var IMG_MONO = 'Inter, "Segoe UI", "Helvetica Neue", Arial, sans-serif';

  // Cuts a string down with an ellipsis until it fits the given width.
  function fitText(ctx, text, maxW){
    if(ctx.measureText(text).width <= maxW) return text;
    var t = text;
    while(t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
    return t.replace(/\s+$/, '') + '…';
  }

  // ---- share image ----
  // A 4:3 PNG for Strava and friends, drawn like the ride screen: the whole
  // image is the workout's zone colour and the ride time is the giant number,
  // so it still reads when a feed shows it at a fifth of this size. Always the
  // light theme's colours, so posts look the same whichever theme is on.
  var SHARE_COLORS = {recovery:'#CFC2A6', endurance:'#5877B8', tempo:'#5FAE4B', sweetspot:'#FFC02B', threshold:'#F27A1A', vo2:'#D4263A', anaerobic:'#85308A', test:'#85308A'};
  var SHARE_WHITE = /^(endurance|vo2|anaerobic|test)$/;   // white ink on these, dark on the rest
  function structureHeadline(wo){
    if(!wo) return '';
    var f = rideFtp();
    if(wo.test || !f) return wo.short || '';
    return String(wo.short || '').replace(/(\d+)%/g, function(m, p){ return Math.round(f * p / 100) + ' W'; }).replace(/ — /g, ': ').replace(/ ?@ ?/g, ' at ');
  }
  // The Taaco wordmark in any ink. Null if it can't be drawn; the image goes out without it.
  async function shareLogo(w, h, ink){
    try{
      var url = getComputedStyle(document.querySelector('.wordmark')).getPropertyValue('--word').trim().replace(/^url\(["']?/, '').replace(/["']?\)$/, '');
      var img = new Image(), c = document.createElement('canvas'), x = c.getContext('2d');
      img.src = url;
      await img.decode();
      c.width = w; c.height = h;
      x.drawImage(img, 0, 0, w, h);
      x.globalCompositeOperation = 'source-in';
      x.fillStyle = ink; x.fillRect(0, 0, w, h);
      return c;
    }catch(e){ return null; }
  }
  async function buildShareImage(){
    var W = 2000, H = 1500, pad = 100, room = W - pad * 2, skyTop = 1170, sky = H - skyTop;
    var wo = liveState.workout, zone = (wo && wo.zone) || liveState.zone, S = computeSummary(liveState.samples), R = riddenBlocks();
    if(!SHARE_COLORS[zone]) zone = 'recovery';
    var ink = SHARE_WHITE.test(zone) ? '#FFFFFF' : '#14140F';
    var c = document.createElement('canvas'), x = c.getContext('2d');
    c.width = W; c.height = H;
    function head(px){ x.font = '400 ' + px + 'px "Big Shoulders", Inter, Impact, sans-serif'; }
    function sans(px){ x.font = '500 ' + px + 'px ' + IMG_MONO; }
    try{ await Promise.all([document.fonts.load('400 100px "Big Shoulders"'), document.fonts.load('500 40px Inter')]); }catch(e){}
    x.fillStyle = SHARE_COLORS[zone]; x.fillRect(0, 0, W, H);
    x.fillStyle = ink; x.textBaseline = 'alphabetic';

    var logoW = 210, logoH = 142, logo = await shareLogo(logoW, logoH, ink);
    if(logo) x.drawImage(logo, W - pad - logoW, 84);

    // Name, then what the session was and when.
    var name = wo ? wo.name : 'Indoor ride', px = 170, nameRoom = room - logoW - 60;
    head(px);
    while(px > 90 && x.measureText(name).width > nameRoom){ px -= 5; head(px); }
    x.fillText(fitText(x, name, nameRoom), pad, 213);
    var day = new Date(liveState.startDateMs || Date.now()).toLocaleDateString('en-AU', {weekday:'short', day:'numeric', month:'short', year:'numeric'}).replace(/,/g, '');
    sans(42);
    x.fillText(fitText(x, [structureHeadline(wo), day].filter(Boolean).join(', '), room), pad, 287);

    // Ride time, as big as the width allows.
    var time = mmss(S.duration);
    head(700);
    px = Math.min(700, Math.floor(700 * room / x.measureText(time).width));
    head(px);
    var m = x.measureText(time), tall = m.actualBoundingBoxAscent;
    x.fillText(time, pad + m.actualBoundingBoxLeft, 340 + (560 + tall) / 2);

    var at = pad;
    [['Normalised', S.np, 'W'], ['Heart rate', S.avgHr, 'bpm'], ['Max heart rate', S.maxHr, 'bpm'], ['Training stress', S.tss, '']].forEach(function(r){
      if(r[1] === null || r[1] === undefined) return;
      sans(38);
      x.fillText(r[0], at, 965);
      var wide = x.measureText(r[0]).width, unit = r[2] ? x.measureText(r[2]).width + 10 : 0;
      head(120);
      var w = x.measureText(r[1]).width;
      x.fillText(r[1], at - 2, 1084);
      sans(38);
      if(r[2]) x.fillText(r[2], at + w + 10, 1084);
      at += Math.max(wide, w + unit) + 150;
    });

    // The ride: one block per lap at its average power, as on the summary.
    var f = rideFtp(), top = f ? f * 1.2 : 1, gap = 5;
    R.list.forEach(function(l){ if(l.avg) top = Math.max(top, l.avg); });
    R.list.forEach(function(l){
      var x0 = l.start / R.total * W + (l.start ? gap / 2 : 0), x1 = Math.max(l.end / R.total * W - (l.end < R.total ? gap / 2 : 0), x0 + 1);
      var tallB = Math.max(4, (R.hasPower ? (l.avg || 0) / top : blockFrac(l.pct)) * sky);
      x.globalAlpha = l.work ? 0.32 : 0.16;
      x.fillStyle = '#14140F';
      x.fill(new Path2D(blockPath({x0:x0, x1:x1, y:H - tallB, r:Math.min(10, (x1 - x0) / 2, tallB / 2)}, H)));
      x.globalAlpha = 1;
      if(!l.work || !l.avg) return;
      var text = Math.round(l.avg) + ' W';
      head(64);
      if(x1 - x0 < x.measureText(text).width + 24 || tallB < 130) return;
      x.fillStyle = ink; x.textAlign = 'center';
      x.fillText(text, (x0 + x1) / 2, H - 36);
      x.textAlign = 'left';
    });
    var hr = pulsePath(W, sky, 3);
    if(hr){
      x.translate(0, skyTop);
      x.strokeStyle = ink; x.lineWidth = 9; x.lineJoin = x.lineCap = 'round';
      x.stroke(new Path2D(hr));
    }
    return c;
  }

  // One tap, one look, so posts stay uniform.
  if(els.openShareBtn) els.openShareBtn.addEventListener('click', async function(){
    var btn = this, label = btn.querySelector('.open-share-label'), name = exportBasename() + '.png';
    if(btn.disabled) return;
    btn.disabled = true;
    try{
      var canvas = await buildShareImage();
      var blob = await new Promise(function(done){ canvas.toBlob(done, 'image/png'); });
      if(!blob) throw new Error('No image');
      downloadBinary(blob, name, 'image/png');
      if(label) label.textContent = 'Share image';
    }catch(e){
      console.error('Image export failed:', e);
      if(label) label.textContent = 'Image export failed';
    }
    btn.disabled = false;
  });