# Ryan's Legacy — first mobile test: integration, polish and QA (2026-12-13, local only)

Scope of this run: visual/game-feel polish and local QA of the web game in
this folder only. No push, no repo, no public upload, no paid services, no
credentials. The Android project, CI, README and .gitignore are **not part
of this QA** and were not worked on.

## Honest realism ceiling (read this first)

This is **not AAA console level and cannot be** with what exists here: supplied
stylised low-poly assets (further simplified for mobile, 512 px / 256 px
textures), no rigged character, no NPCs/traffic, no reflections or global
illumination, and a phone GPU budget. What polish can do — and what was done
— is make the same island look clean, warm, well-lit and readable, with a
proper game HUD instead of a placeholder look. Nothing in the game, UI or
this report claims AAA console realism. Original IP only: no third-party game assets,
names, logos or copied UI (checked by script: no such names in game code).

## What was polished

Lighting / sky / fog (`src/main.js`):
- One horizon colour shared by fog, background and the sky dome. Three.js
  0.170 applies `fog_fragment` **after** tone mapping and colour space
  (verified in the installed shader source), so the old hex fog colour
  rendered much darker than the sky and distant chunks ended on a visible
  line. Fog colour is now set in display values directly.
- Sky dome shader: hazy horizon → blue → deeper zenith, plus warm haze,
  glow and a sun disc aligned to the real directional-light direction. No
  textures, no fake clouds.
- Late-afternoon sun (warm, lower, from the east), cooler hemisphere fill
  with greenish ground bounce, ACES exposure 1.08 → 1.14. Contrast comes
  from the sun; the hemisphere only lifts shadows.
- Fog now starts before the streaming load radius bites (Low 75–305 m,
  Medium 130–470 m) so a chunk fades in through haze instead of popping in
  fully lit. Load/unload radii and streaming logic were **not** changed.
- 4x anisotropic filtering on map textures (roads/ground at a grazing angle
  are where a phone looks worst).
- Subtle CSS vignette over the 3D view, under the HUD. No backdrop-blur
  anywhere (phone GPU).

Shadows, decided honestly:
- **Low (default): no shadow map.** Blob contact shadows under Ryan and the
  car (one radial-gradient texture, effectively free) so they do not float.
  Blobs sit at 0.11 m because base-chunk road/marking nodes sit up to
  ~0.13 m — at ground level the car blob vanished under the road.
- **Medium: real shadows that actually work.** Before this run the map never
  cast (`castShadow = false` for every map mesh), so Medium shadowed almost
  nothing. Now unique meshes (buildings, house, cafe) cast into a tight
  76 m player-following 1024 px shadow camera; instanced jungle/prop
  batches, transparent foliage/water and the roads/ground/water base chunk
  do not cast (they would re-render most of a chunk for blobby results).
  Normal bias 0.3 against acne on simplified geometry. Blobs hide on Medium.

Camera / game feel:
- Frame-rate-independent damping for camera position and look target (the
  old `dt * k` lerp felt different at 30 vs 90 fps), slightly closer and
  lower on-foot framing (6.4 m, pitch 0.29).
- Speed feel: FOV eases 62 → 73 with car speed, camera pulls back 8.2 → 13.5 m
  and looks further ahead. No shake, no fake motion blur.

Character / car presentation:
- Temporary character: capsule limbs instead of boxes (less mannequin),
  richer outfit colours, feet fixed (soles were sunk ~4 cm), and true scale
  fixed — as authored he stood **1.93 m** to the hair; now ~1.82 m next to
  the 1.34 m car.
- Car materials read from the GLB: blue paint was roughness 0.98 and glass
  0.81 (chalk-flat, no sun highlight). Paint/glass get believable roughness
  at load, metalness kept low because there is no env map in this budget.

HUD / menus (`src/style.css`, minimap in `src/main.js`):
- Original deep-sea glass panels with a warm gold accent: gradient touch
  buttons with keylines and shadows, gold ACTION button, pedals, joystick,
  speedometer, prompt pill, stats pill, pause card, and a loading screen
  with a dawn-over-the-sea gradient, spaced title and gold progress bar.
