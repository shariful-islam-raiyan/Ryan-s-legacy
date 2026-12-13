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
