# Ryan's Legacy — mobile test build

An original open-world story game for Android, built with Three.js, Vite and
Capacitor. Ryan lives in a hidden house in the jungle at the edge of an
island city; his friend Mira runs a cafe in town. This repository is private
while asset licences are being confirmed (see `CREDITS_AND_LICENCES.md`).

## What this build is — and is not

This is the **first phone test build**, made to answer one question: does the
real island map run smoothly on a real phone?

Included:

- The real island map in a mobile-light copy (same layout, smaller textures,
  lower-poly geometry, only nearby areas loaded while you move).
- Third-person walking and running with a touch joystick, camera follow and
  touch look.
- Ryan's car at his house: get in, drive with steering buttons, GAS, BRAKE
  (brake, then reverse) and handbrake.
- A few contextual buttons whose job changes by place, with on-screen prompts.
- Minimap with a marker and distance to Mira's Cafe, speedometer, FPS counter
  for testing, pause menu, Low/Medium quality.
- Fully offline: everything is bundled in the app, and the app asks for no
  internet permission.

Not in this build yet: story and missions, other characters or traffic,
sound, a final character model (the current one is temporary), and saving.
Phone performance is untested until this APK is tried on a real device —
the city around the cafe is the heaviest area, so test there first.

## Get the APK (GitHub Actions)

1. Open this repository on GitHub and go to the **Actions** tab.
2. Open the latest **Build Android debug APK** run (it runs on every push to
   `main`, or start one yourself with **Run workflow**).
3. When it finishes green, download the **ryans-legacy-debug-apk** artifact
   at the bottom of the run page and unzip it.
4. Copy `app-debug.apk` to the phone and install it. Android will warn that
   it is from outside the Play Store; allow the install for this test build.

This is a debug APK for testing, not a store release.

## Build it yourself

Requirements: Node.js 24+, Java 21, Android SDK platform 37.

```bash
npm ci
npm test
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
```

The APK appears at `android/app/build/outputs/apk/debug/app-debug.apk`.
To try the game in a browser instead: `npm run dev`.

## Project layout

- `src/` — game code (Three.js), `tests/` — logic tests.
- `public/map/`, `public/models/` — bundled map chunks, colliders and car.
- `android/` — Capacitor Android project (landscape, app id
  `app.ryanslegacy.game`).
- `ASSET_REPORT.md`, `QA_REPORT.md` — how the map was reduced for mobile and
  what was actually tested. `CREDITS_AND_LICENCES.md` — asset credits and
  licence status; keep the repository private until the unknown licences
  there are confirmed or the assets replaced.
