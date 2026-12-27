# Taaco (two a's; was Indoor Training Console) - notes for Claude

Local-first indoor cycling app: smart-trainer control (Web Bluetooth ERG), a
structured workout library, a ride-log calendar, Strava import/upload, .fit
export, and a Fitness section (Fitness/Fatigue/Form, coach, FTP check, power
records). Hosted on GitHub Pages at naamgh.github.io.

## Build — never edit the outputs
- Source: `src/head.html`, `src/styles.css`, `src/theme-boot.js`, `src/shell.html`,
  `src/library.json` (embedded workout library), `src/app/*.js`.
- `src/app/*.js` are concatenated in name order into ONE IIFE, so functions
  hoist across files. Modules: 01-core, 02-filtering (list, Quick Pick, mobile
  tabs), 03-guided-start, 04-bluetooth, 05-strava, 06-live-player, 06b-finish (Done + summary), 07-download,
  08-fit-export, 08b-ride-log (calendar), 08d-trends (Fitness modal + charts),
  08e-cloud-sync, 08f-coach (Today / Next 4 weeks / FTP check), 08g-beta-charts, 08h-fitness (page layout),
  09-boot, 10-desktop-nav, 11-log-mode.
- Build: `powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1`
  (`-Check` dry-runs). It's plain concatenation, so it can be ported to Node if
  PowerShell isn't available. Outputs (git-ignored):
  - `ftp-plan.html` + `github/index.html` — the full app
  - `ftp-log.html` + `github/log.html` — the Training Log page: the same bundle
    with `<html data-mode="log" data-app-url=…>`, opening straight into Calendar +
    Fitness; it hands workout links to the full app via `#workout=<key>` and
    `#browse=zone,spice,duration`.
- Deploy: upload `github/index.html` and `github/log.html` (plus anything else
  changed in `github/`) to the GitHub Pages repo.
- Source files mix CRLF and LF; keep each file's existing line endings.

## Desktop layout
- Same look as the phone: sentence case, `--head` for names and numbers, pill buttons.
- A workout opens inline as a full-width colour band (`desktopExpandInner`), built from the
  same pieces as the phone page (`pageHead`, `pageFacts`, `rideOrder`, `pageSay`).
- Calendar and Fitness are full pages, no Close button (Esc returns to Workouts). Calendar
  entries are blocks: colour = zone (`entryColor`), height = load.
- Page gutters come from the nav via `--gl` / `--gr` / `--gp` (10-desktop-nav.js).

## Ride screen
- The liquid fills the whole screen; `drawLiveBlocks` draws the workout as a skyline along
  its bottom edge in shades of `currentColor`. No block times.
- What's next sits right under the clock (`.lv-next`), and all three averages share one row
  under the plots (`.lv-avg`): his pick, 25 Dec 2026. Don't put them back under each number.
- Heart rate and cadence plots show the whole ride so far, with one line through the middle
  (140, 90). He found upper and lower lines suffocating.
- Down/up arrows beside Target trim the whole ride. Number boxes have fixed widths so the
  arrows never move under a finger.

## Finishing a ride (06b-finish.js)
- Clock at zero: ride saved at once, colour floods up, `Done` shows (no stats). Tapping, or
  3 s without pedalling on a connected trainer, drains it to the summary. The trainer holds
  45% FTP until then. End early skips Done.
- Summary: plain page. Ride blocks in real zone colours, one per lap, flat at
  that lap's average power. Nothing moves: he found the old ripple gimmicky. Same screen for old rides.
- Left out on purpose: heart rate zones, max power.

## The opened workout
- Desktop: a rounded frame in the zone colour (`.wk-exp`). Other rows are never faded; Nam
  found that made the workout feel hard to back out of.
- `foldSets` says repeated groups once (`3 sets of 5 x 30 s`). Pyramids stay line by line.

## Your gear (04b-gear.js)
- One top bar button (`#tbConns`) opens two tiles, trainer and heart rate, plus a Strava strip.
  The phone's You page shows the same tiles. Connected tiles fill with colour and show live
  numbers; the bolt pulses with cadence, the heart with heart rate (`--bolt`, `--beat`).
- Disconnecting takes a second tap, so a stray tap can't drop the trainer.
- Phone: no Test your FTP button on You. The Fitness tests chip on Ride covers it.

## Filter row
- Phone: logo and tools on top, then one sticky row that never needs swiping: Quick Pick, Duration
  (`#timeSheet`) and Zone (`#zoneSheet`, six colour tiles plus Fitness tests).
- Quick Pick is taco gold (`--taco`): black is kept for a filter that is on.
- Logo: Nam's own lettering (`--word`, traced from his PNG) first, then the original taco (`--logo`)
  on its right. He turned down a pixel-art taco.
- Any filter that is on carries a corner X (`.pill-x`) that clears just that filter, on phone and desktop.

## One activity (08c-activity.js)
- `openEntry` from the calendar: an indoor ride with its samples opens the summary; everything else
  opens `#actPage`. Taco gold band for outside activities, the zone's colour for indoor.
- Heart rate: the bar shows every zone, the key names only the top two. No heart rate, no section.
- `rpeLadderHtml` / `paintRpeLadder` are shared with the summary.
- Share image (`buildShareImage`, 06-live-player.js): 2000 x 1500, full zone colour, ride time as the
  giant number, blocks and heart rate from the summary (`riddenBlocks`, `blockPath`, `pulsePath`).
  His pick over a summary-style version, 28 Dec 2026. Same colours in light and dark mode.

