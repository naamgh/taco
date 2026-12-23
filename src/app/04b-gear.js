  // ---------- YOUR GEAR ----------
  // The two connection tiles (desktop panel and the phone's You page) and the
  // one button in the desktop top bar. A connected tile fills with colour and
  // shows live numbers, so you can see the gear works before starting a ride.
  // The bolt pulses with your pedal strokes, the heart with your heart rate.
  var GEAR_ASK_MS = 3500;
  function gearPart(s, live){
    if(s.connected)    return {state:'on', text:live};
    if(s.busy)         return {state:'wait', text:'Connecting'};
    if(s.reconnecting) return {state:'wait lost', text:'Lost it, retrying'};
    if(s.looking)      return {state:'wait', text:'Looking'};
    return {state:bleAvailable() ? 'off' : 'off none', text:bleAvailable() ? 'Connect' : 'Not in this browser'};
  }
  function gearSet(el, text){ if(el && el.textContent !== text) el.textContent = text; }
  // Only touch the speed when it really changes: resetting it restarts the pulse.
  function gearPulse(name, sec){
    var root = document.documentElement, had = parseFloat(root.style.getPropertyValue(name));
    if(!had || Math.abs(had - sec) / had > 0.06) root.style.setProperty(name, sec.toFixed(2) + 's');
  }
  function paintGearTile(btn, big, unit, name, s, part, num, what){
    var ask = !!s.askOff && s.connected;
    btn.className = 'gear-tile gear-' + what + ' ' + part.state + (ask ? ' ask' : num ? ' num' : '');
    btn.disabled = !!s.busy || !bleAvailable();
    gearSet(big, ask ? 'Tap again to disconnect' : part.text);
    gearSet(unit, num && !ask ? (what === 'trainer' ? 'W' : 'bpm') : '');
    gearSet(name, s.connected && !ask ? ((s.device && s.device.name) || 'Connected') : '');
    var label = what === 'trainer' ? 'trainer' : 'heart rate';
    btn.setAttribute('aria-label', s.connected ? (ask ? 'Tap again to disconnect ' : 'Disconnect ') + label : part.state === 'off' ? 'Connect ' + label : (label.charAt(0).toUpperCase() + label.slice(1) + ': ' + part.text));
  }
  function paintGear(){
    if(!els.trainerBtn) return;
    var t = trainerState, h = hrState;
    var fresh = t.connected && liveReadouts.trainerAtMs && now() - liveReadouts.trainerAtMs < 3000;
    var pw = fresh && liveReadouts.power > 5 ? Math.round(liveReadouts.power) : 0;
    var bpm = h.connected && liveReadouts.hr > 0 ? Math.round(liveReadouts.hr) : 0;
    var cad = fresh && liveReadouts.cadence > 20 ? liveReadouts.cadence : 0;
    var tp = gearPart(t, pw ? String(pw) : 'Ready'), hp = gearPart(h, bpm ? String(bpm) : 'Ready');
    gearPulse('--bolt', cad ? 60 / cad : 2);
    gearPulse('--beat', bpm ? 60 / bpm : 1);
    paintGearTile(els.trainerBtn, els.trainerAction, els.trainerUnit, els.trainerLabel, t, tp, pw, 'trainer');
    paintGearTile(els.hrBtn, els.hrAction, els.hrUnit, els.hrLabel, h, hp, bpm, 'hr');

    var b = els.tbConns; if(!b) return;
    var text, wait = false;
    if(LOG_MODE) text = stravaConnected() ? 'Strava connected' : 'Connect Strava';
    else if(t.connected && h.connected) text = 'Ready to ride';
    else if(t.reconnecting || h.reconnecting){ text = (t.reconnecting ? 'Trainer' : 'Heart rate') + ' lost, retrying'; wait = true; }
    else if(t.busy || h.busy){ text = 'Connecting'; wait = true; }
    else if(t.looking || h.looking){ text = t.connected ? 'Looking for heart rate' : h.connected ? 'Looking for trainer' : 'Looking for your gear'; wait = true; }
    else text = t.connected ? 'Connect heart rate' : h.connected ? 'Connect trainer' : 'Connect your gear';
    b.className = 'tb-gear' + (!LOG_MODE && t.connected && h.connected ? ' on' : '') + (wait ? ' wait' : '') +
      (t.connected && !LOG_MODE ? ' has-t' : '') + (h.connected && !LOG_MODE ? ' has-h' : '');
    gearSet(els.tbGearText, text);
    gearSet(els.tbGearHr, bpm ? String(bpm) : '');
  }
  // A stray tap from the bike shouldn't drop the trainer, so disconnecting
  // takes a second tap.
  function gearTap(s, connect){
    if(!(s.connected && s.device)){ connect(); return; }
    clearTimeout(s.askOff);
    if(!s.askOff){
      s.askOff = setTimeout(function(){ s.askOff = 0; paintGear(); }, GEAR_ASK_MS);
      paintGear(); return;
    }
    s.askOff = 0;
    s.userDisconnected = true;   // don't auto-retry a deliberate disconnect
    s.device.gatt.disconnect();
    paintGear();
  }
  els.trainerBtn.addEventListener('click', function(){ gearTap(trainerState, connectTrainer); });
  els.hrBtn.addEventListener('click', function(){ gearTap(hrState, connectHr); });
  // Live numbers while something is connected and the page is in view.
  setInterval(function(){
    if((trainerState.connected || hrState.connected) && !document.hidden && !liveState.active) paintGear();
  }, 500);
