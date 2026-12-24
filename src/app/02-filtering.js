  // ============================================================
  // LIBRARY FILTERING
  // ============================================================
  // Sort is a remembered preference (not a filter): default Name (A–Z), then
  // whatever the rider last chose.
  var SORT_KEY = 'ftpPlan_sort_v1';
  var savedSort = 'name';
  try{ var _s = localStorage.getItem(SORT_KEY); if(_s) savedSort = _s; }catch(e){}
  var filters = {duration:null, zone:null, shape:null, spice:null, search:'', sort:savedSort, starredOnly:false};
  // Set by the desktop chrome (10-desktop-nav) so the compact top filter bar can
  // mirror slider state every time the filters re-render. Null on mobile.
  var onFiltersRendered = null;

  // Whether the recommended badges are shown at all. A preference, not a
  // filter: on, the badged rides wear the pill and lead the list; off, the
  // library is just the library and the rider picks their own way through.
  // On by default, so a newcomer gets the guidance; remembered once changed.
  // Recommended rides always wear their badge and lead the list. (The toggle
  // that could hide them was removed 2026-09-24.)
  var showRec = true;

  // Display order for the Shape filter. Labels come from the library so the
  // app and generator can't disagree about what a shape is called.
  var SHAPE_ORDER = ['short','long','overunder','micro','ladder','steady'];
  var SHAPE_FALLBACK = {
    short:{label:'Short intervals'}, long:{label:'Long intervals'}, overunder:{label:'Over/unders'},
    micro:{label:'Micro'}, ladder:{label:'Ladders'}, steady:{label:'Steady'}
  };
  function shapeLabel(k){
    var s = (LIBRARY && LIBRARY.shapes && LIBRARY.shapes[k]) || SHAPE_FALLBACK[k];
    return s ? s.label : k;
  }

  var SORT_OPTIONS = [
    {v:'starred',  label:'Starred first'},
    {v:'tss',      label:'Hardest first'},
    {v:'tss-asc',  label:'Easiest first'},
    {v:'dur',      label:'Longest first'},
    {v:'dur-asc',  label:'Shortest first'},
    {v:'name',     label:'Name (A–Z)'}
  ];

  // ---- favourites ----
  var FAVS_KEY = 'ftpPlan_favs_v1';
  function loadFavs(){
    try{ return JSON.parse(localStorage.getItem(FAVS_KEY)) || {}; }catch(e){ return {}; }
  }
  function saveFavs(){
    try{ localStorage.setItem(FAVS_KEY, JSON.stringify(favs)); }catch(e){}
  }
  var favs = loadFavs();
  function isFav(k){ return !!favs[k]; }
  function toggleFav(k){
    if(favs[k]) delete favs[k]; else favs[k] = true;
    saveFavs();
  }
  function starSvg(){
    return '<svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">' +
      '<path d="M12 3.6l2.6 5.3 5.8.85-4.2 4.1 1 5.75L12 16.9l-5.2 2.7 1-5.75-4.2-4.1 5.8-.85L12 3.6z" ' +
      'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>';
  }

  // Broad at the stem, tapering to a point \u2014 a constant-width curve reads
  // as a crescent, not a chilli.
  var CHILLI_HEAT = ['#8FD14F','#D7D14F','#F2B84A','#F2764A','#FF3B30'];
  function chilliSvg(colour, stem){
    return '<svg class="chilli" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<path d="M11.4 6.4C10.7 4.5 11.8 2.6 13.9 2.4" stroke="' + (stem || '#5FE39A') +
        '" stroke-width="1.9" stroke-linecap="round"/>' +
      '<path d="M11.2 6C15.8 4.6 19.6 7.2 20.2 11.6C20.9 16.8 15.6 21.6 9 22.6' +
        'C7.6 22.8 7 21.3 8.1 20.6C11.4 18.4 12.8 14.8 12.4 11C12.2 8.8 12 7 11.2 6Z" ' +
        'fill="' + colour + '"/></svg>';
  }
  function chillies(n){
    var out = '<span class="chillies" title="Spice ' + n + ' of 5">';
    for(var i = 1; i <= n; i++){
      out += chilliSvg(CHILLI_HEAT[n-1]);
    }
    return out + '</span>';
  }

  // "How hard should it feel" filters on three groups, not the exact 1-5 chilli
  // rating (picking a 3 vs a 4 just reads as false precision). Cards still show
  // the exact rating; only the filter groups. Easy = 1-2, Medium = 3-4, Hard = 5.
  var SPICE_ORDER = ['easy', 'medium', 'hard'];
  var SPICE_GROUPS = {easy:[1,2], medium:[3,4], hard:[5]};
  var SPICE_LABEL = {easy:'Easy', medium:'Medium', hard:'Hard'};
  var SPICE_HEAT = {easy:CHILLI_HEAT[0], medium:CHILLI_HEAT[2], hard:CHILLI_HEAT[4]};
  function spiceGroupOf(n){ return n <= 2 ? 'easy' : (n <= 4 ? 'medium' : 'hard'); }


  // ---- filter sliders ----
  // A segmented single-pick slider. `segs` are the track colours (index 0 is
  // the neutral "Any"); the knob snaps to the centre of the chosen segment.
  // While dragging the knob tracks the cursor 1:1 (clamped to the first/last
  // segment centres) — without that it only ever jumps between segment
  // centres and small movements give no feedback, which reads as a dead drag.
  function segSlider(el, segs, cb){
    var N = segs.length;
    el.innerHTML = '<div class="fbar">' +
      segs.map(function(c){ return '<span style="background:' + c + '"></span>'; }).join('') +
      '</div><div class="fknob"></div>';
    el.setAttribute('aria-valuemax', N - 1);
    var knob = el.querySelector('.fknob'), val = 0;
    function place(){ knob.style.left = ((val + 0.5) / N * 100) + '%'; }
    function set(v, quiet){
      v = Math.max(0, Math.min(N - 1, v));
      if(v === val) return;
      val = v;
      el.setAttribute('aria-valuenow', val);
      if(!quiet) cb(val);
    }
    function segAt(x){
      var r = el.getBoundingClientRect();
      return Math.max(0, Math.min(N - 1, Math.floor((x - r.left) / r.width * N)));
    }
    function follow(x){
      var r = el.getBoundingClientRect(), half = r.width / (2 * N);
      var px = Math.max(half, Math.min(r.width - half, x - r.left));
      knob.style.left = (px / r.width * 100) + '%';
    }
    var drag = false;
    function end(){ if(!drag) return; drag = false; el.classList.remove('dragging'); place(); }
    el.addEventListener('pointerdown', function(e){
      e.preventDefault();                                  // don't fight text selection
      drag = true; el.classList.add('dragging');
      try{ el.setPointerCapture(e.pointerId); }catch(_){}   // never let this abort the click
      set(segAt(e.clientX)); follow(e.clientX);
    });
    el.addEventListener('pointermove', function(e){ if(!drag) return; set(segAt(e.clientX)); follow(e.clientX); });
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('lostpointercapture', end);
    window.addEventListener('pointerup', end);             // safety net if capture is lost
    // Wheel over the bar nudges one segment. Deltas accumulate so a trackpad
    // flick steps once rather than flying across the range.
    var acc = 0;
    el.addEventListener('wheel', function(e){
      e.preventDefault();
      var dy = e.deltaY || 0, dx = e.deltaX || 0;
      acc += Math.abs(dx) > Math.abs(dy) ? dx : -dy;       // positive = move right
      if(Math.abs(acc) < 30) return;
      var dir = acc > 0 ? 1 : -1; acc = 0;
      set(val + dir); place();
    }, {passive:false});
    // Used by renderFilters to push state in without firing the callback back.
    el.__sync = function(v){ set(v, true); place(); };
    place();
  }

  // data-txt keeps the original text so a segment marked unavailable (its
  // label swapped for a ×) can be restored when the combination opens up again.
  function segLabels(el, labels){
    var n = labels.length;
    el.innerHTML = labels.map(function(t, i){
      return '<span data-txt="' + t + '" style="left:' + ((i + 0.5) / n * 100) + '%">' + t + '</span>';
    }).join('');
  }
  function markSegLabel(el, v){
    [].forEach.call(el.children, function(s, i){ s.classList.toggle('on', i === v); });
  }

  // Each shape drawn as its own power-profile silhouette: bars on a baseline,
  // given as [x, width, height] in a 60x30 box.
  var SHAPE_GLYPHS = {
    short:     [[6,7,22],[20,7,22],[34,7,22],[48,7,22]],
    long:      [[6,20,18],[34,20,18]],
    overunder: [[5,12,22],[17,12,13],[29,12,22],[41,12,13]],
    micro:     [[5,3,19],[11,3,19],[17,3,19],[23,3,19],[29,3,19],[35,3,19],[41,3,19],[47,3,19]],
    ladder:    [[5,11,8],[18,11,14],[31,11,20],[44,11,25]],
    steady:    [[6,48,13]]
  };
  function glyphSvg(bars){
    if(!bars) return '';
    var base = 27;
    return '<svg class="glyph" viewBox="0 0 60 30" aria-hidden="true">' + bars.map(function(b){
      return '<rect x="' + b[0] + '" y="' + (base - b[2]) + '" width="' + b[1] + '" height="' + b[2] + '" rx="1.5"/>';
    }).join('') + '</svg>';
  }

  // Coggan numbering, not 1-6 positions. The library has no Z1 recovery rides,
  // so Endurance is Z2. Sweet Spot isn't a zone of its own — it's the 88-94%
  // band across the top of Z3 and the bottom of Z4 — so it gets "SS", and a
  // fitness test isn't a training zone at all, so it gets "T".
  var ZONE_SEG_LABEL = {
    endurance:'2', tempo:'3', sweetspot:'SS', threshold:'4',
    vo2:'5', anaerobic:'6', test:'T'
  };

  // The slider options, rebuilt only when the library's contents change.
  var filterOpts = null, filterSig = '';

  function buildFilterControls(){
    var durations = [];
    WORKOUTS.forEach(function(w){ if(durations.indexOf(w.durationMin) < 0) durations.push(w.durationMin); });
    durations.sort(function(a, b){ return a - b; });

    var zones = FILTER_ZONES.filter(function(z){
      return ZONES[z] && WORKOUTS.some(function(w){ return w.zone === z; });
    });
    var shapes = SHAPE_ORDER.filter(function(k){
      // Only offer shapes the library actually contains. ('test' is
      // deliberately absent from SHAPE_ORDER: tests are a focus, not a shape.)
      return WORKOUTS.some(function(w){ return w.shape === k; });
    });

    var sig = durations.join(',') + '|' + zones.join(',') + '|' + shapes.join(',');
    if(sig === filterSig) return;
    filterSig = sig;
    filterOpts = {durations:durations, zones:zones, shapes:shapes};

    // Time — a single flat grey bar; the labels and knob carry the meaning.
    var durCols = [];
    for(var i = 0; i <= durations.length; i++) durCols.push('var(--seg-any)');
    segSlider(els.durFilter, durCols,
      function(v){ setFilter('duration', v === 0 ? null : durations[v - 1]); });
    segLabels(els.durSegLabels, ['Any'].concat(durations.map(String)));

    // Zone — the colour bar is the zone legend. Tests get a "T" rather than a
    // number, since a fitness test isn't one of the numbered training zones.
    // Tests share the anaerobic red, so they'd melt into the segment next door.
    // Striping them keeps the "different kind of thing" signal the old dashed
    // test chip had.
    segSlider(els.zoneFilter, ['var(--seg-any)'].concat(zones.map(function(z){
      return z === 'test'
        ? 'repeating-linear-gradient(45deg,' + ZONES[z].color + ' 0 4px,rgba(10,12,17,.42) 4px 8px)'
        : ZONES[z].color;
    })), function(v){ setFilter('zone', v === 0 ? null : zones[v - 1]); });
    segLabels(els.zoneSegLabels, ['Any'].concat(zones.map(function(z){
      return ZONE_SEG_LABEL[z] || '?';
    })));

    // Spice — grouped Easy / Medium / Hard, each a heat swatch from the ramp.
    segSlider(els.spiceFilter, ['var(--seg-any)', SPICE_HEAT.easy, SPICE_HEAT.medium, SPICE_HEAT.hard],
      function(v){ setFilter('spice', v === 0 ? null : SPICE_ORDER[v - 1]); });
    segLabels(els.spiceSegLabels, ['Any', 'Easy', 'Medium', 'Hard']);

    els.shapeFilter.innerHTML = shapes.map(function(k){
      return '<button type="button" class="shape-tile" data-shape="' + k + '">' +
        glyphSvg(SHAPE_GLYPHS[k]) + '<span class="name">' + shapeLabel(k) + '</span></button>';
    }).join('');
    [].forEach.call(els.shapeFilter.querySelectorAll('[data-shape]'), function(b){
      b.addEventListener('click', function(){ setFilter('shape', b.getAttribute('data-shape')); });
    });
  }

  // html, because the spice value is rendered as chilli SVGs.
  function setFilterVal(el, html, any){
    el.innerHTML = html;
    el.className = 'filter-val' + (any ? ' any' : '');
  }

  // Syncs the controls to `filters`. The sliders are built once and then only
  // repositioned, so a rebuild never interrupts a drag.
  function renderFilters(){
    buildFilterControls();
    if(!filterOpts) return;
    var o = filterOpts;

    var di = filters.duration === null ? 0 : o.durations.indexOf(filters.duration) + 1;
    els.durFilter.__sync(di);
    markSegLabel(els.durSegLabels, di);
    setFilterVal(els.durVal, di === 0 ? 'Any' : o.durations[di - 1] + ' min', di === 0);

    var zi = filters.zone === null ? 0 : o.zones.indexOf(filters.zone) + 1;
    els.zoneFilter.__sync(zi);
    markSegLabel(els.zoneSegLabels, zi);
    setFilterVal(els.zoneVal, zi === 0 ? 'Any' : ZONES[o.zones[zi - 1]].label, zi === 0);

    var si = filters.spice === null ? 0 : (SPICE_ORDER.indexOf(filters.spice) + 1);
    els.spiceFilter.__sync(si);
    markSegLabel(els.spiceSegLabels, si);
    setFilterVal(els.spiceVal, si === 0 ? 'Any' : SPICE_LABEL[filters.spice], si === 0);
    els.spiceLabel.classList.toggle('hot', filters.spice === 'hard');

    [].forEach.call(els.shapeFilter.querySelectorAll('[data-shape]'), function(b){
      b.classList.toggle('on', filters.shape === b.getAttribute('data-shape'));
    });
    paintShapeAny();

    // Mark the options that lead nowhere, so a dead end is visible before it's
    // reached rather than after.
    paintAvail(els.durFilter,   els.durSegLabels,   'duration', o.durations, di);
    paintAvail(els.zoneFilter,  els.zoneSegLabels,  'zone',     o.zones,     zi);
    paintAvail(els.spiceFilter, els.spiceSegLabels, 'spice',    SPICE_ORDER, si);
    paintShapeAvail();

    // Time, Spice and Shape don't apply while the tests are selected (see
    // filteredWorkouts), so show them standing down rather than leaving them
    // looking active but inert.
    var testsOnly = filters.zone === 'test';
    [els.durFilter, els.spiceFilter, els.shapeFilter].forEach(function(el){
      var g = el.closest('.side-group');
      if(!g) return;
      g.classList.toggle('filter-off', testsOnly);
      g.title = testsOnly ? 'Not applied while Fitness test is selected' : '';
    });
    if(onFiltersRendered) onFiltersRendered();   // mirror into the desktop top bar
    renderChips();
  }

  // The readout is also the clear control: "Any" while nothing is picked, the
  // shape's name plus a circled red × once one is.
  function paintShapeAny(){
    var a = els.shapeAny, on = filters.shape !== null;
    a.classList.toggle('is-any', !on);
    a.classList.toggle('can-clear', on);
    if(!on){
      a.textContent = 'Any';
      a.removeAttribute('title');
      a.setAttribute('aria-label', 'Shape: any');
    } else {
      var label = shapeLabel(filters.shape);
      a.innerHTML = '<span class="sa-name">' + label + '</span><span class="sa-x">×</span>';
      a.title = 'Clear shape filter';
      a.setAttribute('aria-label', 'Clear shape filter: ' + label);
    }
  }
  els.shapeAny.addEventListener('click', function(){
    if(filters.shape === null) return;
    filters.shape = null;
    renderFilters();
    renderWorkoutCards();
  });

  // ---- availability ----
  // Whether a segment still leads somewhere, holding the *other* filters
  // fixed. A facet must never constrain itself — otherwise picking one zone
  // greys out every other zone and the control appears to lock.
  function probeFilters(key, value){
    var p = {
      duration:filters.duration, zone:filters.zone, shape:filters.shape,
      spice:filters.spice, search:filters.search, starredOnly:filters.starredOnly
    };
    p[key] = value;
    return p;
  }
  function anyMatch(f){
    for(var i = 0; i < WORKOUTS.length; i++) if(passesFilters(WORKOUTS[i], f)) return true;
    return false;
  }
  function countMatching(f){
    var n = 0;
    for(var i = 0; i < WORKOUTS.length; i++) if(passesFilters(WORKOUTS[i], f)) n++;
    return n;
  }
  // `values[i]` is the filter value behind segment i+1; segment 0 is "Any",
  // which is the way out and so is never marked. `cur` is where the knob sits.
  function paintAvail(el, labelsEl, key, values, cur){
    var segs = el.querySelectorAll('.fbar span'), labs = labelsEl.children, i;
    // The tests bypass the other filters, so their segment is always live.
    function isTest(i){ return key === 'zone' && values[i-1] === 'test'; }
    var live = [];
    for(i = 0; i < segs.length; i++){
      live[i] = i === 0 || isTest(i) || anyMatch(probeFilters(key, values[i-1]));
    }
    // Parked on a × and the control offers no way out on its own, so every
    // segment that still leads somewhere lights up. The fitness test is left
    // out: it's live whatever else is set, so it would glow every single time
    // the top of the bar empties, and a test isn't the workout they came for.
    var stuck = !live[cur];
    for(i = 0; i < segs.length; i++){
      segs[i].classList.toggle('dead', !live[i]);
      segs[i].classList.toggle('lure', stuck && live[i] && !isTest(i));
      if(labs[i]){
        labs[i].classList.toggle('dead', !live[i]);
        labs[i].textContent = live[i] ? labs[i].getAttribute('data-txt') : '×';
      }
    }
  }
  function paintShapeAvail(){
    [].forEach.call(els.shapeFilter.querySelectorAll('[data-shape]'), function(b){
      var k = b.getAttribute('data-shape');
      var dead = !anyMatch(probeFilters('shape', k));
      b.classList.toggle('dead', dead);
      // The selected tile is never disabled, even if a later filter change
      // emptied it — it has to stay clickable so it can be deselected.
      b.disabled = dead && filters.shape !== k;
      b.title = dead ? 'No ' + shapeLabel(k).toLowerCase() + ' workouts match the current time, zone and spice' : '';
    });
  }

  function setFilter(key, value){
    // Clicking the active chip clears it, so a filter can be undone without
    // hunting for "Any".
    filters[key] = (filters[key] === value) ? null : value;
    renderFilters();
    renderWorkoutCards();
  }

  // ---- find a workout (quick-pick modal) ----
  // Big-button chooser for the three questions a rider can answer up front:
  // duration, effort (zone) and intensity (spice). Each is optional; the count
  // updates live and Show applies them to the list. Rows are data-driven from
  // the library so they never drift from the sliders. (Replaced the guided
  // walkthrough.)
  var findSel = {duration:null, zone:null, spice:null};
  function findVal(key, s){ return s === '' ? null : ((key === 'zone' || key === 'spice') ? s : +s); }
  function findProbe(){
    return {duration:findSel.duration, zone:findSel.zone, spice:findSel.spice,
            shape:null, search:'', starredOnly:false};
  }
  function findOptHtml(val, label, colorDot){
    var dot = colorDot ? '<span class="find-dot" style="background:' + colorDot + '"></span>' : '';
    return '<button type="button" class="find-opt" data-val="' + (val === null ? '' : val) + '">' + dot + label + '</button>';
  }
  function buildFindRows(){
    if(!filterOpts || !els.findDur) return;
    // No "Any" chip: nothing selected already means any, and re-tapping the
    // active chip clears it. The unit lives in the section header now.
    els.findDur.innerHTML = filterOpts.durations.map(function(d){ return findOptHtml(d, String(d)); }).join('');
    els.findZone.innerHTML = filterOpts.zones.filter(function(z){ return z !== 'test'; }).map(function(z){
      return findOptHtml(z, ZONES[z].label, ZONES[z].color);
    }).join('');
    els.findSpice.innerHTML = SPICE_ORDER.map(function(g){
      return '<button type="button" class="find-opt find-spice" data-val="' + g + '">' +
             chilliSvg(SPICE_HEAT[g]) + '<i>' + SPICE_LABEL[g] + '</i></button>';
    }).join('');
    markFindRow(els.findDur, 'duration');
    markFindRow(els.findZone, 'zone');
    markFindRow(els.findSpice, 'spice');
  }
  function markFindRow(host, key){
    [].forEach.call(host.querySelectorAll('.find-opt'), function(b){
      b.classList.toggle('on', findVal(key, b.getAttribute('data-val')) === findSel[key]);
    });
  }
  function updateFindClear(){
    if(!els.findClear) return;
    var any = findSel.duration !== null || findSel.zone !== null || findSel.spice !== null;
    els.findClear.hidden = !any;
  }
  function updateFindCount(){
    if(!els.findApply) return;
    var n = countMatching(findProbe());
    els.findApply.disabled = n === 0;
    els.findApply.textContent = n === 0 ? 'No workouts match' : ('Show ' + n + ' workout' + (n === 1 ? '' : 's'));
    updateFindClear();
  }
  function openFindModal(){
    if(!els.findModal) return;
    findSel.duration = filters.duration;
    findSel.zone = filters.zone === 'test' ? null : filters.zone;   // tests aren't an "effort"
    findSel.spice = filters.spice;
    buildFindRows();
    updateFindCount();
    els.findModal.hidden = false;
    void els.findModal.offsetHeight;   // reflow so the open transition runs
    els.findModal.classList.add('open');
  }
  function closeFindModal(){
    if(!els.findModal) return;
    els.findModal.classList.remove('open');
    var m = els.findModal;
    setTimeout(function(){ if(!m.classList.contains('open')) m.hidden = true; }, 220);
  }
  // Dismissing Quick Pick (X, scrim, Esc, or "Close & browse all") reveals the
  // full list — it's the landing, so there's always a way through to browsing.
  function closeFindAndBrowse(){
    browseAll = true;
    closeFindModal();
    renderWorkoutCards();
  }
  function applyFind(){
    // A fresh query: the three picks are the whole of it, so shape/search/star
    // stand down (the sidebar sliders are still there to fine-tune afterwards).
    filters.duration = findSel.duration;
    filters.zone = findSel.zone;
    filters.spice = findSel.spice;
    filters.shape = null; filters.search = ''; filters.starredOnly = false;
    if(els.searchBox) els.searchBox.value = '';
    browseAll = true;                        // engaged — the zero-state stands down
    if(mqMobile.matches) setMobileTab('workouts');
    renderFilters(); renderWorkoutCards();   // reveals the (filtered) list
    if(typeof updateStarFilterUI === 'function') updateStarFilterUI();
    animateFindClose();
  }
  // On a phone the modal flies back into the Quick Pick button, so it's clear
  // where to reopen it; on desktop it just fades closed. Falls back cleanly.
  function animateFindClose(){
    var panel = els.findModal && els.findModal.querySelector('.find-panel');
    var reduce = window.matchMedia('(prefers-reduced-motion:reduce)').matches;
    var home = document.querySelector('#mChips [data-quick]');
    if(mqMobile.matches && home && panel && !reduce && panel.animate){
      var fr = home.getBoundingClientRect();
      if(fr.width){
        var pr = panel.getBoundingClientRect();
        var dx = (fr.left + fr.width / 2) - (pr.left + pr.width / 2);
        var dy = (fr.top + fr.height / 2) - (pr.top + pr.height / 2);
        els.findModal.classList.add('to-filters');
        var anim = panel.animate(
          [{transform:'none', opacity:1},
           {transform:'translate(' + Math.round(dx) + 'px,' + Math.round(dy) + 'px) scale(0.1)', opacity:0}],
          {duration:340, easing:'cubic-bezier(.4,0,.2,1)'});
        anim.onfinish = anim.oncancel = function(){
          els.findModal.classList.remove('open', 'to-filters');
          els.findModal.hidden = true;
          home.classList.add('fab-land'); setTimeout(function(){ home.classList.remove('fab-land'); }, 480);
        };
        return;
      }
    }
    closeFindModal();
  }
  if(els.findModal){
    [[els.findDur, 'duration'], [els.findZone, 'zone'], [els.findSpice, 'spice']].forEach(function(pair){
      pair[0].addEventListener('click', function(e){
        var b = e.target.closest('.find-opt'); if(!b) return;
        var val = findVal(pair[1], b.getAttribute('data-val'));
        findSel[pair[1]] = (findSel[pair[1]] === val) ? null : val;   // re-tap deselects to Any
        markFindRow(pair[0], pair[1]);
        updateFindCount();
      });
    });
    els.findApply.addEventListener('click', applyFind);
    if(els.findClear) els.findClear.addEventListener('click', function(){
      findSel.duration = findSel.zone = findSel.spice = null;
      markFindRow(els.findDur, 'duration');
      markFindRow(els.findZone, 'zone');
      markFindRow(els.findSpice, 'spice');
      updateFindCount();
    });
    [].forEach.call(els.findModal.querySelectorAll('[data-findclose]'), function(x){ x.addEventListener('click', closeFindAndBrowse); });
    var findBrowse = document.getElementById('findBrowseAll');
    if(findBrowse) findBrowse.addEventListener('click', closeFindAndBrowse);
    document.addEventListener('keydown', function(e){ if(!els.findModal.hidden && e.key === 'Escape') closeFindAndBrowse(); });
  }

  // ---- opening screen ----
  // The app opens on the list, under the Today strip. Quick Pick is a button,
  // never something to dismiss first.
  var browseAll = true;
  function isZeroQuery(){
    return filters.duration === null && filters.zone === null && filters.spice === null &&
           filters.shape === null && !filters.starredOnly && !(filters.search && filters.search.trim());
  }
  function updateListZero(){
    if(!els.listZero || !els.listPane) return;
    els.listPane.classList.remove('zero-on');
    els.listZero.hidden = true;
  }
  if(els.listZeroGo) els.listZeroGo.addEventListener('click', openFindModal);
  // The Quick Pick button in the filter row (the old result-count slot). Opens
  // the Find modal, which pre-fills from the current filters. Ignored until the
  // library has loaded so it can't open an empty picker during boot.
  if(els.resultCount) els.resultCount.addEventListener('click', function(){ if(filterOpts) openFindModal(); });
  // Drop a soft shadow under the sticky filter row once the list scrolls beneath
  // it, so the header reads as its own layer. .list-body is the scroller on both
  // desktop and mobile.
  (function(){
    var body = document.querySelector('.list-body');
    var top = document.getElementById('listTop');
    if(!body || !top) return;
    // With the Today strip up, the whole pane scrolls and the row sticks once
    // the strip has gone by.
    var pane = els.listPane, chips = document.getElementById('mChips');
    var sync = function(){
      var strip = document.getElementById('todayStrip'), above = strip.offsetHeight + (chips.offsetHeight ? chips.previousElementSibling.offsetHeight : 0);
      top.classList.toggle('is-stuck', pane.classList.contains('has-strip') ? pane.scrollTop > above + 2 : body.scrollTop > 2);
    };
    body.addEventListener('scroll', sync, {passive:true});
    pane.addEventListener('scroll', sync, {passive:true});
    sync();
  })();
  if(els.listZeroBrowse) els.listZeroBrowse.addEventListener('click', function(){
    // Engaging "browse all" re-renders so the detail pane opens the first
    // workout (the fresh zero-state deliberately left it blank).
    browseAll = true; renderWorkoutCards();
  });

  // Asking for the tests is an explicit "show me the tests": there are only
  // two of them and they have fixed durations and structures, so leaving a
  // stale time/shape/spice filter in place would strand the rider on an empty
  // list. Those three stand down while the test zone is picked.
  function passesFilters(w, f){
    var testsOnly = f.zone === 'test';
    if(f.starredOnly && !isFav(w.key)) return false;
    if(f.zone !== null && w.zone !== f.zone) return false;
    if(!testsOnly){
      if(f.duration !== null && w.durationMin !== f.duration) return false;
      if(f.shape !== null && w.shape !== f.shape) return false;
      if(f.spice !== null && (!SPICE_GROUPS[f.spice] || SPICE_GROUPS[f.spice].indexOf(w.spice) < 0)) return false;
    }
    var q = (f.search || '').trim().toLowerCase();
    if(q && (w.name + ' ' + w.short).toLowerCase().indexOf(q) < 0) return false;
    return true;
  }

  function filteredWorkouts(){
    var out = WORKOUTS.filter(function(w){ return passesFilters(w, filters); });
    var s = filters.sort;
    out.sort(function(a, b){
      // Fitness tests are an all-out special case, not a workout for "today" —
      // they always sink to the bottom, whatever the sort (unless the rider has
      // asked for the test zone, where everything is a test so this is a no-op).
      var ta = a.zone === 'test' ? 1 : 0, tb = b.zone === 'test' ? 1 : 0;
      if(ta !== tb) return ta - tb;
      // Recommended rides carry their gold badge but sort in naturally with
      // everything else, so the badge stands out against plain neighbours
      // rather than forming a wall at the top of the list.
      if(s === 'starred'){
        var fa = isFav(a.key) ? 0 : 1, fb = isFav(b.key) ? 0 : 1;
        if(fa !== fb) return fa - fb;
        return b.tss - a.tss;
      }
      if(s === 'tss') return b.tss - a.tss;
      if(s === 'tss-asc') return a.tss - b.tss;
      if(s === 'dur') return b.durationMin - a.durationMin || b.tss - a.tss;
      if(s === 'dur-asc') return a.durationMin - b.durationMin || a.tss - b.tss;
      return a.name.localeCompare(b.name);
    });
    return out;
  }


  function totalMinutes(wo){
    return expandBlocks(wo.blocks).reduce(function(s, iv){ return s + iv.min; }, 0);
  }

  function segWatts(iv){
    if(iv.pct === null) return null;
    return watts(iv.pct);
  }

  // ---- blocks: one look for the list, the workout page and the ride ----
  // Colour is the zone, height is the effort on one fixed scale, so blocks can
  // be compared between workouts. Anything past the top just fills the frame.
  var BLOCK_LO = 45, BLOCK_HI = 125, BLOCK_FLOOR = 0.17;
  function blockFrac(pct){
    if(pct === null || pct === undefined) return 1;   // all-out
    return BLOCK_FLOOR + Math.max(0, Math.min(1, (pct - BLOCK_LO) / (BLOCK_HI - BLOCK_LO))) * (1 - BLOCK_FLOOR);
  }
  // segs: [{len, a, b, zone, text}]. The rounded corners are a same-colour
  // stroke with round joins, which also rounds the sloped ones.
  function blockSvg(segs, W, H, gap, radius, textPx){
    var total = segs.reduce(function(t, s){ return t + s.len; }, 0), at = 0, out = '', labels = '';
    if(!total) return '';
    segs.forEach(function(s){
      var x0 = at / total * W + gap / 2; at += s.len;
      var x1 = at / total * W - gap / 2;
      if(x1 < x0 + 0.8){ var m = (x0 + x1) / 2; x0 = m - 0.4; x1 = m + 0.4; }
      var q = Math.min(radius, (x1 - x0) / 2), yA = H - blockFrac(s.a) * H, yB = H - blockFrac(s.b) * H;
      function f(v){ return +v.toFixed(2); }
      var col = 'var(--c-' + s.zone + ')';
      out += '<path d="M' + f(x0 + q) + ' ' + f(H - q) + 'L' + f(x0 + q) + ' ' + f(yA + q) + 'L' + f(x1 - q) + ' ' + f(yB + q) + 'L' + f(x1 - q) + ' ' + f(H - q) + 'Z"' +
        ' style="fill:' + col + ';stroke:' + col + '" stroke-width="' + f(q * 2) + '" stroke-linejoin="round"/>';
      if(s.text && x1 - x0 > s.text.length * textPx * 0.44 + 8){
        labels += '<text x="' + f((x0 + x1) / 2) + '" y="' + f(H - Math.max(6, textPx * 0.55)) + '" text-anchor="middle" font-size="' + textPx + '" style="fill:var(--on-' + s.zone + ')"' +
          (s.i !== undefined ? ' data-i="' + s.i + '"' : '') + '>' + s.text + '</text>';
      }
    });
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true">' + out + labels + '</svg>';
  }

  function renderTimeline(wo, heightPx){
    var flat = expandBlocks(wo.blocks);
    var total = totalMinutes(wo);
    var box = heightPx ? Math.round((heightPx - 18) * 0.88) : 72;
    var bars = flat.map(function(iv){
      var w = segWatts(iv);
      var hA = Math.round(blockFrac(iv.pct) * box), style, inner = '';
      var ramp = isRamp(iv);
      if(ramp){
        var hB = Math.round(blockFrac(iv.pctEnd) * box), tall = Math.max(hA, hB), ih = Math.max(1, tall - 12);
        style = 'height:' + tall + 'px;';
        inner = '<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M0 100L0 ' + ((tall - hA) / ih * 100).toFixed(1) +
          'L100 ' + ((tall - hB) / ih * 100).toFixed(1) + 'L100 100Z" fill="var(--seg)" stroke="var(--seg)" stroke-width="12" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>';
      } else {
        style = 'height:' + hA + 'px;';
        if(iv.work || iv.type === wo.zone) inner = iv.prep ? '' : '<span class="tl-lab">' + fmtMin(iv.min) + '</span>';
      }
      var barClass = 'tl-seg' + (ramp ? ' ramp' : '') + (iv.type === 'test' ? ' zone-test' : '');
      // No `title`: the native tooltip takes about a second to appear and is
      // the reason hovering felt slow. The readout above the chart uses these
      // data attributes instead and updates on the same frame as the hover.
      var esc = function(v){ return String(v).replace(/"/g, ''); };
      return '<div class="' + barClass + '" data-ri="' + iv.ri + '"' +
        ' data-lab="' + esc(iv.label) + '"' +
        ' data-dur="' + esc(fmtMin(iv.min)) + '"' +
        ' data-w="' + esc(!hasFtp() ? '—'
                        : isRamp(iv) ? watts(iv.pct) + '→' + watts(iv.pctEnd) + ' W'
                        : (w === null ? 'max effort' : w + ' W')) + '"' +
        (iv.reps ? ' data-rep="' + iv.rep + ' of ' + iv.reps + '"' : '') +
        ' style="flex:' + iv.min + ' 1 0;' + style + '--seg:' + ZONES[iv.type].color + ';--ink:var(--on-' + iv.type + ');">' + inner + '</div>';
    }).join('');
    var html = '<div class="timeline-graph"' + (heightPx ? ' style="height:' + heightPx + 'px"' : '') + '>';
    html += '<div class="timeline" data-total="' + total + '">' + bars + '</div>';
    html += '<div class="tl-scrub"><span class="tl-scrub-t"></span></div>';
    html += '<div class="timeline-axis"><span>0 min</span><span>' + total + ' min</span></div>';
    html += '</div>';
    return html;
  }

  // "30 s" rather than "0.5 min" for the short openers and micro-intervals.
  function fmtMin(min){
    var sec = Math.round(min * 60);
    if(sec < 60) return sec + ' s';
    if(sec % 60 === 0) return (sec / 60) + ' min';
    return Math.floor(sec / 60) + ':' + (sec % 60 < 10 ? '0' : '') + (sec % 60) + ' min';
  }

  function intervalRow(zone, label, min, pct, pctEnd, cls, ri){
    var w = pct === null ? null : watts(pct);
    var ramping = pctEnd !== null && pctEnd !== undefined && pct !== null && pctEnd !== pct;
    // `pct === null` means an all-out effort; `w === null` with a pct means we
    // simply don't know the rider's FTP yet. They read differently.
    var pctCell = pct === null ? 'All-out' : (ramping ? pct + '\u2192' + pctEnd + '%' : pct + '%');
    var wattCell;
    if(pct === null){
      wattCell = hasFtp() ? ('\u2248 ' + watts(105) + '+ W target') : '\u2014';
    } else if(!hasFtp()){
      wattCell = '\u2014';
    } else {
      wattCell = ramping ? w + '\u2192' + watts(pctEnd) + ' W' : w + ' W';
    }
    return '<tr' + (cls ? ' class="' + cls + '"' : '') + (ri != null ? ' data-ri="' + ri + '"' : '') + '>' +
      '<td><span class="zone-swatch" style="background:' + ZONES[zone].color + '"></span>' + label + '</td>' +
      '<td>' + fmtMin(min) + '</td>' +
      '<td class="pct-cell">' + pctCell + '</td>' +
      '<td class="watt-cell">' + wattCell + '</td>' +
    '</tr>';
  }

  // The "main set" is the repeat group; in a workout with no repeats it's
  // the single blocks in the primary zone that aren't warm-up primers.
  function renderIntervalTable(wo){
    var rows = '', ri = 0;   // must advance exactly as expandBlocks does
    // Warm-up primers are repeats too, but flagged prep \u2014 they don't count.
    var hasRepeat = wo.blocks.some(function(b){ return b.kind === 'repeat' && !b.prep; });
    wo.blocks.forEach(function(b){
      if(b.kind === 'single'){
        var isMain = !hasRepeat && !b.prep && b.zone === wo.zone && b.pct !== null;
        rows += intervalRow(b.zone, b.label, b.min, b.pct, b.pctEnd, isMain ? 'set-row set-first set-last' : '', ri);
        ri += 1;
        return;
      }
      var main = !b.prep;
      rows += intervalRow(b.work.zone, b.work.label, b.work.min, b.work.pct, b.work.pctEnd, main ? 'set-row set-first' : '', ri);
      if(b.rest){
        rows += intervalRow(b.rest.zone, b.rest.label, b.rest.min, b.rest.pct, b.rest.pctEnd, main ? 'set-row' : '', ri + 1);
      }
      rows += '<tr class="group-note-row' + (main ? ' set-row set-last' : '') + '"><td colspan="4"><span class="group-note">\u00d7 ' + b.reps + ' sets</span></td></tr>';
      ri += b.rest ? 3 : 2;
    });
    var z = ZONES[wo.zone] || ZONES.endurance;
    return '<table class="interval-table" style="--seg:' + z.color + '"><thead><tr><th>Segment</th><th>Duration</th><th>% FTP</th><th>Target</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  // What the plan asks for at the current FTP: time-weighted mean target
  // (ramps averaged) and NP from the stored IF. Estimates of the plan, not
  // predictions of the ride.
  function planPower(wo){
    var flat = expandBlocks(wo.blocks);
    var sum = 0, mins = 0;
    flat.forEach(function(s){
      if(s.pct === null) return;
      var p = (s.pctEnd !== undefined && s.pctEnd !== null) ? (s.pct + s.pctEnd) / 2 : s.pct;
      sum += p * s.min; mins += s.min;
    });
    if(!hasFtp()) return {avg: null, np: null};
    return {avg: mins ? watts(sum / mins) : null, np: Math.round(wo.if * ftp)};
  }

  function planStat(label, value, unit){
    return '<div class="cell"><span class="k">' + label + '</span><span class="v">' + value + (unit ? '<i>' + unit + '</i>' : '') + '</span></div>';
  }

  // Thumbnail: the workout's blocks, drawn at the size it is shown so the
  // corners stay round.
  function thumbSvg(wo, w, h){
    w = w || 84; h = h || 40;
    return blockSvg(expandBlocks(wo.blocks).map(function(s){
      return {len:s.min, a:s.pct, b:isRamp(s) ? s.pctEnd : s.pct, zone:s.type};
    }), w, h, w > 150 ? 2 : 1.4, w > 150 ? 3.5 : 2.5, 0);
  }

  // The gold "Recommended" pill. Empty string for anything not on the list,
  // so callers can concatenate it blind.
  var REC_STAR = '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 0C5.4 3 7 4.6 10 5C7 5.4 5.4 7 5 10C4.6 7 3 5.4 0 5C3 4.6 4.6 3 5 0Z"/></svg>';
  function recPill(wo){
    if(!showRec || !wo.recommended) return '';
    return '<span class="rec" title="Recommended">Recommended' +
      '<i class="tw a">' + REC_STAR + '</i><i class="tw b">' + REC_STAR + '</i><i class="tw c">' + REC_STAR + '</i></span>';
  }

  function renderWorkoutCard(wo, idx){
    var z = ZONES[wo.zone] || ZONES.endurance;

    // Desktop: the typographic index row. Mobile keeps the card below.
    if(!mqMobile.matches) return renderIndexRow(wo, idx || 0, z);

    var card = document.createElement('div');
    // `doneByKey` is filled from the ride log once it has been read.
    card.className = 'workout-card' + (selectedKey === wo.key ? ' selected' : '') +
      ((typeof doneByKey !== 'undefined' && doneByKey && doneByKey[wo.key]) ? ' done' : '');
    card.id = 'workout-' + wo.key;
    card.setAttribute('data-card', wo.key);

    card.setAttribute('role', 'button');
    card.tabIndex = 0;
    card.innerHTML =
      '<div class="wc-body">' +
        '<h3 class="wc-name">' + wo.name + (isFav(wo.key) ? '<span class="wc-fav" aria-label="Favourite">' + starSvg() + '</span>' : '') + recPill(wo) + '</h3>' +
        '<span class="wc-struct">' + shortLabel(wo).replace(' — ', ', ').replace(/(\d+)w\b/g, '$1 W') + '</span>' +
      '</div>' +
      '<div class="wc-side">' +
        '<div class="card-thumb">' + thumbSvg(wo, 116, 40) + '</div>' +
        '<span class="card-dur">' + (wo.test ? 'Test \u00b7 ' : '') + wo.durationMin + ' min</span>' +
      '</div>';

    card.addEventListener('click', function(){ selectWorkout(wo.key); openDetailMobile(); });
    card.addEventListener('keydown', function(e){ if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); e.stopPropagation(); this.click(); } });
    return card;
  }

  // Desktop index row: number · name · structure · monotone shape · zone/meta.
  // A row click toggles the inline expand (openDesktopExpand); the shape thumb
  // is drawn by thumbSvg and recoloured to ink by CSS.
  function renderIndexRow(wo, idx, z){
    var row = document.createElement('div');
    row.className = 'wk-row' + (selectedKey === wo.key ? ' sel' : '');
    row.id = 'workout-' + wo.key;
    row.setAttribute('data-card', wo.key);
    row.innerHTML =
      '<span class="wk-txt"><span class="wk-name">' + wo.name + (isFav(wo.key) ? '<span class="wc-fav" aria-label="Favourite">' + starSvg() + '</span>' : '') + recPill(wo) + '</span>' +
        '<span class="wk-struct">' + shortLabel(wo).replace(' — ', ', ').replace(/(\d+)w\b/g, '$1 W') + '</span></span>' +
      '<span class="wk-thumb">' + thumbSvg(wo, 210, 46) + '</span>' +
      '<span class="wk-meta"><span class="wk-zone"><i style="background:' + z.color + '"></i>' +
        (wo.test ? 'Test' : z.label) + '</span>' +
        '<span class="wk-big">' + wo.durationMin + ' min</span>' + (wo.test ? '' : ' · TSS ' + wo.tss) +
      '</span>';
    row.addEventListener('click', function(e){
      if(e.target.closest('a,button')) return;   // let the expand's own controls act
      if(selectedKey === wo.key && row.classList.contains('sel')){ selectedKey = null; openDesktopExpand(null); }
      else selectWorkout(wo.key);
    });
    return row;
  }

  // The inline expand's content — the same pieces as the detail pane, minus the
  // name (the row already shows it). Reuses the real builders so it can't drift.
  // Factual one-liners describing what each focus zone trains — used as the
  // opened card's lead line when a workout carries no prose of its own.
  var ZONE_BLURB = {
    recovery:  'Easy recovery spin. Keep it genuinely light and let the legs clear.',
    endurance: 'Aerobic base. Steady, conversational riding that builds the engine.',
    tempo:     'Sustained tempo. Aerobic strength held at a hard-but-steady pace.',
    sweetspot: 'The most fitness per minute. It sits just under threshold.',
    threshold: 'Threshold work. Hold the effort and lift the ceiling you can sustain.',
    vo2:       'VO2 max. Short, sharp efforts at the ceiling of your aerobic power.',
    anaerobic: 'All-out neuromuscular bursts with full recoveries.',
    test:      'A fitness test to measure your FTP. Pace it evenly and push.'
  };
  // The opened workout on desktop: the phone's workout page laid out wide, in a
  // frame of its zone's colour, with the sets beside the graph.
  function desktopExpandInner(wo){
    return '<div class="wp-band" title="Close">' + pageHead(wo) +
        '<div class="wx-do">' +
          '<button class="star-btn' + (isFav(wo.key) ? ' on' : '') + '" data-star="' + wo.key + '" aria-label="Favourite">' + starSvg() + '</button>' +
          '<button class="wx-x" type="button" aria-label="Close workout"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>' +
          '<button class="wp-start" type="button" data-grow="' + wo.key + '">Start</button>' +
        '</div></div>' +
      '<div class="wx-body"><div><div class="wp-graph detail-graph">' + renderTimeline(wo, 200) + '</div>' + pageFacts(wo) + pageSay(wo) + '</div>' +
        rideOrder(wo) + '</div>';
  }

  // Place (or clear) the inline expand under the selected row. Desktop only.
  function openDesktopExpand(key, opts){
    var host = els.workoutCards;
    var old = host.querySelector('.wk-exp'); if(old) old.parentNode.removeChild(old);
    host.style.paddingBottom = '';
    Array.prototype.forEach.call(host.querySelectorAll('.wk-row'), function(r){
      r.classList.toggle('sel', r.getAttribute('data-card') === key);
    });
    if(!key) return;
    var wo = byKey(key); if(!wo) return;
    var row = document.getElementById('workout-' + key); if(!row) return;
    var exp = document.createElement('div');
    exp.className = 'wk-exp';
    exp.setAttribute('style', '--z:var(--c-' + wo.zone + ');--zi:var(--on-' + wo.zone + ')');
    exp.innerHTML = desktopExpandInner(wo);
    row.insertAdjacentElement('afterend', exp);
    wireWorkoutButtons(exp);
    exp.querySelector('.wp-band').addEventListener('click', function(e){
      if(e.target.closest('.wx-do') && !e.target.closest('.wx-x')) return;
      selectedKey = null; openDesktopExpand(null);
    });
    exp.querySelector('[data-grow]').addEventListener('click', function(e){
      e.stopPropagation(); growStart(wo.key, exp.querySelector('.wp-band'));
    });
    // Always the same place: just under the filter row, whichever row was
    // clicked (his pick). It jumps rather than scrolls, so the card simply
    // opens there. Near the end of the list, room is added below to allow it.
    var pane = els.listPane, bar = document.getElementById('listTop'), strip = pane.classList.contains('has-strip');
    var sc = strip ? pane : document.querySelector('.list-body');
    exp.style.animation = 'none';   // measure it at rest, not mid-entrance
    var by = exp.getBoundingClientRect().top - 24 - sc.getBoundingClientRect().top - (strip && bar ? bar.offsetHeight : 0);
    var room = sc.scrollHeight - sc.clientHeight - sc.scrollTop;
    if(by > room) host.style.paddingBottom = Math.ceil(parseFloat(getComputedStyle(host).paddingBottom) + by - room) + 'px';
    sc.scrollBy({top:by, behavior:'instant'});
    exp.style.animation = '';
  }

  function byKey(k){
    return WORKOUTS.filter(function(w){ return w.key === k; })[0];
  }

  // ---- detail pane ----
  function selectWorkout(key, opts){
    selectedKey = key;
    // Desktop: open the inline expand in the index (no separate detail pane).
    if(!mqMobile.matches){ openDesktopExpand(key, opts); updateViewNav(); return; }
    Array.prototype.forEach.call(els.workoutCards.querySelectorAll('.workout-card'), function(c){
      c.classList.toggle('selected', c.getAttribute('data-card') === key);
    });
    renderDetail();
    if(opts && opts.scrollIntoView){
      var el = document.getElementById('workout-' + key);
      if(el) el.scrollIntoView({block:'nearest'});
    }
  }

  // ---- phone: four tabs and a workout page ----
  // Ride, Calendar, Fitness and You are real screens above one tab bar.
  // Calendar and Fitness are the desktop views docked in place, so there is
  // nothing to close. Tapping a workout slides its own page over everything.
  var mqMobile = window.matchMedia('(max-width:900px)');
  var MOBILE_TABS = {workouts:1, calendar:1, fitness:1, you:1};
  function isShown(m){ return !!m && m.style.display !== 'none'; }
  function setMobileTab(name){
    if(!MOBILE_TABS[name]) name = 'workouts';
    els.appShell.setAttribute('data-tab', name);
    if(els.mTabs) Array.prototype.forEach.call(els.mTabs.querySelectorAll('.mtab'), function(b){
      var on = b.getAttribute('data-tab') === name;
      b.classList.toggle('on', on);
      if(on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    if(!mqMobile.matches || LOG_MODE) return;
    if(name !== 'calendar' && isShown(els.logModal)) closeLog();
    if(name !== 'fitness' && isShown(els.trendsModal)) closeTrends();
    if(name === 'calendar' && !isShown(els.logModal)) openLog();
    if(name === 'fitness' && !isShown(els.trendsModal)) openTrends();
  }
  if(els.mTabs) els.mTabs.addEventListener('click', function(e){
    var b = e.target.closest('.mtab'); if(!b) return;
    var t = b.getAttribute('data-tab');
    closeSheet(document.querySelector('.sheet.open'));
    if(t === els.appShell.getAttribute('data-tab')){   // the tab you're on: back to the top
      var sc = t === 'workouts' ? els.listPane : t === 'you' ? document.getElementById('youPane') : t === 'fitness' ? els.trendsBody : null;
      if(sc) sc.scrollTo({top:0, behavior:'smooth'});
      if(t === 'calendar') openLog();                  // and back to this month
      return;
    }
    setMobileTab(t);
  });

  // ---- the workout page ----
  // Opening it adds a history step, so the phone's own back gesture or button
  // returns to the list instead of leaving the app.
  function detailIsOpen(){ return !!els.detailPane && els.detailPane.classList.contains('open'); }
  function openDetailMobile(){
    if(!mqMobile.matches || !selectedKey) return;
    var was = detailIsOpen();
    els.detailPane.classList.remove('snap');
    els.detailPane.classList.add('open');
    renderDetail();
    if(!was) try{ history.pushState({wp:1}, ''); }catch(e){}
  }
  function hideDetail(instantly){
    els.detailPane.classList.toggle('snap', !!instantly);
    els.detailPane.classList.remove('open', 'drag');
    els.detailPane.style.transform = '';
  }
  function closeDetailMobile(){
    if(!detailIsOpen()) return;
    hideDetail(false);
    if(history.state && history.state.wp) history.back();
  }
  window.addEventListener('popstate', function(){ if(detailIsOpen()) hideDetail(true); });
  if(els.detailBack) els.detailBack.addEventListener('click', closeDetailMobile);

  function neighbour(d){ var i = visibleKeys.indexOf(selectedKey); return i < 0 ? null : (visibleKeys[i + d] || null); }
  function updateViewNav(){
    if(!els.viewPrev) return;
    els.viewPrev.disabled = !neighbour(-1);
    els.viewNext.disabled = !neighbour(1);
  }

  // "6 × 6 min" big, "at 233 W" beside it. Structures that don't split that way
  // are shown whole in the smaller line.
  function headline(wo){
    var s = shortLabel(wo).replace(/(\d+)w\b/g, '$1 W'), m;
    if(wo.test || /[(\u2192]/.test(s)) return ['', s];
    if((m = s.match(/^(.+?) \u2014 (.+)$/))) return [m[1], m[2]];
    if((m = s.match(/^([^@]+)@ ?([^@\/]+)(\/.*)?$/))) return [m[1].trim(), 'at ' + m[2].trim()];
    return [s, ''];
  }
  // Say a repeated group once. Two blocks taking turns read as "3 x 12 min, then
  // 3 min at 200 W"; a set that comes back after a rest reads as "3 sets of 5 x 30 s".
  function sameSet(a, b){
    return !!a && !!b && !a.easy && !b.easy && !a.steps && !b.steps &&
      ['n', 'min', 'from', 'to', 'zone', 'rest', 'restPct'].every(function(k){ return a[k] === b[k]; });
  }
  function foldSets(list){
    var out = [], i = 0, k;
    while(i < list.length){
      var a = list[i], b = list[i + 1];
      if(sameSet(a, a) && sameSet(b, b) && !sameSet(a, b) && a.n === 1 && b.n === 1 && !a.rest && !b.rest && b.from === b.to && b.from >= 70){
        k = 1;
        while(sameSet(a, list[i + 2 * k]) && sameSet(b, list[i + 2 * k + 1])) k++;
        if(k > 1){ out.push({n:k, min:a.min, from:a.from, to:a.to, zone:a.zone, rest:b.min, restPct:b.from}); i += 2 * k; continue; }
      }
      out.push(a); i++;
    }
    list = out; out = []; i = 0;
    while(i < list.length){
      var s = list[i], gap = list[i + 1]; k = 1;
      if(gap && gap.easy) while(sameSet(s, list[i + 2 * k]) && list[i + 2 * k - 1].easy && list[i + 2 * k - 1].min === gap.min) k++;
      if(k > 1){
        var f = {}; for(var p in s) f[p] = s[p];
        if(s.n === 1 && !s.rest){ f.n = k; f.rest = gap.min; f.restPct = 0; }
        else { f.sets = k; f.gap = gap.min; }
        out.push(f); i += 2 * k - 1; continue;
      }
      out.push(s); i++;
    }
    return out;
  }
  // The workout in the order you ride it: warm up, each set, cool down.
  function rideOrder(wo){
    var out = [];
    wo.blocks.forEach(function(b){
      var rep = b.kind === 'repeat', x = rep ? b.work : b, last = out[out.length - 1];
      var mins = rep ? b.reps * b.work.min + (b.rest ? (b.reps - (b.trailingRest ? 0 : 1)) * b.rest.min : 0) : b.min;
      var easy = b.prep || x.prep || (!rep && b.pct !== null && b.pct < 70 && b.zone !== wo.zone);
      if(easy){ if(last && last.easy) last.min += mins; else out.push({easy:true, min:mins}); return; }
      if(/^Step \d/.test(x.label || '')){   // the ramp test's ladder reads as one line
        if(last && last.steps && last.each === x.min){ last.steps++; last.to = x.pct; return; }
        out.push({steps:1, each:x.min, from:x.pct, to:x.pct, zone:x.zone}); return;
      }
      out.push({n:rep ? b.reps : 1, min:x.min, from:x.pct, to:isRamp(x) ? x.pctEnd : x.pct, zone:x.zone, rest:rep && b.rest ? b.rest.min : 0, restPct:rep && b.rest ? b.rest.pct : 0});
    });
    function power(s){
      if(s.from === null || s.from === undefined) return 'All out';
      var a = hasFtp() ? watts(s.from) : s.from, b = hasFtp() ? watts(s.to) : s.to, u = hasFtp() ? ' W' : '%';
      return a === b ? a + u : a + ' to ' + b + u;
    }
    out = foldSets(out);
    return '<ul class="wp-list">' + out.map(function(s, i){
      if(s.easy) return '<li style="--z:var(--c-recovery)"><i></i><span>' + (i === 0 ? 'Warm up' : i === out.length - 1 ? 'Cool down' : 'Easy') + '</span><span>' + fmtMin(s.min) + '</span></li>';
      var what = s.steps ? s.steps + ' \u00d7 ' + fmtMin(s.each) : (s.sets ? s.sets + ' sets of ' : '') + (s.n > 1 ? s.n + ' \u00d7 ' : '') + fmtMin(s.min);
      return '<li class="set" style="--z:' + ZONES[s.zone].color + '"><i></i><span><b>' + what + '</b>' +
        (s.rest ? '<em>' + (s.restPct >= 70 ? 'then ' + fmtMin(s.rest) + ' at ' + power({from:s.restPct, to:s.restPct}) : fmtMin(s.rest) + ' easy between' + (s.sets ? ' reps' : '')) + '</em>' : s.steps ? '<em>Go until you can\u2019t hold it</em>' : '') +
        (s.sets ? '<em>' + fmtMin(s.gap) + ' easy between sets</em>' : '') + '</span><b>' + power(s) + '</b></li>';
    }).join('') + '</ul>';
  }
  // The pieces of a workout page, shared by the phone page and the desktop band.
  function pageHead(wo){
    var h = headline(wo);
    return '<div><h1>' + wo.name + '</h1><p>' + (h[0] ? '<b>' + h[0] + '</b>' : '') + (h[1] ? '<span>' + h[1] + '</span>' : '') + '</p></div>';
  }
  function pageFacts(wo){
    var pp = planPower(wo);
    function fact(label, v, unit){ return '<div><span>' + label + '</span><b>' + v + (unit ? '<small>' + unit + '</small>' : '') + '</b></div>'; }
    return '<div class="wp-facts">' + fact('Duration', wo.durationMin, 'min') +
      (wo.test ? '' : fact('Training stress', wo.tss) + fact('Average power', pp.avg !== null ? pp.avg : '\u2014', pp.avg !== null ? 'W' : '')) + '</div>';
  }
  function pageSay(wo){
    var say = wo.test ? (wo.test === 'ramp' ? 'Your FTP is 75% of your best minute.' : 'Your FTP is 95% of your 20-minute average.')
      : wo.purpose || (showRec && typeof wo.recommended === 'string' ? wo.recommended : '') || ZONE_BLURB[wo.zone] || '';
    return (say ? '<p class="wp-say">' + say + '</p>' : '') + (wo.test ? '' : '<p class="wp-spice"><span>Spice</span>' + chillies(wo.spice) + '</p>');
  }
  function workoutPage(key, cls){
    var wo = key ? byKey(key) : null;
    if(!wo) return '';
    return '<div class="wp ' + cls + '" style="--z:var(--c-' + wo.zone + ');--zi:var(--on-' + wo.zone + ')"' + (cls === 'cu' ? '' : ' aria-hidden="true" inert') + '>' +
      '<div class="wp-band">' + pageHead(wo) +
        '<button class="star-btn' + (isFav(key) ? ' on' : '') + '" data-star="' + key + '" aria-label="Favourite">' + starSvg() + '</button></div>' +
      '<div class="wp-graph">' + renderTimeline(wo, 170) + '</div>' + pageFacts(wo) + rideOrder(wo) + pageSay(wo) +
    '</div>';
  }
  function renderDetail(){
    segFocusRi = false;
    updateViewNav();
    if(!detailIsOpen()) return;   // built when it's opened, not on every filter change
    var wo = selectedKey ? byKey(selectedKey) : null;
    if(!wo){ hideDetail(true); return; }
    els.detailPane.setAttribute('style', '--z:var(--c-' + wo.zone + ');--zi:var(--on-' + wo.zone + ')');
    els.detailBody.innerHTML = workoutPage(neighbour(-1), 'pv') + workoutPage(selectedKey, 'cu') + workoutPage(neighbour(1), 'nx');
    placePages(0, false);
    wireWorkoutButtons(els.detailBody);
  }
  function placePages(dx, animate){
    [['pv', -100], ['cu', 0], ['nx', 100]].forEach(function(p){
      var n = els.detailBody.querySelector('.wp.' + p[0]); if(!n) return;
      n.style.transition = animate ? 'transform .26s cubic-bezier(.3,.8,.3,1)' : 'none';
      n.style.transform = 'translateX(calc(' + p[1] + '% + ' + dx + 'px))';
    });
  }
  var pageTurning = false;
  function viewNavGo(d){
    var to = neighbour(d);
    if(pageTurning) return;
    if(!to){ placePages(0, true); return; }
    pageTurning = true;
    placePages(-d * els.detailBody.clientWidth, true);
    setTimeout(function(){
      pageTurning = false;
      selectWorkout(to, {scrollIntoView:true});   // the list behind keeps up, so Back lands in the right place
    }, 265);
  }
  if(els.viewPrev) els.viewPrev.addEventListener('click', function(){ viewNavGo(-1); });
  if(els.viewNext) els.viewNext.addEventListener('click', function(){ viewNavGo(1); });

  // Sideways turns the page; from the left edge it goes back. Up and down stays
  // with the browser (touch-action: pan-y), so scrolling is never hijacked.
  (function(){
    var track = els.detailBody, d = null;
    if(!track) return;
    track.addEventListener('pointerdown', function(e){
      if(pageTurning || !e.isPrimary || (e.pointerType === 'mouse' && e.button) || e.target.closest('button')) return;
      d = {x:e.clientX, y:e.clientY, dx:0, edge:e.clientX < 26, on:false};
    });
    track.addEventListener('pointermove', function(e){
      if(!d || !e.isPrimary) return;
      var dx = e.clientX - d.x, dy = e.clientY - d.y;
      if(!d.on){
        if(Math.abs(dy) > 9 && Math.abs(dy) > Math.abs(dx)){ d = null; return; }
        if(Math.abs(dx) < 9) return;
        d.on = true;
        try{ track.setPointerCapture(e.pointerId); }catch(x){}
      }
      d.dx = dx;
      if(d.edge){ els.detailPane.classList.add('drag'); els.detailPane.style.transform = 'translateX(' + Math.max(0, dx) + 'px)'; }
      else placePages((dx > 0 && !neighbour(-1)) || (dx < 0 && !neighbour(1)) ? dx * 0.25 : dx, false);
    });
    // Once it's our swipe, say so: otherwise Chrome also reads it as a scroll
    // fling and swallows the next tap.
    track.addEventListener('touchmove', function(e){ if(d && d.on && e.cancelable) e.preventDefault(); }, {passive:false});
    function end(){
      if(!d) return;
      var g = d; d = null;
      if(!g.on) return;
      if(g.edge){
        els.detailPane.classList.remove('drag');
        void els.detailPane.offsetWidth;
        els.detailPane.style.transform = '';
        if(g.dx > 90) closeDetailMobile();
      } else if(Math.abs(g.dx) > 70) viewNavGo(g.dx < 0 ? 1 : -1);
      else placePages(0, true);
    }
    track.addEventListener('pointerup', end);
    // The browser took the gesture over: put things back, don't turn the page.
    track.addEventListener('pointercancel', function(){ if(d) d.dx = 0; end(); });
  })();

  // Start: the colour band grows until it is the start screen.
  function growStart(key, band){
    var r = band ? band.getBoundingClientRect() : {top:0, bottom:0, left:0, right:window.innerWidth};
    startWorkout(key);
    if(els.livePlayer.animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches){
      els.livePlayer.animate([{clipPath:'inset(' + Math.max(0, r.top) + 'px ' + Math.max(0, window.innerWidth - r.right) + 'px ' + Math.max(0, window.innerHeight - Math.max(0, r.bottom)) + 'px ' + Math.max(0, r.left) + 'px)'}, {clipPath:'inset(0 0 0 0)'}],
        {duration:420, easing:'cubic-bezier(.4,0,.1,1)'});
    }
  }
  if(els.viewStart) els.viewStart.addEventListener('click', function(){
    if(selectedKey) growStart(selectedKey, els.detailBody.querySelector('.wp.cu .wp-band'));
  });

  // ---- fitness tests, one tap from anywhere ----
  function showTests(){
    if(LOG_MODE){ location.href = APP_URL + '#browse=test,,'; return; }
    var on = filters.zone === 'test';
    filters.duration = filters.spice = filters.shape = null;
    filters.search = ''; filters.starredOnly = false; filters.zone = 'test';
    if(els.searchBox) els.searchBox.value = '';
    closeFindModal();
    if(mqMobile.matches){ hideDetail(true); setMobileTab('workouts'); }
    else {
      if(els.sideMenu) els.sideMenu.hidden = true;
      if(logDeskView) logDeskView('workouts');
    }
    renderFilters(); renderWorkoutCards();
    if(typeof updateStarFilterUI === 'function') updateStarFilterUI();
    if(!on) scrollToList();
  }
  // Bring the first result up under the sticky row when a filter changes from
  // further down (or from another tab).
  function scrollToList(){
    var strip = document.getElementById('todayStrip'), pane = els.listPane;
    if(!strip || !pane.classList.contains('has-strip')) return;
    var bar = document.getElementById(mqMobile.matches ? 'mChips' : 'listTop');
    var y = pane.scrollTop + bar.getBoundingClientRect().top - pane.getBoundingClientRect().top;
    if(bar.classList.contains('m-chips')) y = strip.offsetHeight + pane.querySelector('.pane-head').offsetHeight;
    pane.scrollTop = Math.round(y);
  }
  document.addEventListener('click', function(e){
    var b = e.target.closest && e.target.closest('[data-show-tests]'); if(!b) return;
    if(b.classList.contains('on')){ filters.zone = null; renderFilters(); renderWorkoutCards(); return; }   // the desktop button toggles
    showTests();
  });

  // Zones as a row of chips that sticks while the list scrolls (phone).
  function renderChips(){
    [].forEach.call(document.querySelectorAll('.tests-btn'), function(b){ b.classList.toggle('on', filters.zone === 'test'); });
    var host = document.getElementById('mChips');
    if(!host || !filterOpts) return;
    var zs = function(){ return filterOpts.zones.filter(function(z){ return z !== 'test'; }); };
    if(!host.firstChild){
      var x = '<span class="pill-x" aria-hidden="true"></span>';
      host.innerHTML = '<button type="button" class="mc-go" data-quick>Quick Pick</button>' +
        '<button type="button" data-time aria-haspopup="dialog"><i class="dial"></i><span>Duration</span>' + x + '</button>' +
        // Quick Pick can set these two; they only show while they're on, and a tap clears them.
        ['spice', 'shape'].map(function(k){ return '<button type="button" class="on" data-f="' + k + '" hidden><span></span>' + x + '</button>'; }).join('') +
        '<button type="button" data-zone aria-haspopup="dialog"><span class="zdots">' + zs().map(function(z){ return '<i style="background:' + ZONES[z].color + '"></i>'; }).join('') + '</span><span></span>' + x + '</button>';
      host.addEventListener('click', function(e){
        if(e.target.closest('[data-quick]')){ openFindModal(); return; }
        if(e.target.closest('[data-time]')){
          if(filters.duration !== null && e.target.closest('.pill-x')) pickTime(null); else openTimeSheet();
          return;
        }
        var f = e.target.closest('[data-f]');
        if(f){ filters[f.getAttribute('data-f')] = null; renderFilters(); renderWorkoutCards(); return; }
        if(!e.target.closest('[data-zone]')) return;
        if(filters.zone && e.target.closest('.pill-x')) pickZone(null); else openZoneSheet();
      });
    }
    // The tests have fixed lengths, so Time stands down while they're showing.
    var tb = host.querySelector('[data-time]'), timed = filters.duration !== null && filters.zone !== 'test';
    tb.children[1].textContent = timed ? filters.duration + ' min' : 'Duration';
    // The dial fills to match: 45 min is three quarters, an hour or more is full.
    tb.firstChild.style.setProperty('--turn', timed ? Math.min(1, filters.duration / 60) : 0.25);
    tb.classList.toggle('on', timed);
    [].forEach.call(host.querySelectorAll('[data-f]'), function(b){
      var k = b.getAttribute('data-f'), v = filters.zone !== 'test' && filters[k];
      b.hidden = !v;
      if(v){
        b.firstChild.textContent = k === 'spice' ? SPICE_LABEL[v] : shapeLabel(v);
        b.setAttribute('aria-label', 'Clear ' + k + ' filter: ' + b.firstChild.textContent);
      }
    });
    var zb = host.querySelector('[data-zone]'), zn = filters.zone;
    zb.children[1].textContent = zn === 'test' ? 'Fitness tests' : zn ? ZONES[zn].label : 'Zone';
    zb.classList.toggle('on', !!zn);
    // All six colours until one is picked, then just that one.
    [].forEach.call(zb.firstChild.children, function(d, i){ d.hidden = !!zn && zs()[i] !== zn; });
  }

  // ---- what are you training (phone) ----
  function pickZone(z){
    var stuck = document.getElementById('listTop').classList.contains('is-stuck');
    filters.zone = z;
    renderFilters(); renderWorkoutCards();
    if(stuck) scrollToList();
  }
  function openZoneSheet(){
    if(!filterOpts) return;
    var btn = function(z, cls, text, style){
      var on = filters.zone === z;
      return '<button type="button" data-pick="' + (z || '') + '" class="' + cls + (on && z ? ' on" aria-pressed="true' : '') + '"' + (style ? ' style="' + style + '"' : '') +
        (z && !on && !anyMatch(probeFilters('zone', z)) ? ' disabled' : '') + '>' + text + '</button>';
    };
    document.getElementById('zoneGrid').innerHTML = filterOpts.zones.filter(function(z){ return z !== 'test'; }).map(function(z){
      return btn(z, 'zt', ZONES[z].label, 'background:var(--c-' + z + ');color:var(--on-' + z + ')');
    }).join('') + (filterOpts.zones.indexOf('test') >= 0 ? btn('test', 'any', 'Fitness tests') : '') + btn(null, 'any', 'Any zone');
    openSheet(document.getElementById('zoneSheet'));
  }
  document.getElementById('zoneSheet').addEventListener('click', function(e){
    var b = e.target.closest('[data-pick]');
    if(b) pickZone(b.getAttribute('data-pick') || null);
    if(b || e.target.closest('[data-close]')) closeSheet(this);
  });

  // ---- how long have you got (phone) ----
  function pickTime(min){
    var stuck = document.getElementById('listTop').classList.contains('is-stuck');
    filters.duration = min;
    if(min !== null && filters.zone === 'test') filters.zone = null;   // a time means a ride, not a test
    renderFilters(); renderWorkoutCards();
    if(stuck) scrollToList();
  }
  function openTimeSheet(){
    if(!filterOpts) return;
    var cur = filters.zone === 'test' ? null : filters.duration;
    document.getElementById('timeGrid').innerHTML = filterOpts.durations.map(function(d){
      var f = probeFilters('duration', d); if(f.zone === 'test') f.zone = null;
      var dead = d !== cur && !anyMatch(f);
      return '<button type="button" data-min="' + d + '"' + (d === cur ? ' class="on" aria-pressed="true"' : '') + (dead ? ' disabled' : '') + '><b>' + d + '</b><span>min</span></button>';
    }).join('') + '<button type="button" class="any" data-min="">Any length</button>';
    openSheet(document.getElementById('timeSheet'));
  }
  document.getElementById('timeSheet').addEventListener('click', function(e){
    var b = e.target.closest('[data-min]');
    if(b) pickTime(b.getAttribute('data-min') ? +b.getAttribute('data-min') : null);
    if(b || e.target.closest('[data-close]')) closeSheet(this);
  });

  // ---- the More filters sheet ----
  function openSheet(sheet){ if(!sheet) return; sheet.hidden = false; void sheet.offsetHeight; sheet.classList.add('open'); }
  function closeSheet(sheet){
    if(!sheet || !sheet.classList.contains('open')) return;
    sheet.classList.remove('open');
    var done = function(){ sheet.hidden = true; sheet.removeEventListener('transitionend', done); clearTimeout(t); };
    var t = setTimeout(done, 360);
    sheet.addEventListener('transitionend', done);
  }
  if(els.filterSheet) els.filterSheet.addEventListener('click', function(e){ if(e.target.closest('[data-close]')) closeSheet(els.filterSheet); });

  document.addEventListener('keydown', function(e){
    if(e.key !== 'Escape') return;
    var open = document.querySelector('.sheet.open');
    if(open){ closeSheet(open); return; }
    if(mqMobile.matches && !isShown(els.livePlayer)) closeDetailMobile();
  });

  setMobileTab('workouts');

  // The filter controls live in the sidebar on desktop; on mobile they relocate
  // into the Filters bottom sheet. appendChild moves the built sliders (with
  // their handlers and state) rather than cloning, so nothing is rebuilt.
  var sideScroll = document.querySelector('.side-scroll');
  var filterIds = ['gTime','gZone','gSpice','gShape','resetFilters'];
  function syncFilterLocation(){
    var host = mqMobile.matches ? els.filterSheetBody : sideScroll;
    if(!host) return;
    filterIds.forEach(function(id){
      var el = document.getElementById(id);
      if(el && el.parentNode !== host) host.appendChild(el);
    });
  }
  syncFilterLocation();

  // The menu block (numbers, connections, settings) is the You tab on a phone
  // and a dropdown on <body> on desktop.
  var sideMenuEl = els.sideMenu;
  function syncMenuLocation(){
    var host = mqMobile.matches ? document.getElementById('youBody') : document.body;
    if(sideMenuEl && host && sideMenuEl.parentNode !== host) host.appendChild(sideMenuEl);
  }
  syncMenuLocation();

  // Returning to a wide viewport puts the filters back in the sidebar and drops
  // any open sheet, so desktop is clean.
  var mqHandler = function(e){
    if(!LOG_MODE){
      hideDetail(true);
      closeSheet(document.querySelector('.sheet.open'));
      if(!e.matches){ if(isShown(els.logModal)) closeLog(); if(isShown(els.trendsModal)) closeTrends(); }
      setMobileTab('workouts');
    }
    syncFilterLocation();
    syncMenuLocation();
    // The card list and the index are different markup, so rebuild for the
    // viewport we've crossed into.
    if(typeof renderWorkoutCards === 'function') renderWorkoutCards();
  };
  if(mqMobile.addEventListener) mqMobile.addEventListener('change', mqHandler);
  else if(mqMobile.addListener) mqMobile.addListener(mqHandler);

  if(els.filtersToggle) els.filtersToggle.addEventListener('click', function(){
    var open = els.listFilters.classList.toggle('filters-open');
    els.filtersToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  });

  // ---- timeline scrubbing ----
  // Moving across the chart drags a hairline with the elapsed time above it,
  // fills the readout from the block under the cursor, and lights that block's
  // row in the table. The blocks are never restyled — the line does the work.
  // Delegated from the pane so it survives every re-render.
  var segFocusRi = false;
  // Fills the line above the chart from a hovered block's data attributes.
  // `bar` is null when nothing is hovered, which restores the idle summary.
  // Builds the pill: the timestamp, then the segment under the cursor.
  function pillHtml(timeText, bar){
    var html = '<span class="tl-sc-time">' + timeText + '</span>';
    if(!bar) return html;
    var d = bar.dataset;
    // The expanded label already ends in the rep number ("Sustained 2"), which
    // the rep counter then repeats — drop it there.
    var name = d.rep ? d.lab.replace(/\s+\d+$/, '') : d.lab;
    return html +
      '<span class="tl-sc-name">' + name + '</span>' +
      '<span class="tl-sc-meta"><b>' + d.dur + '</b> &nbsp;·&nbsp; <b>' + d.w + '</b></span>' +
      (d.rep ? '<span class="tl-sc-rep">rep ' + d.rep + '</span>' : '');
  }
  function setSegFocus(graph, ri){
    if(ri === segFocusRi) return;
    segFocusRi = ri;
    // Highlight the matching row only if a table shares the chart's container
    // (the mobile detail pane). The desktop expand has no table — pill only.
    var container = (graph && (graph.closest('.wk-exp') || graph.closest('.detail-body'))) || els.detailBody;
    var tbody = container && container.querySelector('.interval-table tbody');
    if(tbody){
      [].forEach.call(tbody.children, function(tr){
        tr.classList.toggle('tr-hot', ri !== null && tr.getAttribute('data-ri') === ri);
      });
    }
  }

  function fmtClock(min){
    var s = Math.max(0, Math.round(min * 60));
    var m = Math.floor(s / 60);
    return m + ':' + (s % 60 < 10 ? '0' : '') + (s % 60);
  }

  // One rAF-throttled update per frame: mousemove can fire far faster than the
  // screen refreshes, and every update reads layout.
  var scrubPending = null, scrubRaf = 0, scrubGraph = null;
  function scrubTo(graph, clientX){
    var tl = graph.querySelector('.timeline');
    var line = graph.querySelector('.tl-scrub');
    if(!tl || !line) return;
    var gr = graph.getBoundingClientRect(), tr = tl.getBoundingClientRect();
    var x = Math.max(tr.left, Math.min(tr.right, clientX));

    graph.classList.add('scrubbing');
    var lineX = x - gr.left;
    line.style.left = lineX + 'px';
    var total = parseFloat(tl.getAttribute('data-total')) || 0;

    // Which block sits under the cursor. Bars are separated by a 1px gap, so
    // fall back to the nearest by centre rather than dropping the readout.
    var bars = tl.querySelectorAll('.tl-seg'), hit = null, best = Infinity;
    for(var i = 0; i < bars.length; i++){
      var br = bars[i].getBoundingClientRect();
      if(x >= br.left && x <= br.right){ hit = bars[i]; break; }
      var d = Math.abs(x - (br.left + br.width / 2));
      if(d < best){ best = d; hit = bars[i]; }
    }

    var t = line.querySelector('.tl-scrub-t');
    if(t){
      t.innerHTML = pillHtml(fmtClock(total * (x - tr.left) / (tr.width || 1)), hit);
      // The pill is centred on a 1px line, so near either end it would hang off
      // the chart. Nudge it back by the overflow, measured after the content is in.
      t.style.left = '';
      var pw = t.offsetWidth, half = pw / 2, pad = 6;
      var want = Math.max(half + pad, Math.min(gr.width - half - pad, lineX));
      t.style.left = (want - lineX) + 'px';
    }
    setSegFocus(graph, hit ? hit.getAttribute('data-ri') : null);
  }
  function scrubEnd(graph){
    if(!graph) return;
    graph.classList.remove('scrubbing');
    setSegFocus(graph, null);
  }
  // Delegated on the document so the scrubber works both in the desktop inline
  // expand and the mobile detail pane. It only acts over a chart.
  document.addEventListener('mousemove', function(e){
    var graph = e.target.closest && e.target.closest('.timeline-graph');
    if(!graph){ if(scrubGraph){ scrubEnd(scrubGraph); scrubGraph = null; } return; }
    scrubGraph = graph; scrubPending = e.clientX;
    if(scrubRaf) return;
    scrubRaf = requestAnimationFrame(function(){
      scrubRaf = 0;
      if(scrubPending !== null && scrubGraph) scrubTo(scrubGraph, scrubPending);
    });
  });


  // Star / start / export behave the same wherever they appear.
  function wireWorkoutButtons(root){
    Array.prototype.forEach.call(root.querySelectorAll('[data-star]'), function(btn){
      btn.addEventListener('click', function(e){
        e.stopPropagation();
        var k = this.getAttribute('data-star');
        toggleFav(k);
        updateStarFilterUI();
        // Repaint stars in place rather than rebuilding the list, which would
        // lose the scroll position mid-browse.
        Array.prototype.forEach.call(document.querySelectorAll('[data-star="' + k + '"]'), function(b){
          if(b.classList.contains('star-btn')){
            b.classList.toggle('on', isFav(k));
            b.title = isFav(k) ? 'Remove from favourites' : 'Add to favourites';
          } else {
            b.textContent = isFav(k) ? '\u2605 Starred' : '\u2606 Star';
          }
        });
        if(filters.starredOnly || filters.sort === 'starred') renderWorkoutCards();
      });
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-live]'), function(btn){
      btn.addEventListener('click', function(e){
        e.stopPropagation();
        startWorkout(this.getAttribute('data-live'));
      });
    });
  }

  // The empty state names the combination that came up empty and offers one
  // button per filter whose removal would actually bring workouts back — so
  // "Micro, then 120 min" is as clear a dead end as "120 min, then Micro",
  // where the tile is already greyed out. Nothing is cleared for the rider;
  // they choose which pick to let go.
  var EMPTY_CLEARS = [
    ['shape',       'Clear shape'],
    ['zone',        'Clear zone'],
    ['duration',    'Clear duration'],
    ['spice',       'Clear spice'],
    ['search',      'Clear search'],
    ['starredOnly', 'Show all, not just starred']
  ];
  function clearOneFilter(key){
    if(key === 'search'){
      filters.search = ''; els.searchBox.value = '';
      els.listActions.classList.remove('searching');
    } else if(key === 'starredOnly'){
      filters.starredOnly = false; updateStarFilterUI();
    } else {
      filters[key] = null;
    }
    render();
  }
  function paintEmptyState(){
    var f = filters, adj = [], tail = [];
    if(f.shape !== null) adj.push(shapeLabel(f.shape));
    if(f.zone !== null && ZONES[f.zone]) adj.push(ZONES[f.zone].label);
    if(f.duration !== null) tail.push('at ' + f.duration + ' min');
    if(f.spice !== null) tail.push((SPICE_LABEL[f.spice] || f.spice).toLowerCase() + ' intensity');
    var q = f.search.trim();
    if(q) tail.push('matching “' + q + '”');
    var sentence = 'No ' + (f.starredOnly ? 'starred ' : '') + (adj.length ? adj.join(' ') + ' ' : '') + 'workouts' +
                   (tail.length ? ' ' + tail.join(', ') : '') + '.';

    // Offer only the clears that work on their own.
    var offers = EMPTY_CLEARS.filter(function(c){
      var k = c[0];
      var set = k === 'search' ? !!q : k === 'starredOnly' ? f.starredOnly : f[k] !== null;
      if(!set) return false;
      var probe = probeFilters(k, k === 'search' ? '' : k === 'starredOnly' ? false : null);
      return anyMatch(probe);
    });
    var btns = offers.length
      ? offers.map(function(c){ return '<button type="button" class="nr-btn" data-clear="' + c[0] + '">' + c[1] + '</button>'; }).join('')
      : '<button type="button" class="nr-btn" data-clear="all">Reset filters</button>';
    els.noResults.innerHTML = '<b>' + sentence + '</b>' +
      (offers.length ? '' : ' No single filter is the cause.') +
      '<div class="nr-btns">' + btns + '</div>';
    [].forEach.call(els.noResults.querySelectorAll('[data-clear]'), function(b){
      b.addEventListener('click', function(){
        var k = b.getAttribute('data-clear');
        if(k === 'all') clearAllFilters(); else clearOneFilter(k);
      });
    });
  }

  function renderWorkoutCards(){
    var list = filteredWorkouts();
    visibleKeys = list.map(function(w){ return w.key; });
    els.workoutCards.innerHTML = '';
    els.noResults.style.display = list.length ? 'none' : 'block';
    if(!list.length) paintEmptyState();
    els.resultCount.textContent = 'Quick Pick';   // the slot is the Quick Pick button now

    // Desktop renders the typographic index (wk-idx); mobile the card list.
    var desktop = !mqMobile.matches;
    els.workoutCards.classList.toggle('wk-idx', desktop);
    list.forEach(function(wo, i){
      els.workoutCards.appendChild(renderWorkoutCard(wo, i));
    });
    wireWorkoutButtons(els.workoutCards);
    updateListZero();   // blur-and-prompt when nothing's been searched yet

    // The index keeps whatever row was open but never opens one by itself. On a
    // phone nothing is selected until it's tapped.
    if(list.length){
      if(desktop){
        if(visibleKeys.indexOf(selectedKey) >= 0) openDesktopExpand(selectedKey);
        else { selectedKey = null; openDesktopExpand(null); }
      } else {
        if(visibleKeys.indexOf(selectedKey) < 0 && !detailIsOpen()) selectedKey = null;
        renderDetail();
      }
    } else {
      selectedKey = null;
      if(desktop) openDesktopExpand(null); else renderDetail();
    }
  }