- Minimap: sea gradient, pale shoreline under the land, grass gradient,
  north mark, gold cafe pin with halo, keylined car dot and player arrow,
  objective distance as a pill. Still honestly road-less (chunk bounds).
- Prompt narrowed to 42 vw so it cannot touch the touch buttons.
- Get Out button moved above the steering buttons: at its old right-hand
  position it overlapped the pedal cluster (handbrake+brake+gas spans
  ~266 px from the right edge).

QA fixes:
- `?spawn=house` now uses the safe spawn point. The house centre is inside
  the house collider (verified: push-out depth 5.68 m), so it used to shove
  Ryan out through a wall.
- `?spawn=cafe` stands Ryan 9 m south of the door facing the cafe, instead
  of on the doorstep facing away toward the car. Verified collider-clear.
- **Camera-inside-the-house bug found by screenshot and fixed.** Ryan's car
  is parked ~6 m from his house, so the chase camera goal (-425.7, 252.7)
  was inside the house collider and getting in the car showed roof beams.
  The camera now pulls in (and lowers) toward the subject until it is clear
  of building footprints, for both the goal and the smoothed position.
  Remaining honest transient: the carport roof has no collider, so it still
  covers the top of the frame while parked under it and can fill the frame
  briefly while driving straight out, until the camera clears it. A real
  mesh raycast camera is the later fix; footprint collision was the safe
  phone-budget version.
- Car prompt shortened (`GAS drive · BRAKE stop / reverse`) after the
  screenshot showed it truncating in the pill.
- Car nose direction verified in code and numbers: model forward `+x`,
  child offset -PI/2, heading 0.9808, heading + offset = -0.59 (the source
  scene rotation), nose direction (0.831, 0.556).

## Tests and build (exact)

- `npm test` — **10/10 pass**, 0 fail (joystick, foot speed, circle-vs-box
  incl. rotated boxes, chunk streaming hysteresis, car accel/brake-reverse/
  steering/handbrake, angles and GLB forward axes). Logic in `src/logic.js`
  was not changed, so no new tests were needed.
- `npm run build` — passes. `dist/` = **85,437,111 bytes**; JS 637,837 bytes,
  CSS 8,283 bytes. `public/map/` = 84,638,358 bytes (map GLBs 84,601,128 +
  manifest + 32,917-byte colliders.json), `public/models/ryan_car.glb` =
  149,792 bytes.
- Static audit script: every DOM id used by JS exists in `index.html`; all
  14 manifest files present at exactly the stated byte sizes; no external
  http references in game code except the SVG namespace; no third-party game
  names; no backdrop-filter.
- Collider checks with the real logic: safe spawn, car, cafe door and the
  new cafe spawn are all collider-clear; house centre is inside (above).

## Screenshots

All eight were captured and **visually inspected** in this run. Every
gameplay scenario reported `window.__game.ready = true`, **zero console
errors and zero console warnings**, no failed chunks, no car fallback
(real car GLB), 514 colliders. Car/drive were re-captured after the camera
fix above; the on-foot shots predate only that car-camera change.

- `qa/00-loading.png` — real loading screen (GLBs deliberately held back by
  the capture script): dawn gradient, gold title/bar, "Loading the island…".
- `qa/01-spawn-on-foot.png` — Low spawn: Ryan, house, fence, carport with
  the black/red-stripe car, palms, beach and sea, warm sky, blob grounding,
  polished HUD. Loaded chunks: **03** only. Player (-415.68, 253.29).
- `qa/02-in-car.png` — in the car under the carport after the camera fix:
  car roof/stripes and the way out visible, Get Out clear of the pedals,
  speedometer 0. Carport roof still covers the top of the frame (see above).
  Loaded: 03.
