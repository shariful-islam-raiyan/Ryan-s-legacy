import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { gaitCadence, punchCurve, hurtCurve } from './logic.js';

// Blender-built characters for Ryan's Legacy (tools/character/): smooth-shaded
// lofted bodies with painted textures, exported as GLBs with a named pivot
// hierarchy this file animates procedurally (no baked clips to retarget):
//   Root > Hips > Spine > Head / ShoulderL,R > Elbow > Wrist
//                > HipL,R > Knee > Ankle
// Model faces +Z, feet at y=0, Ryan ~1.82 m. buildCharacter()/buildNPC()
// return synchronously with a capsule stand-in already in the group; the GLB
// swaps in when it arrives, and if it never arrives the capsule human stays
// (same pivots, same animation) so the game cannot break on a missing model.
//
// animate({speed, dt, hitT, dodgeT, hurtT, turn, accel, time, pose})
//   speed m/s drives walk/run; hitT (punch thrown) / dodgeT / hurtT (flinch
//   from being hit) run 1 -> 0 over the action. turn = signed heading rate
//   rad/s (+ = turning left) and accel = m/s^2 along facing; both optional
//   and only add lean, so old callers keep working. With pose 'fight', hitT
//   means "this fighter was just hit" (story.js sets it on enemies), so it
//   plays the flinch, not a punch.
//   pose: undefined|'idle'|'phone'|'sit'|'sleep'|'fight'|'hurt'|'down'|
//         'talk'|'smoke'|'drive'  (a pose overrides locomotion)

const VARIANTS = ['ryan', 'mira', 'gang1', 'gang2', 'gang3', 'police'];
const NODES = ['Root', 'Hips', 'Spine', 'Head',
  ...['L', 'R'].flatMap(s => [`Shoulder${s}`, `Elbow${s}`, `Wrist${s}`, `Hip${s}`, `Knee${s}`, `Ankle${s}`])];

function modelUrl(name) {
  const base = import.meta.env?.BASE_URL;
  if (base) return `${base.replace(/\/?$/, '/')}models/characters/${name}.glb`;
  // standalone QA only; spelled out so Vite does not also bundle public/ as assets
  return new URL(['..', 'public', 'models', 'characters', name + '.glb'].join('/'), import.meta.url).href;
}

const templates = new Map(), resolved = new Map();
function loadTemplate(name) {
  if (!templates.has(name)) {
    templates.set(name, new GLTFLoader().loadAsync(modelUrl(name))
      .then(g => {
        g.scene.traverse(o => {
          if (!o.isMesh) return;
          o.castShadow = !/^(Nose|Ear|Strand|Lace|Finger|Thumb|Fringe|Necklace)/.test(o.name); o.receiveShadow = false;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) { if (!m) continue; if (m.map) m.map.anisotropy = 4;
            // Env sheen by surface (pass 7): skin/hair/eyes catch the sky,
            // cloth stays matte; default env intensity washed faces flat.
            if ('envMapIntensity' in m) m.envMapIntensity =
              /eyewhite|iris|pupil/.test(m.name) ? 0.9 : /gold/.test(m.name) ? 1.0
              : /hair/.test(m.name) ? 0.55 : /skin|face/.test(m.name) ? 0.38
              : /shoe|dark/.test(m.name) ? 0.5 : 0.22; }
        });
        resolved.set(name, g.scene);
        return g.scene;
      })
      .catch(err => { console.warn(`[character] ${name}.glb failed, keeping capsule fallback`, err); return null; }));
  }
  return templates.get(name);
}
/** Resolves (never rejects) when every character GLB has loaded or failed. */
export const CHARACTERS_READY = Promise.all(VARIANTS.map(loadTemplate))
  .then(loaded => Object.fromEntries(VARIANTS.map((n, i) => [n, !!loaded[i]])));

const mat = (c, r = 0.85) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: 0 });
const FALLBACK_COLORS = {
  ryan: [0x96644a, 0xd2c8b6, 0x2c4664, 0x17120f], mira: [0xbd8663, 0x232329, 0x1e1e24, 0x5c2d1e],
  gang1: [0x7e5138, 0x3a363d, 0x252a33, 0x120e0c], gang2: [0x8d5c40, 0x6e2430, 0x3c4148, 0x17110d],
  gang3: [0x754a33, 0x4a4d38, 0x2a3444, 0x100c0a], police: [0x8a5a3e, 0x24406b, 0x1d2c48, 0x14100d],
};

