  // ---------- GUIDE AND ZONES ----------
  // Two reference pages that share one shell (#refPage): a full page on a phone,
  // a large panel on desktop. Opened from Settings or the desktop's ... menu.
  var REF = {page:null, tab:'power', step:0, from:null};
  var REF_X = '<button class="ref-x" type="button" data-ref-close aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg></button>';

  // Hardest first. A range is [low, high) as text, in the unit given.
  function refBand(key, name, feel, value, unit, cls){
    return '<div class="ref-z' + (cls || '') + '" style="background:var(--c-' + key + ');color:var(--on-' + key + ')"><span><b>' + name + '</b><small>' + feel + '</small></span>' +
      '<span class="ref-v">' + value + '<i>' + unit + '</i></span></div>';
  }
  function refPowerHtml(){
    var has = hasFtp(), v = function(p){ return has ? watts(p) : p; }, unit = has ? 'W' : '%';
    var out = '';
    ZONE_BANDS.slice().reverse().forEach(function(b){
      var next = ZONE_BANDS[ZONE_BANDS.indexOf(b) + 1];
      out += refBand(b.key, b.label, b.feel, b.hi === null ? v(b.lo) + '+' : b.lo === 0 ? 'Under ' + v(next.lo) : v(b.lo) + ' to ' + v(b.hi), unit);
      if(b.key === 'threshold') out += refBand('sweetspot', 'Sweet Spot', 'Hard but steady', v(SWEET_SPOT_BAND.lo) + ' to ' + v(SWEET_SPOT_BAND.hi), unit, ' in');
    });
    return out + '<p class="ref-note">Sweet Spot overlaps the top of Tempo and the bottom of Threshold. Strava has no Sweet Spot, so those rides show there as Tempo and Threshold.</p>';
  }
  function refHrHtml(){
    var bpm = maxHr ? hrZoneBpm(maxHr) : HR_ZONES.map(function(z){ return {lo:Math.round(z.lo), hi:z.hi === null ? null : Math.round(z.hi)}; });
    var unit = maxHr ? 'bpm' : '%';
    return HR_ZONES.map(function(z, i){
      return refBand(z.key, z.label, z.feel, bpm[i].hi === null ? bpm[i].lo + '+' : i === 0 ? 'Under ' + bpm[1].lo : bpm[i].lo + ' to ' + bpm[i].hi, unit);
    }).reverse().join('');
  }
  function refZonesHtml(){
    var ftpText = hasFtp() ? 'From your FTP of <b>' + ftp + ' W</b>' : 'Percent of FTP. Set yours to see watts.';
    var hrText = maxHr ? 'From your max of <b>' + maxHr + ' bpm</b>' : 'Percent of max. Set yours to see bpm.';
    var col = function(id, title, sub, body){
      return '<section class="ref-col" data-col="' + id + '"><h3>' + title + '</h3><p class="ref-sub">' + sub + '</p><div class="ref-stack">' + body + '</div></section>';
    };
    var tab = function(id, title){ return '<button type="button" data-ref-tab="' + id + '" aria-pressed="' + (REF.tab === id) + '">' + title + '</button>'; };
    return '<div class="ref-tabs" role="group" aria-label="Zones by">' + tab('power', 'Power') + tab('hr', 'Heart rate') + '</div>' +
      '<div class="ref-cols" data-show="' + REF.tab + '">' + col('power', 'Power', ftpText, refPowerHtml()) + col('hr', 'Heart rate', hrText, refHrHtml()) + '</div>';
  }

  function refGuideHtml(){
    var phone = mqMobile.matches, tap = phone ? 'Tap' : 'Click';
    var steps = [
      ['Set up', [
        '<b>Wake your trainer and strap</b>, then ' + (phone ? 'tap their tiles on the You tab' : 'open Connect your gear at the top') + ' to connect.',
        '<b>Set your FTP.</b> Every target is worked out from it. Not sure what yours is? Do a fitness test.',
        '<b>Log in to Strava</b> once if you want to send rides there.',
        'Use Chrome or Edge on a computer or Android phone. Safari and iPhone browsers don\'t allow Bluetooth trainers.']],
      ['Pick a ride', [
        '<b>Quick Pick</b> asks how long and how hard, then finds rides that fit.',
        'Or narrow the list with <b>Duration</b> and <b>Zone</b>.',
        '<b>Chillies</b> show how tough a ride is compared with others in its zone.',
        tap + ' the <b>star</b> on a ride to save it.']],
      ['Ride', [
        'Press <b>Start</b> and pedal. It counts 3, 2, 1 and goes.',
        'The colour <b>drains</b> as each block runs out. The skyline is your whole ride.',
        'Too hard? The <b>arrows</b> beside Target turn it up or down.',
        '<b>ERG</b> holds the watts for you. <b>Resistance</b> feels like a road: you hit the target with your legs and gears. In both, the arrows move the target.',
        '<b>Stop pedalling</b> to pause. Pedal to carry on.',
        '<b>Skip</b> jumps to the next block. <b>End</b> finishes early.']],
      ['Finish', [
        'Your ride <b>saves itself</b> when the clock runs out.',
        tap + ' how hard it felt, from 1 to 10.',
        '<b>Sync to Strava</b>, share an image, or save the .fit file.',
        'After a fitness test, you can set your new FTP right there.']]
    ];
    return '<div class="ref-steps">' + steps.map(function(s, i){
      var open = !phone || i === REF.step, head = '<i>' + (i + 1) + '</i><span>' + s[0] + '</span>';
      return '<section class="ref-step' + (open ? ' open' : '') + '"><h3>' + (phone
        ? '<button type="button" data-ref-step="' + i + '" aria-expanded="' + open + '">' + head + '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M9 1.5v15M1.5 9h15"/></svg></button>'
        : head) + '</h3><div class="ref-body"' + (open ? '' : ' hidden') + '>' + s[1].map(function(l){ return '<p>' + l + '</p>'; }).join('') + '</div></section>';
    }).join('') + '</div>' + (phone ? '' :
      '<div class="ref-keys"><span><kbd>Enter</kbd>start</span><span><kbd>Space</kbd>pause or resume</span><span><kbd>\u2191</kbd><kbd>\u2193</kbd>browse, or change intensity while riding</span><span><kbd>Esc</kbd>close</span></div>');
  }

  function paintRef(){
    if(!REF.page) return;
    var guide = REF.page === 'guide';
    els.refPage.setAttribute('aria-label', guide ? 'Guide' : 'Zones');
    els.refPage.firstElementChild.innerHTML = '<header class="ref-head"><h2>' + (guide ? 'Guide' : 'Zones') + '</h2>' + REF_X + '</header>' + (guide ? refGuideHtml() : refZonesHtml());
  }
  // Repaint, keeping the keyboard on the button that was just used.
  function repaintRef(sel){ paintRef(); var b = els.refPage.querySelector(sel); if(b) b.focus({preventScroll:true}); }
  function openRef(page){
    REF.page = page; REF.step = 0;
    REF.from = document.activeElement;
    paintRef();
    els.refPage.hidden = false;
    els.refPage.firstElementChild.scrollTop = els.refPage.scrollTop = 0;
    document.getElementById('appShell').inert = true;
    els.refPage.querySelector('.ref-x').focus({preventScroll:true});
  }
  function closeRef(){
    if(!REF.page) return;
    REF.page = null;
    els.refPage.hidden = true;
    document.getElementById('appShell').inert = false;
    var back = REF.from && REF.from.offsetParent ? REF.from : document.getElementById('tbMore');
    if(back && back.offsetParent) back.focus({preventScroll:true});
  }
  els.guideBtn.addEventListener('click', function(){ openRef('guide'); });
  els.zonesBtn.addEventListener('click', function(){ openRef('zones'); });
  els.refPage.addEventListener('click', function(e){
    var b;
    if(e.target === els.refPage || e.target.closest('[data-ref-close]')) closeRef();
    else if((b = e.target.closest('[data-ref-tab]'))){ REF.tab = b.getAttribute('data-ref-tab'); repaintRef('[data-ref-tab="' + REF.tab + '"]'); }
    else if((b = e.target.closest('[data-ref-step]'))){
      var i = +b.getAttribute('data-ref-step');
      REF.step = REF.step === i ? -1 : i;
      repaintRef('[data-ref-step="' + i + '"]');
    }
  });
  // While a page is open the list underneath mustn't react to the keyboard.
  document.addEventListener('keydown', function(e){
    if(!REF.page) return;
    if(e.key === 'Escape') closeRef();
    e.stopImmediatePropagation();
  }, true);
  mqMobile.addEventListener('change', paintRef);