- `qa/03-driving.png` — really driving: QA-teleported onto the cafe road
  (x=295, z=-19, checked collider-clear), GAS held in the browser, shot at
  40 km/h on the road with Mira's Cafe on the left, rear lights to camera
  (nose direction correct), state speed 15.83 m/s at (310.45, -19).
  Loaded: 07/08/10/11. The teleport is a QA setup step, not gameplay.
- `qa/04-mira-cafe.png` — Low cafe: Ryan on the road facing the cafe front,
  sign/awning/tables/planters, city buildings, fog haze in the distance.
  Loaded chunks: **07/08/10/11**. Player (325, -20.8).
- `qa/05-pause-menu.png` — pause card over the dimmed game, Resume +
  Quality: Low, controls text, all inside a 412 px-high landscape frame.
- `qa/06-spawn-medium-shadows.png` — Medium spawn, chunks 02/03. Shadows
  are subtle here (sun side, carport is not a unique caster), which is why
  the cafe Medium shot below was also taken rather than claiming proof.
- `qa/07-cafe-medium-shadows.png` — Medium cafe, chunks 07/08/09/10/11/12:
  **real shadows clearly visible** — Ryan's long shadow on the road,
  building and planter shadows, shaded street side.

Visible asset limits in the shots, not hidden: stylised low-poly buildings,
soft foliage cards, a plain grey distant building, flat grass, black car
with little reflection, temporary blocky-ish character, road-less minimap.
No black scene, no missing textures, no camera under the ground, no HUD
covering the play area in the final shots.


Method: local headless Chromium (Playwright headless shell already on this
machine) + puppeteer-core from the local cinderlight tools, serving our own
`dist/` on 127.0.0.1, SwiftShader software WebGL, mobile landscape viewport
915x412 at deviceScaleFactor 2. Script: `qa/capture.mjs`; the script prints per-scenario
state as JSON (`qa/capture-report.json` holds the last run only). **FPS numbers visible in the screenshots
mean nothing**: software rendering with a clamped dt, not a phone.

Baseline (pre-polish, same method) was rendered first and inspected: spawn
showed Ryan, the house, carport and car correctly framed with textures
present; cafe showed the city, road and cafe sign but Ryan on the doorstep
facing away. No console errors or warnings in either baseline scenario;
spawn loaded chunk 03, cafe loaded 07/08/10/11; no failed chunks, no car
fallback, 514 colliders.

## Performance unknowns (not tested, do not guess)

- **Phone FPS is untested.** No real device and no GPU here; SwiftShader
  timings say nothing about a phone.
- Drawn triangles by bounds (base included, before frustum culling): spawn
  Low 505,832; spawn Medium 907,248; **cafe Low 1,499,672; cafe Medium
  1,835,498; island centre Low 1,629,682**. The cafe/city on Low is the real
  risk — four chunks at once. Instanced batches cull as whole chunks, so
  in-view cost is lower than these totals, but a low-end phone may still
  struggle in the city. First phone test should go straight to the cafe.
- Medium adds a shadow render of unique meshes plus more chunks; treat it
  as an opt-in for stronger phones until measured.
- Chunk load hitches (meshopt decode + texture upload, up to ~14 MB chunk)
  and memory on low-RAM phones are unmeasured.

## Temporary / missing

- Procedural temporary character (no rigged Ryan, no likeness); HIT is a
  swing and DODGE a hop — no enemies, NPCs, traffic, story or missions.
- No wheel spin/steer animation (wheels are not separate named nodes), no
  engine/footstep audio, no day-night cycle or weather, no clouds.
- Minimap has no roads (chunk-bounds land only). No pause-map, no settings
  beyond Low/Medium, no save.
- Colliders are building footprints only: trees, props, parked cars, water,
  stairs and door gaps do not collide; ground is flat y=0 for gameplay, so
  Ryan/the car can clip decor and drive where a real car could not.
- Simplified geometry and 256 px alpha textures will look soft/collapsed in
  places up close (see ASSET_REPORT.md risks).