/** Capsule human on the exact GLB pivots — loading stand-in and failure fallback. */
function buildCapsuleHuman(name) {
  const [skinC, topC, pantsC, hairC] = FALLBACK_COLORS[name] || FALLBACK_COLORS.ryan;
  const skin = mat(skinC, .65), top = mat(topC), pants = mat(pantsC), hair = mat(hairC, .6);
  const nodes = {};
  const node = (n, parent, x, y, z = 0) => {
    const g = new THREE.Group(); g.name = n; g.position.set(x, y, z);
    if (parent) parent.add(g); nodes[n] = g; return g;
  };
  const capsule = (parent, r, len, m, x = 0, y = 0, z = 0, sz = 1) => {
    const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(r, Math.max(.01, len), 5, 12), m);
    mesh.position.set(x, y, z); mesh.scale.z = sz; mesh.castShadow = true; parent.add(mesh); return mesh;
  };
  const root = node('Root', null, 0, 0);
  const hips = node('Hips', root, 0, .96);
  capsule(hips, .155, .07, pants, 0, .01, 0, .74).scale.x = 1.12;
  const spine = node('Spine', hips, 0, .10);
  const chest = capsule(spine, .175, .26, top, 0, .20, 0, .68); chest.scale.x = 1.14;
  const head = node('Head', spine, 0, .44);
  capsule(head, .052, .05, skin, 0, .03);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(.098, 20, 16), skin);
  skull.position.y = .19; skull.scale.set(.92, 1.22, 1.02); skull.castShadow = true; head.add(skull);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(.103, 20, 12, 0, Math.PI * 2, 0, Math.PI * .62), hair);
  cap.position.set(0, .20, -.012); cap.scale.set(.94, 1.18, 1.04); head.add(cap);
  if (name === 'ryan') {
    const bun = new THREE.Mesh(new THREE.SphereGeometry(.052, 14, 10), hair);
    bun.position.set(0, .355, -.055); head.add(bun);
  }
  for (const [side, s] of [['L', 1], ['R', -1]]) {
    const sh = node(`Shoulder${side}`, spine, .198 * s, .395);
    capsule(sh, .066, .19, top, 0, -.15);
    const el = node(`Elbow${side}`, sh, 0, -.30, .004);
    capsule(el, .050, .17, skin, 0, -.135);
    const wr = node(`Wrist${side}`, el, 0, -.267, .006);
    capsule(wr, .034, .09, skin, 0, -.075, .004, 1.25).scale.x = .55;
    const hip = node(`Hip${side}`, hips, .096 * s, -.015);
    capsule(hip, .086, .28, pants, 0, -.22, 0, 1.08);
    const knee = node(`Knee${side}`, hip, 0, -.44, .004);
    capsule(knee, .056, .29, pants, 0, -.21, -.004, 1.08);
    const ank = node(`Ankle${side}`, knee, 0, -.41, -.010);
    const shoe = capsule(ank, .052, .13, mat(0x1b1713, .5), 0, -.055, .045);
    shoe.rotation.x = Math.PI / 2; shoe.scale.set(.95, 1, .72);
  }
  return root;
}