## Guide and Zones (09a-reference.js)
- One shell (`#refPage`), full page on a phone, panel on desktop. Keep the Guide true when a feature changes.
- Heart rate zones use the power zones' names and colours: Recovery, Endurance, Tempo, Threshold,
  Anaerobic. Strava calls the first two Endurance and Moderate; that difference is deliberate.

## Phone layout
- Four real tabs: Ride, Calendar, Fitness, You (`setMobileTab` in 02-filtering.js). No
  pop-ups or Close buttons for these; `#sideMenu` moves into the You page on phones.
- A workout opens as a full page that swipes to the next/previous one; swipe from the
  left edge or the phone's Back closes it. Start grows the colour band into the ride.
- No double-tap zoom (`touch-action:manipulation`) and 16px inputs; keep both.
- One Effort trim during a ride. The Rest trim was removed on purpose.

## Services
- Strava OAuth via Cloudflare Worker `strava-proxy.nomtron.workers.dev` (source
  `github/cloudflare-worker.js`; Strava app id 248261; the client secret lives
  only in the Worker — never put secrets or tokens in this repo).
- Ride-log cloud sync: Worker `ftp-sync.nomtron.workers.dev`, KV `RIDES`
  (source in `cloud/`). Runs only when Strava is connected, and strips heavy
  per-ride fields (samples/streams/laps) — so light summaries (`pbCurve`,
  `effort`, `outBest`) are stored on each ride so they sync.

## Design
Big Shoulders (`--head`) for names and headline numbers, Inter for the rest; Taqueria zone colours (`--c-*`, label ink `--on-*`), with `--danger` kept separate; blocks everywhere come from `blockSvg`/`renderTimeline` in 02-filtering.js. Look: light theme by default (warm off-white) plus
dark; hairline rules, no boxed cards on desktop, uppercase letter-spaced
labels, greys + zone colours. Tokens live in `src/styles.css` (`--text-strong`,
`--text`, `--text-dim`, `--text-faint`, `--border`, `--border-soft`, `--ok`,
`--warn`, `--c-<zone>`, `--display`). Desktop = `@media(min-width:901px)`;
phone layout ≤900px. See DESIGN.md / PRODUCT.md; mockups in `mockups/`.

## Working with me
- Visual changes: mock first (standalone HTML in `mockups/` with Desktop/Phone
  and Light/Dark toggles); I choose, then build.
- "Discuss first" / "no changes" means don't edit anything.
- Plain English, short. After a build, say exactly which files to upload.
- Test with synthetic rides seeded into a local preview's IndexedDB
  (`ftpPlanRides` / `rides`), never real data; check Strava isn't connected
  before seeding, and delete the test data afterwards. Local preview:
  `.claude/launch.json` → serve.ps1 on port 8777.
- No "beat last week" comparisons — load is shown against healthy targets or
  ceilings, never as a competition.

## Fitness page (08h-fitness.js, classes `.fp-*`)
- Tabs: Summary, Form, Power, Beta. 08d does the sums and the Fitness chart, 08f the
  advice and the FTP check, 08h only lays them out. Each fact appears once.
- Summary order (his pick): Today in the colour of the day, This week, Last 12 weeks.
  The front page strip already shows the intensity blocks, so they are not repeated here.
- The week is measured against the load that would build fitness, or a ceiling in a
  recovery week (`fpAim`). No target while fitness is slipping. Never against last week.
- Form has one scale: `formWord()` and `FORM_LEVELS` must agree. Fitness line is 2px.
- Power: FTP and what the rides say about it, then history and best efforts. One
  "Test your FTP" button covers both tests.
- Beta is untouched for now; it overlaps Power (best efforts vs how they changed).
- Load (`loadOf`, 08d): power, else his rating, else average heart rate against max heart
  rate. Estimates show as ~ on the calendar. Only when all three are missing is it zero,
  and the calendar shows the RPE tag.
- `comeback()` (08f): after 14+ days with nothing logged, Today is easy for a week and
  steady for the next, whatever Form says. The 12-week line uses the same rule.
- Activity band: `actHills` draws elevation behind the route, always stretched to the same
  height (his pick, as Strava does). `streams.alt` = 160 points by distance, fetched with
  heart rate; undefined = fetched before elevation was kept, null = none to show.
- Runs: Strava's running watts are never scored against the cycling FTP (`foreignTss`). They
  use rating, then heart rate; the watts number is a last resort. A typed TSS sets `tssOwn`.

## ERG or Resistance (06c-resistance.js)
- `rideMode(step)` decides: ramp test always ERG, an all-out effort (pct null) always Resistance,
  otherwise the rider's saved choice. `applyCurrentTarget` sends watts or `setHill`.
- Resistance = a flat road (FTMS 0x11, 0%), or a fixed resistance level (0x04) when the trainer
  lacks or refuses it. He rides a normal cassette, so gears do the work. The arrows move the
  target in both modes; he tried gradient arrows and found them no use. Locked on an all-out effort.
- Needle (his pick): on target within 5%, bar spans 30% each side. Needle and skyline mark use a
  5 s average of this leg only; the power number and its under/over text use 2 s (`steadyPower`).
  ERG shows the raw reading. Recording is always raw.
- `drawRidden`: thin line of ridden power over the skyline, Resistance only, about 5 s
  smoothing. He wants ERG clean. Ridden blocks keep the height they were ridden at (`legFactor`).
- 20-minute test: `goalFtp` (start screen, saved on the device) becomes watts to hold (/ 0.95) and
  drives the same needle; arrows move it 1 W of FTP. Empty = no guide. Never touches the result.
- Ramp test: `paintRampFtp` shows 75% of the step's target where the arrows would be, then the result.
- `ftmsWrite` queues: Bluetooth allows one write at a time.
- `effort.res` marks rides mostly in Resistance; low power there isn't held against the FTP.