- Licences unchanged and still blocking release: UNKNOWN-licence assets and
  the Sketchfab Standard Chinese market — private only, confirm or replace
  before any sale/release (CREDITS_AND_LICENCES.md). CC-BY credits required.

---

# Chapter 1 integration + final QA (2026-12-14, local only, NOT pushed)

Worker reports: `tools/map-fix/REPORT.md`, `tools/character/REPORT.md`,
`tools/story/REPORT.md`, `tools/audio/REPORT.md`. This section verifies them
together; it does not redo their work.

## What was built

- Map grounding: chunks 01–12 re-exported Y-only (trunk-based tree grounding
  incl. the visual NW hill, bushes, Ryan's house lowered 0.81 m so fence/stair
  walkway meet ground, 19 beach-umbrella poles restored). Base 00, layout/XZ,
  colliders unchanged. Map GLBs 84,629,960 bytes, +15,063 drawn triangles.
- Blender characters: Ryan, Mira, gang1/2/3, police (6 GLBs, 5,293,472 bytes,
  ~28–33k triangles each), rigid pivot rig animated in Three.js, capsule
  fallback. Poses idle/talk/phone/smoke/sit/drive/fight/hurt/down/sleep.
- Story: title menu (Story/Continue/Free Roam), 24-step Chapter 1 on the
  founder plot, objectives/minimap marker, dialogue UI, two 4-enemy fights,
  scripted chase, checkpoints, daylight moods, mute/subtitle settings.
- Audio/icon: 5 original procedural music loops, 21 SFX, generated voice for
  all 101 dialogue lines; confirmed first-version icon installed as launcher,
  round, adaptive foreground (5 densities) + 11 splashes.

## Tests, build, sizes (exact, this run)

- `npm test`: **16/16 pass, 0 fail** (10 logic + 6 story).
- `node tools/audio/test_audio.mjs`: PASS (11 plays, 101 voice lines).
- `npm run build`: pass, 15 modules; JS index 823.57 kB (gzip 221.83 kB),
  audio chunk 6.22 kB, CSS 11.92 kB.
- `dist/` **100,672,269 bytes / 154 files** (96.0 MiB); `public/`
  **99,827,525 / 150** (map 84,667,190, audio 9,717,071, models 5,443,264).
  Project excluding `node_modules`: 317,371,495 bytes / 512 files; excluding
  `node_modules` and `dist`: 216,699,226 / 358 (includes 85,437,277 bytes of
  stale Capacitor-copied `android/app/src/main/assets`, which CI regenerates
  with `npx cap sync android` and .gitignore excludes).

## Cross-checks

- Dialogue/voice: 101 lines / 15 scenes; voice manifest exactly 101 entries,
  0 missing, 0 extra, 0 text/speaker mismatches, every MP3 present (>1 kB);
  `dist` contains 101 voice + 5 music + 21 SFX files.
- Audio contract: story calls initAudio/playMusic/sfx/speakLine/setMuted —
  all exported. Moods used menu/roam/tension/fight/sad = the 5 music files;
  SFX called phone/ui/sting/punch, all resolved (aliases for phone/ui).
- Characters: `buildCharacter`/`buildNPC`/`buildFallbackCar` present; story
  kinds mira/police/gang1/gang2/gang3 all real variants; dialogue poses
  sleep/phone/talk/hurt/smoke and story poses idle/talk/fight/down/hurt all
  implemented in `character.js`. All 6 GLBs requested in every headless run.
- Icon: source is the confirmed
  `media-generation-ryans-legacy-icon-new-backgrou-0-4a060d90-eed8-49c9-8668-7a504d28c64d.webp`
  (hard-coded in `tools/audio/make_icon.py`); 1024 master mean absolute pixel
  difference vs source 0.08/255, xxxhdpi launcher 0.2; 15 mipmap + 11 splash
  PNGs at the documented sizes; AndroidManifest icon/roundIcon and styles
  splash point at them. No XML change was needed.