// Contact blob shadows (pass 6): NPCs had none, so on Low (no shadow map)
// Mira/gang/police floated while Ryan was grounded. One shared radial
// texture/material; main.js toggles them off on Medium via setContactShadows.
const contactBlobs = [];
let contactBlobMat = null;
export function setContactShadows(on) { for (const b of contactBlobs) b.visible = on; }
function contactBlob() {
  if (!contactBlobMat) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const g = cv.getContext('2d');
    const grad = g.createRadialGradient(64, 64, 6, 64, 64, 62);
    grad.addColorStop(0, 'rgba(8,14,10,0.80)'); grad.addColorStop(0.62, 'rgba(8,14,10,0.42)');
    grad.addColorStop(1, 'rgba(8,14,10,0)');
    g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
    contactBlobMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv),
      transparent: true, opacity: 0.62, depthWrite: false });
  }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 1.05), contactBlobMat);
  m.rotation.x = -Math.PI / 2; m.position.y = 0.06; m.renderOrder = 2;
  contactBlobs.push(m);
  return m;
}
function makeCharacter(name, withBlob = true) {
  const group = new THREE.Group();
  group.name = `character-${name}`;
  if (withBlob) group.add(contactBlob());
  let rig = {}, base = {}, model = buildCapsuleHuman(name);
  group.add(model);
  const bind = (rootObj) => {
    rig = {}; base = {};
    rootObj.traverse(o => { if (NODES.includes(o.name) && !rig[o.name]) rig[o.name] = o; });
    if (!rig.Root) rig.Root = rootObj;
    for (const [n, o] of Object.entries(rig)) base[n] = o.position.clone();
  };
  bind(model);
  let loaded = false;
  if (resolved.has(name)) {           // already in memory: no stand-in frame at all
    group.remove(model); model = resolved.get(name).clone(true);
    group.add(model); bind(model); loaded = true; group.userData.modelLoaded = true;
  }
  loadTemplate(name).then(tpl => {
    if (loaded) return;
    if (!tpl) return;
    const fresh = tpl.clone(true);
    group.remove(model); model = fresh; group.add(fresh); bind(fresh); loaded = true;
    group.userData.modelLoaded = true;
    if (lastArgs) animate(lastArgs);
  });

  let phase = 0, blend = 0, lastArgs = null, poseSmooth = null;
  const R = (n, x = 0, y = 0, z = 0) => rig[n]?.rotation.set(x, y, z);

  function reset() {
    for (const n of NODES) {
      if (!rig[n]) continue;
      rig[n].rotation.set(0, 0, 0);
      if (base[n]) rig[n].position.copy(base[n]);
    }
    // relaxed stance: arms hang clear of the torso, slight elbow bend
    R('ShoulderL', 0, 0, .115); R('ShoulderR', 0, 0, -.115);
    R('ElbowL', -.14); R('ElbowR', -.14);
  }

  function idle(time, amt = 1) {
    // Breathing (~15/min) plus a slow weight shift hip to hip: standing
    // still should never look frozen, but nothing here is big enough to
    // read as fidgeting in dialogue framing.
    const b = Math.sin(time * 1.55);
    const sway = Math.sin(time * .23);
    rig.Spine.rotation.x += b * .014 * amt;
    rig.Spine.rotation.z += sway * .018 * amt;
    rig.Hips.position.x += sway * .014 * amt;
    rig.Hips.rotation.z += sway * .022 * amt;
    rig.Head.rotation.y += Math.sin(time * .37) * .10 * amt;
    rig.Head.rotation.x += Math.sin(time * .53 + 1) * .035 * amt;
    rig.Head.rotation.z -= sway * .014 * amt;          // head stays level
    rig.ShoulderL.rotation.x += b * .020 * amt;
    rig.ShoulderR.rotation.x -= b * .016 * amt;
    rig.ShoulderL.rotation.z += b * .012 * amt;         // shoulders rise on inhale
    rig.ShoulderR.rotation.z -= b * .012 * amt;
    rig.ElbowL.rotation.x += b * .015 * amt;
    rig.ElbowR.rotation.x += b * .015 * amt;
    rig.Hips.position.y += b * .004 * amt;
  }

  function locomotion(speed, dt, time, turn = 0, accel = 0) {
    const target = Math.min(1, Math.abs(speed) / 2.0);
    // Blend in fast when stepping off, out a little slower when stopping so
    // the last stride settles instead of snapping to the idle stance.
    blend += (target - blend) * Math.min(1, dt * (target > blend ? 10 : 7));
    if (blend < .015 && !speed) { idle(time); return; }
    const run = Math.max(0, Math.min(1, (Math.abs(speed) - 2.4) / 3.6));
    // Phase from real cadence (steps/s): stride lengthens walk -> run, and
    // because foot speed now ramps, feet neither march in place at start
    // nor skate while stopping.
    phase += dt * Math.PI * gaitCadence(speed) * Math.sqrt(Math.max(0, blend));
    const s = Math.sin(phase), c = Math.cos(phase);
    const swing = (.50 + run * .44) * blend;
    for (const [side, d] of [['L', 1], ['R', -1]]) {
      const ph = d * s, phc = d * c;
      rig[`Hip${side}`].rotation.x = -ph * swing;                       // -x = leg forward
      rig[`Knee${side}`].rotation.x = (Math.max(0, -phc) * (.78 + run * 1.10) + Math.max(0, ph) * .12) * blend + .04;
      rig[`Ankle${side}`].rotation.x = (ph * .35 + Math.max(0, phc) * .32) * blend - run * .1 * blend;
      // Arms counter-swing against the same-side leg; elbows pump harder
      // the faster he goes, hands drift slightly across the body at a run,
      // wrists lag the swing a fraction behind the forearm.
      rig[`Shoulder${side}`].rotation.x = ph * swing * (.66 + run * .34);
      rig[`Shoulder${side}`].rotation.y = -d * run * .16 * blend;
      rig[`Shoulder${side}`].rotation.z = d * (.115 + run * .06 * blend);
      rig[`Elbow${side}`].rotation.x = -.14 - (run * 1.08 + .20 + Math.max(0, -ph) * (.18 + run * .30)) * blend;
      rig[`Wrist${side}`].rotation.x = Math.sin(phase * d - .7) * (.10 + run * .16) * blend;
    }
    rig.Hips.rotation.y = -s * .07 * blend;
    rig.Hips.rotation.z = c * .05 * blend;
    rig.Hips.position.x += s * .020 * blend;            // weight over stance foot
    // Two rises per stride (passing positions), deeper crouch at a run.
    rig.Hips.position.y += ((0.5 - 0.5 * Math.cos(2 * phase)) * (.020 + run * .048) - .012 - run * .030) * blend;
    rig.Spine.rotation.y = s * .11 * blend;             // shoulders counter hips
    // Forward lean: steady-state run lean plus extra when accelerating,
    // sitting back a touch when braking to a stop.
    const accelLean = Math.max(-.05, Math.min(.07, accel * .011)) * blend;
    rig.Spine.rotation.x = (run * .19 + .03) * blend + accelLean;
    rig.Head.rotation.x = -run * .12 * blend - accelLean * .5;
    // Lean into a turn and look slightly into it; head counter-rolls so the
    // horizon stays readable.
    const lean = Math.max(-1, Math.min(1, turn / 3.2)) * blend;
    rig.Hips.rotation.z -= lean * .06;
    rig.Spine.rotation.z -= lean * .10;
    rig.Head.rotation.z += lean * .07;
    rig.Head.rotation.y += lean * .16;
    if (blend < .6) idle(time, 1 - blend);
  }


  // ---- Living conversation (founder 2026-12-14: hands, feet, whole body
  // move while talking, like a real scene — not stiff statues). Procedural
  // gesture beats: every ~1 s the speaker eases into a new hand/arm pose
  // chosen by line seed + character style (open palms, point, chest, chop,
  // one-hand explain, rest), holds it with micro-motion, nods on speech
  // emphasis, shifts weight hip to hip and re-plants feet every few beats.
  // Listeners nod, tilt, breathe and shift too. Honest ceiling: this is a
  // code rig, stylised — not motion capture.
  const hash = (a, b = 0) => { const v = Math.sin(a * 127.1 + b * 311.7 + 74.7) * 43758.5453; return v - Math.floor(v); };
  const smooth = (t) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
  const STYLE = { ryan: { amp: .72, both: .25, point: .12 }, mira: { amp: 1.05, both: .62, point: .08 },
    police: { amp: .8, both: .4, point: .3 } };
  const styleOf = () => STYLE[name] || { amp: 1.0, both: .38, point: .42 }; // gang: bigger, points
  function gestureBeat(seed, beat, energy) {
    const st = styleOf(), h = hash(seed, beat), h2 = hash(seed + 9, beat), h3 = hash(seed + 27, beat);
    const a = st.amp * energy;
    // Resting talk stance every beat starts from.
    const g = { sLx: -.14, sLz: .16, eL: -.42, sRx: -.2, sRz: -.18, eR: -.55,
      wL: 0, wR: 0, spineX: .05, spineY: 0, headY: 0, headZ: 0 };
    if (h < st.point * energy) {            // point at the other person
      g.sRx = -1.18 * a; g.eR = -.12; g.sRz = -.06; g.spineY = -.14; g.spineX = .1;
      g.sLx = .12; g.eL = -.3;
    } else if (h < st.point * energy + st.both) { // open palms, explaining
      g.sLx = -.58 * a - h2 * .18; g.sRx = -.52 * a - h3 * .2;
      g.sLz = .38 + h2 * .16; g.sRz = -.38 - h3 * .16;
      g.eL = -.72 - h3 * .35; g.eR = -.78 - h2 * .35; g.wL = -.3; g.wR = -.3; g.spineX = .07;
    } else if (h < .82) {                   // one-hand explain / chop
      const right = h2 > .32;
      if (right) { g.sRx = -.62 * a - h3 * .3; g.eR = -.55 - h2 * .7; g.sRz = -.24; g.wR = -.35 + h3 * .4; g.spineY = -.08; }
      else { g.sLx = -.6 * a - h3 * .28; g.eL = -.6 - h2 * .65; g.sLz = .26; g.wL = -.3; g.spineY = .08; }
    } else if (h < .92) {                   // hand to chest: "me / mine"
      g.sRx = -.42; g.eR = -1.95; g.sRz = .1; g.spineX = .09; g.headZ = .06;
    } else {                                // beat of rest, arms settle
      g.sLx = -.04; g.sRx = -.06; g.eL = -.22; g.eR = -.26; g.spineX = .02;
    }
    g.headY = (h2 - .5) * .3;
    g.headZ += (h3 - .5) * .12;
    // Stance re-plants every three beats: weight leg, free knee, foot angle.
    const sb = Math.floor(beat / 3), sh = hash(seed + 51, sb);
    g.hipsX = (sh - .5) * .075; g.hipsZ = (hash(seed + 63, sb) - .5) * .05;
    g.hipL = sh > .5 ? -.1 : .07; g.hipR = sh > .5 ? .08 : -.11;
    g.kneeL = sh > .5 ? .2 : .06; g.kneeR = sh > .5 ? .05 : .22;
    g.hipsY = -.012 - hash(seed + 71, sb) * .014;
    return g;
  }
  function conversation(talk, time, speaking) {
    const seed = talk?.seed ?? 3, energy = talk?.energy ?? .85;
    const lt = talk?.lineT ?? time;
    idle(time, .75); // breathing under everything
    const beatLen = speaking ? 1.05 : 1.7;
    const beat = Math.floor(lt / beatLen), frac = (lt - beat * beatLen) / beatLen;
    const k = smooth(frac / .42); // ease in, then hold with micro-motion
    const A = gestureBeat(seed, beat - 1, speaking ? energy : .32);
    const B = gestureBeat(seed, beat, speaking ? energy : .32);
    const g = {};
    for (const key of Object.keys(B)) g[key] = A[key] + (B[key] - A[key]) * k;
    if (!speaking) { // listeners shift and nod; they do not gesture at people
      g.sLx = -.08; g.sRx = -.1; g.sLz = .17; g.sRz = -.17; g.eL = -.34; g.eR = -.38;
      g.wL = 0; g.wR = 0; g.spineY *= .4;
    }
    // Speech micro-motion: hands and head ride the voice, irregularly.
    const emph = speaking
      ? (Math.sin(lt * 7.3 + seed) * .5 + Math.sin(lt * 11.7 + seed * 2) * .3 + Math.sin(lt * 3.1) * .45)
      : 0;
    rig.ShoulderL.rotation.set(g.sLx + emph * .035, 0, g.sLz);
    rig.ShoulderR.rotation.set(g.sRx - emph * .04, 0, g.sRz);
    rig.ElbowL.rotation.x = g.eL + emph * .06;
    rig.ElbowR.rotation.x = g.eR - emph * .07;
    if (rig.WristL) rig.WristL.rotation.x = g.wL + emph * .09;
    if (rig.WristR) rig.WristR.rotation.x = g.wR - emph * .1;
    rig.Spine.rotation.x += g.spineX + emph * .018;
    rig.Spine.rotation.y += g.spineY;
    rig.Hips.position.x += g.hipsX; rig.Hips.position.z += g.hipsZ; rig.Hips.position.y += g.hipsY;
    rig.Hips.rotation.z += g.hipsX * .55; rig.Hips.rotation.y += g.spineY * .35;
    rig.HipL.rotation.x = g.hipL; rig.HipR.rotation.x = g.hipR;
    rig.HipL.rotation.z = .07; rig.HipR.rotation.z = -.07;
    rig.KneeL.rotation.x = g.kneeL; rig.KneeR.rotation.x = g.kneeR;
    rig.AnkleL.rotation.x = -g.hipL * .6 - g.kneeL * .3;
    rig.AnkleR.rotation.x = -g.hipR * .6 - g.kneeR * .3;
    // Occasional foot tap while making a point.
    if (speaking && hash(seed + 83, beat) > .72)
      rig.AnkleR.rotation.x += Math.max(0, Math.sin(lt * 9)) * .16;
    if (speaking) {
      rig.Head.rotation.x += .04 + emph * .055 + Math.sin(lt * 2.2 + seed) * .03; // nods on emphasis
      rig.Head.rotation.y += g.headY * .7;
      rig.Head.rotation.z += g.headZ;
    } else {
      // Listener: eyes on the speaker, nods when a point lands, small tilts.
      const nod = hash(seed + 97, beat) > .42 ? Math.sin(Math.min(1, frac * 1.6) * Math.PI) * .13 : 0;
      rig.Head.rotation.x += .03 + nod;
      rig.Head.rotation.y *= .25; // stop idle looking around; face them
      rig.Head.rotation.z += g.headZ * 1.4;
      if (hash(seed + 103, beat) > .78) { // arms fold for a beat, then release
        rig.ShoulderL.rotation.set(-.34, .5, .1); rig.ElbowL.rotation.x = -1.85;
        rig.ShoulderR.rotation.set(-.3, -.5, -.1); rig.ElbowR.rotation.x = -1.8;
      }
    }
  }

  function applyPose(pose, time, hitT, talk) {
    const t = time;
    switch (pose) {
      case 'idle': idle(t); break;
      case 'talk': conversation(talk, t, true); break;
      case 'listen': conversation(talk, t, false); break;
      case 'phone': {  // right hand to the ear, head tilted into it
        idle(t, .5);
        R('ShoulderR', -.18, 0, -.62); R('ElbowR', -2.42); R('WristR', -.2);
        rig.Head.rotation.z = -.13; rig.Head.rotation.x += .08;
        rig.ShoulderL.rotation.x = Math.sin(t * 1.3) * .07;
        if (talk) { // free hand talks too, feet shift under the call
          const lt = talk.lineT ?? t, beat = Math.floor(lt / 1.1);
          const k = smooth(((lt - beat * 1.1) / 1.1) / .42);
          const A = gestureBeat(talk.seed ?? 3, beat - 1, .8), B = gestureBeat(talk.seed ?? 3, beat, .8);
          rig.ShoulderL.rotation.x = A.sLx + (B.sLx - A.sLx) * k;
          rig.ElbowL.rotation.x = A.eL + (B.eL - A.eL) * k;
          rig.Hips.position.x += A.hipsX + (B.hipsX - A.hipsX) * k;
          rig.HipL.rotation.x = B.hipL; rig.HipR.rotation.x = B.hipR;
          rig.KneeL.rotation.x = B.kneeL; rig.KneeR.rotation.x = B.kneeR;
          rig.Head.rotation.x += Math.sin(lt * 6.1) * .035;
        }
        break;
      }
      case 'smoke': {  // cigarette hand rises to the mouth, drops, head tips back on the exhale
        idle(t, .6);
        const k = Math.pow(Math.max(0, Math.sin(t * .62)), 2.2);
        R('ShoulderR', -.12 - k * .30, 0, -.14 - k * .18);
        R('ElbowR', -.55 - k * 1.72); R('WristR', -k * .35);
        rig.Head.rotation.x += k * .10 - Math.max(0, Math.sin(t * .62 - 1.1)) * .12;
        rig.Head.rotation.y = Math.sin(t * .3) * .18;
        rig.Spine.rotation.x += .04;
        break;
      }
      case 'sit': case 'drive': {
        rig.Hips.position.y -= .455; rig.Hips.position.z -= .04;
        for (const [side, d] of [['L', 1], ['R', -1]]) {
          rig[`Hip${side}`].rotation.set(-1.48, 0, d * .07);
          rig[`Knee${side}`].rotation.x = 1.42;
          rig[`Ankle${side}`].rotation.x = .06;
        }
        rig.Spine.rotation.x = .07 + Math.sin(t * 1.5) * .012;
        if (pose === 'drive') {  // both hands up on the wheel
          for (const [side, d] of [['L', 1], ['R', -1]]) {
            rig[`Shoulder${side}`].rotation.set(-.92, 0, d * .30);
            rig[`Elbow${side}`].rotation.x = -.38;
          }
          rig.Head.rotation.y = Math.sin(t * .45) * .16;
        } else {
          rig.ShoulderL.rotation.x = -.30; rig.ElbowL.rotation.x = -.42;
          rig.ShoulderR.rotation.x = -.26; rig.ElbowR.rotation.x = -.50;
          rig.Head.rotation.y = Math.sin(t * .4) * .12;
        }
        break;
      }
      case 'fight': {  // bladed guard, bouncing; hitT throws the cross
        const b = Math.abs(Math.sin(t * 5.2));
        rig.Hips.position.y -= .115 - b * .030;
        rig.Hips.rotation.y = -.42;
        rig.Spine.rotation.set(.16, -.18, 0);
        rig.Head.rotation.set(.10, .48, 0);            // chin down, eyes on the opponent
        rig.HipL.rotation.set(-.38, 0, .10); rig.KneeL.rotation.x = .52; rig.AnkleL.rotation.x = -.12;
        rig.HipR.rotation.set(.34, 0, -.12); rig.KneeR.rotation.x = .40; rig.AnkleR.rotation.x = .28;
        rig.ShoulderL.rotation.set(-.78, 0, .22); rig.ElbowL.rotation.x = -2.05;   // lead guard
        rig.ShoulderR.rotation.set(-.52, 0, -.26); rig.ElbowR.rotation.x = -2.25;  // rear hand at chin
        break;
      }
      case 'hurt': {
        const k = .75 + Math.sin(t * 2.4) * .12;
        rig.Hips.position.y -= .09 * k;
        rig.Spine.rotation.set(.34 * k, .14, .08);
        rig.Head.rotation.set(.22, -.1, .06);
        rig.ShoulderL.rotation.set(-.35, 0, .10); rig.ElbowL.rotation.x = -1.55;   // clutching ribs
        rig.ShoulderR.rotation.set(.18, 0, -.30); rig.ElbowR.rotation.x = -.35;
        rig.HipL.rotation.x = -.16; rig.KneeL.rotation.x = .30;
        rig.HipR.rotation.x = .12; rig.KneeR.rotation.x = .22;
        break;
      }
      case 'down': case 'sleep': {
        const sleep = pose === 'sleep';
        rig.Root.rotation.x = -Math.PI / 2 + (sleep ? 0 : .04);   // on the back, head away from -Z
        rig.Root.position.y = .13;
        rig.Head.rotation.y = sleep ? .35 : .55;
        rig.ShoulderL.rotation.set(sleep ? .06 : .35, 0, sleep ? .2 : .72);
        rig.ElbowL.rotation.x = sleep ? -.18 : -.25;
        rig.ShoulderR.rotation.set(sleep ? .04 : -.2, 0, sleep ? -.18 : -.58);
        rig.ElbowR.rotation.x = sleep ? -.28 : -.55;
        rig.HipL.rotation.z = .07; rig.KneeL.rotation.x = sleep ? .16 : .30;
        rig.HipR.rotation.z = -.05; rig.KneeR.rotation.x = sleep ? .08 : .10;
        if (sleep) rig.Spine.rotation.x = Math.sin(t * 1.1) * .022;  // slow breathing
        break;
      }
      default: idle(t);
    }
  }

  function animate(args = {}) {
    lastArgs = args;
    const { speed = 0, dt = 0.016, hitT = 0, dodgeT = 0, hurtT = 0,
      strikeT = 0, turn = 0, accel = 0, time = 0, pose, talk } = args;
    if (!rig.Hips) return;
    reset();
    if (pose) { blend = 0; applyPose(pose, time, hitT, talk);
      // Conversation poses ease between lines instead of snapping: damp
      // every joint toward this frame's target at ~9/s.
      if (pose === 'talk' || pose === 'listen' || pose === 'idle' || pose === 'phone') {
        const f = 1 - Math.exp(-9 * Math.min(dt || .016, .05));
        poseSmooth = poseSmooth || {};
        for (const n of NODES) { if (!rig[n]) continue;
          const cur = { r: rig[n].rotation.toArray().slice(0, 3), p: rig[n].position.toArray() };
          const prev = poseSmooth[n];
          if (prev) {
            rig[n].rotation.set(...cur.r.map((v, i) => prev.r[i] + (v - prev.r[i]) * f));
            rig[n].position.set(...cur.p.map((v, i) => prev.p[i] + (v - prev.p[i]) * f));
          }
          poseSmooth[n] = { r: rig[n].rotation.toArray().slice(0, 3), p: rig[n].position.toArray() };
        }
      } else poseSmooth = null;
    } else { poseSmooth = null; locomotion(speed, dt, time, turn, accel); }

    // story.js marks a struck enemy with hitT while his pose is 'fight';
    // that is a flinch, not a punch. Ryan throws with no fight pose.
    const flinchT = hurtT > 0 ? hurtT : (pose === 'fight' && !strikeT ? hitT : 0);
    // strikeT is an enemy's committed swing (story attackT): he punches
    // from the fight guard, where hitT alone would mean "was hit".
    const punchT = strikeT > 0 ? strikeT : hitT;
    if (punchT > 0 && (pose !== 'fight' || strikeT > 0) && pose !== 'down' && pose !== 'sleep') {
      // Right cross: short coil, snap out with the hips, hold a beat at
      // full extension, recover (timing curve unit-tested in logic.js).
      const { wind, k } = punchCurve(1 - punchT);
      rig.Hips.rotation.y += wind * -.30 + k * .50;
      rig.Spine.rotation.y += wind * -.36 + k * .58;
      rig.Spine.rotation.x += wind * -.04 + k * .15;
      rig.ShoulderR.rotation.x = -.55 + wind * .48 - k * 1.08;
      rig.ShoulderR.rotation.y = k * .22;               // fist rolls over
      rig.ShoulderR.rotation.z = -.22 + k * .10;
      rig.ElbowR.rotation.x = -2.1 + k * 1.98;          // guard -> full extension
      rig.WristR.rotation.x = -k * .12;
      rig.ShoulderL.rotation.x = -.75 - k * .12; rig.ElbowL.rotation.x = -2.0;  // lead stays home
      rig.Head.rotation.y += wind * .14 + k * -.22;
      rig.Hips.position.y -= wind * .025 + k * .05;
      rig.Hips.position.z += k * .14;                   // step-in weight
      rig.AnkleR.rotation.x += k * .35;                 // rear heel drives
    }
    if (flinchT > 0 && pose !== 'down' && pose !== 'sleep') {
      // Being hit: head snaps, torso folds around the blow, arms come up,
      // weight staggers back, knees give — then it settles.
      const k = hurtCurve(1 - flinchT);
      rig.Spine.rotation.x += k * .30;
      rig.Spine.rotation.y += k * .22;
      rig.Spine.rotation.z += k * .10;
      rig.Head.rotation.x += k * .34;
      rig.Head.rotation.y += k * -.28;
      rig.ShoulderL.rotation.x -= k * .55; rig.ElbowL.rotation.x -= k * .85;
      rig.ShoulderR.rotation.x -= k * .35; rig.ElbowR.rotation.x -= k * .65;
      rig.ShoulderL.rotation.z += k * .22; rig.ShoulderR.rotation.z -= k * .18;
      rig.Hips.position.y -= k * .07;
      rig.Hips.position.z -= k * .09;
      rig.KneeL.rotation.x += k * .38; rig.KneeR.rotation.x += k * .28;
      rig.HipL.rotation.x -= k * .14; rig.HipR.rotation.x += k * .10;
    }
    if (dodgeT > 0 && pose !== 'down' && pose !== 'sleep') {
      // Dip, hop sideways-forward, land soft: crouch peaks before lift.
      const u = 1 - dodgeT;
      const k = Math.sin(u * Math.PI);
      const dip = Math.sin(Math.min(1, u / .35) * Math.PI) * (u < .55 ? 1 : .35);
      rig.Hips.position.y += k * .15 - dip * .06;
      rig.Spine.rotation.x += k * .40;
      rig.Spine.rotation.z += k * .20;
      rig.Head.rotation.x += k * .18;                   // chin tucked
      rig.KneeL.rotation.x += dip * .80; rig.KneeR.rotation.x += dip * .55;
      rig.HipL.rotation.x -= k * .45; rig.HipR.rotation.x += k * .25;
      rig.ShoulderL.rotation.z += k * .5; rig.ShoulderR.rotation.z -= k * .35;
      rig.ShoulderL.rotation.x += k * .35; rig.ShoulderR.rotation.x -= k * .30;
    }
  }
  animate({});
  return { group, animate, get loaded() { return loaded; } };
}