- Map: base 00 + chunks 01–12 all present at exactly the manifest byte sizes,
  colliders.json present (514 colliders at runtime), car GLB 149,792 bytes.

## Headless run of the built game (SwiftShader 800x360)

`qa/chapter1-integration.mjs` -> `qa/chapter1-integration.json`. Four flows,
**zero console errors, zero page errors, zero failed/4xx-5xx requests, zero
warnings** in all four; ready=true, no car fallback, no failed chunks:

1. Menu -> clicked Story: step `wake`, first dialogue line on screen,
   chunk 03, menu/sad music + phone ring + `ch1_wake_01.mp3` requested.
2. Cafe dialogue (`?story=cafe`): step `coffee`, "You came." -> J ->
   "You called.", chunks 07/08/10/11, sad music + coffee_01/02 voice.
3. Fight (`?story=fight`): step `cafe_fight`, 4 enemies, Ryan 100 HP,
   fight music + sting + punch requested after K.
4. Jungle/house (`?story=off`, QA teleport -406,242): chunk 03, player there.

**One small integration bug found and fixed** (`src/story.js` only): the audio
module loads async, so boot-time requests were dropped — first run had no
`menu.ogg`, no `ch1_coffee_01.mp3`, no fight music/sting. Story now remembers
the latest pending mood/line/SFX and replays them when audio arrives (pending
line cleared if the scene ends first). Rebuilt, 16/16 tests, and the rerun
above shows all of those requests. No other code was changed in this QA.

## Screenshots

`qa/chapter1-contact-sheet.png` (1520x1828, labelled): Ryan close-up, cast,
jungle ground, house stairs, title menu, cafe dialogue, cafe fight, confirmed
icon/splash — from the workers' existing real renders, visually inspected.
FPS numbers visible in game shots are SwiftShader, not a phone.

## Honest limits

- Stylised, **not photoreal and not GTA 6/AAA**: simplified low-poly map,
  painted-face code-built characters (not exact likenesses), rigid pivots, no
  cloth/hair/facial animation, staged dialogue not cinematics, no crowd/
  traffic/ambient NPCs, coffee at the cafe front, one scripted chase road.
- **Phone FPS, touch, APK and on-device audio are untested.** City chunks plus
  43–60 meshes per character are the performance risk; first phone test
  should go to the cafe. Full human playthrough/driving route untested.
- Voice is **AI-generated English only**, even delivery, narration voiced;
  verified by files/requests, not listened to here. Music/SFX are synthesized
  underscore/foley, not recordings.
- Gameplay ground is still **flat y=0**: vegetation sits on the visual NW
  hill, but player/car hill height and collision are not implemented; trees/
  props/water do not collide. Simplified foliage shards visible up close.
- **Icon car badge**: a real manufacturer's round badge (bonnet + wheel hub)
  and recognisable grille are visible in the confirmed icon — remove/replace
  before any public/commercial release, Play listing or ads. Map asset
  licences in CREDITS_AND_LICENCES.md also still block release.
- **Repo is still public and these Chapter 1 changes are NOT pushed.** No
  git repository exists in this local folder; nothing was pushed in this QA.

## Changed/new file groups a future push would need (not pushed)

Gameplay-required text: `index.html`, `src/main.js`, `src/style.css`,
`src/story.js`, `src/dialogue.js`, `src/audio.js`, `src/character.js`,
`tests/story.test.js`, `public/map/manifest.json`,
`public/audio/voice-manifest.json` (10 files), plus `QA_REPORT.md`.
Gameplay-required binary: `public/map/01_*.glb` … `12_*.glb` (12,
83,523,532 B; 00 and colliders unchanged), `public/models/characters/*.glb`
(6, 5,293,472 B), `public/audio/voice/*.mp3` (101, 7,602,486 B),
`public/audio/music/*.ogg` (5, 1,532,769 B), `public/audio/sfx/*.ogg` (21,
567,477 B), Android icon/splash PNGs under `android/app/src/main/res/`
(26, 7,493,160 B).
Source/QA (push if keeping rebuildability, not needed by the APK): text
`tools/map-fix/*` scripts+REPORT+grounding-log, `tools/character/*`
scripts/JSON/REPORT, `tools/audio/*` scripts+REPORT, `tools/story/REPORT.md`
(23 files, 1,855,001 B), `qa/chapter1-integration.mjs` + `.json`; binary
`tools/character/textures/*.png` (42) + `tools/audio/icon-master.png`
(43, 5,537,730 B), new `qa/*.png` (17, 8,792,679 B, incl. contact sheet).
Exclude: `dist/`, `node_modules/`, stale `android/app/src/main/assets/`
(CI `cap sync` regenerates it). CI already runs test+build+cap sync+APK, so
no workflow change is needed.

---

# Founder phone-playtest fixes (2026-12-14, local only, NOT pushed)

Backup before changes:
`~/workspace/goals/gta-style-pc-browser-story-mode-game/hidden_files/ryans-legacy-playtest-fixes/backup/`
Screenshots/logs: same folder `qa/` (contact-final/contact-2/contact-talk/contact-3).

- Conversations play themselves: walking/driving up auto-starts, no
  tap-per-line and no skip button, lines timed to voice end + reading floor,
  game-dt timed (pause-safe), letterbox + subtitles, closer 46-degree scene
  camera. Free-roam phone calls do not lock controls (verified while driving).
- Living conversation animation: per-line seeded gesture beats (open palms,
  point, chest, chop, one-hand, rest), character styles, speech micro-nods,
  weight/stance/foot shifts, listener nods/tilts/folded arms, eased joints.
  Procedural stylised rig — not motion capture, not exact GTA 6.
- House interior (`src/interior.js`): Ryan wakes in bed, sits, stands at the
  window on the phone, leaves through a fade; night sleep in the same bed,
  morning in the room, then outside. Verified in screenshots 01/02/03/21b/22.
- Solid world: spatial hash of building boxes + chunk-derived trees/palms/
  poles/props/instanced cars/cafe building, plus dynamic cars/people/traffic.
  Car collision substepped. Shoreline from the base island polygon (no walking
  or driving on sea). In-game tests: tree walk stopped 0.76 m from trunk centre,
  car stopped before trunk, parked car blocked walking.
- Other cars: all 48 named parked map cars (incl. 2 police) are genuinely
  drivable; driven car detaches from its chunk so streaming cannot delete it.
  Instanced scenery cars and moving traffic are solid but not drivable.
- Ambient life: 6 pedestrians + 4 traffic cars on collider-clear routes,
  culled, traffic brakes for Ryan, ambient clears staged scenes/fights/chase.
- Also fixed: dev fps/chunk HUD hidden, prompt truncation, route line + house
  pin on minimap, closer foot/car cameras, headlights only while driving,
  paused game renders once, enemy body separation, NPC ground height,
  Continue restaging missing cast, scene never hands back a moving car,
  door/engine/heavy-hit SFX wired, sleep arms, tighter scene trigger radii.
- QA: real-input headless playthrough (QA teleports between beats, accelerated
  dialogue; real keys into triggers, driving own + RL_car11_819, both fights,
  chase, sleep, ambush, end) — zero console/page/request errors. Separate
  real-timing conversation, interior, collision, shoreline, phone-driving runs,
  also zero errors. `npm test` 31/31, build passes, dist 100,907,889 bytes.
  City render sample ~879-1,095 calls / 1.03-1.13M triangles (SwiftShader);
  phone FPS of this build untested.
- Remaining: stylised low-poly (not GTA 6), no lip-sync/facial animation,
  traffic is two roads only, camera still footprint-based (carport roof /
  dense canopy can cover frame), fences/low decor and some unnamed small
  props not solid, no swimming/boats, house not free-roam enterable,
  voice not listened to here, licences/icon badge unchanged.