export function buildCharacter() { return makeCharacter('ryan', false); } // main.js gives Ryan a directional blob
export function buildNPC(variant = 'gang1') {
  return makeCharacter(VARIANTS.includes(variant) && variant !== 'ryan' ? variant : 'gang1');
}
export function buildFallbackCar() {
  const g = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color: 0x24455f, roughness: 0.35, metalness: 0.4 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x10161c, roughness: 0.15, metalness: 0.2 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.55, 4.4), paint);
  body.position.y = 0.55; body.castShadow = true; g.add(body);
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.5, 2.2), glass);
  cabin.position.set(0, 1.05, -0.15); cabin.castShadow = true; g.add(cabin);
  const wheelG = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 16);
  const wheelM = mat(0x141414, 0.95);
  const hubM = mat(0x9aa2a8, 0.4);
  // Steer pivot > spin group > tyre, so the front wheels can both turn with
  // the steering and roll with speed. (The real car GLB has no separate
  // wheel nodes, so only this stand-in can do it — see QA_REPORT.md.)
  const spinners = [], steerPivots = [];
  for (const [x, z] of [[-0.85, 1.45], [0.85, 1.45], [-0.85, -1.45], [0.85, -1.45]]) {
    const pivot = new THREE.Group(); pivot.position.set(x, 0.34, z); g.add(pivot);
    const spin = new THREE.Group(); pivot.add(spin);
    const w = new THREE.Mesh(wheelG, wheelM);
    w.rotation.z = Math.PI / 2; spin.add(w);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.26, 10), hubM);
    hub.rotation.z = Math.PI / 2; spin.add(hub);
    spinners.push(spin);
    if (z > 0) steerPivots.push(pivot);
  }
  g.userData.spinWheels = (speed, steer, dt) => {
    for (const s of spinners) s.rotation.x += (speed / 0.34) * dt;
    // steer +1 = right; facing +Z, right is -X, so yaw decreases.
    for (const p of steerPivots) p.rotation.y = -steer * 0.42;
  };
  const lightM = new THREE.MeshStandardMaterial({ color: 0xfff2c4, emissive: 0x665522 });
  for (const x of [-0.62, 0.62]) {
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.05), lightM);
    l.position.set(x, 0.66, 2.21); g.add(l);
  }
  return g; // nose = +Z
}
