import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import './style.css';
import {
  clamp, lerp, forward, lerpAngle, joystickVector, footStep, dampFactor,
  resolveCollisions, clampToBounds, selectChunks, boundsDistance,
  carStep, forwardAxisOffset, groundHeight, groundGradient, slopeAlong,
  buildColliderIndex, queryColliders, resolveSolid, isLand,
} from './logic.js';
import * as characterModule from './character.js';
import { createStory } from './story.js';
import { createAmbient } from './ambient.js';
const { buildCharacter, buildFallbackCar } = characterModule;

// Ryan's Legacy — Chapter 1 story mode + free roam (src/story.js).
// Walk / run / drive around the real island; missions, dialogue, NPCs,
// fights and the chase live in story.js. Controls follow CONTROLS.md.

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const BASE = (import.meta.env.BASE_URL || './').replace(/\/?$/, '/');
const assetUrl = (p) => BASE + String(p).replace(/^\.?\//, '');
// Manifest files are public-root relative ("map/x.glb", "models/y.glb");
// tolerate a bare filename too.
const manifestUrl = (f, dir = 'map') => assetUrl(String(f).includes('/') ? f : `${dir}/${f}`);

const QUALITY = {
  // Radii are BOUNDS distances, tuned against the real manifest: chunk
  // bounds overlap and chunks are 160-526k tris, so 170 m would hold 9
  // chunks / ~2.9M tris mid-island. 85 m holds 1-4; Medium trades fps for view.
  // Fog starts before the load radius bites so a streaming chunk fades in
  // through haze instead of popping in fully lit. Low = no shadow map (blob
  // contact shadows under Ryan/car); Medium = real tight shadow camera.
  Low:    { pr: 1.5, prSmall: 1.25, fog: [75, 305],  far: 410, shadows: false, loadR: 85,  unloadR: 155 },
  Medium: { pr: 2.0, prSmall: 1.6,  fog: [130, 470], far: 560, shadows: true,  loadR: 150, unloadR: 240 },
};

const S = {
  ready: false, paused: false, quality: 'Low', mode: 'foot',
  manifest: null, colliders: [], bounds: [-470, -280, 470, 300], cafe: [0, 0],
  player: { x: 0, z: 0, heading: 0, speed: 0 },
  car: { x: 0, z: 0, heading: 0, speed: 0 }, carYawOffset: 0,
  camYaw: 0, camPitch: 0.29, camDist: 6.4, lastLook: -9,
  hitT: 0, hurtT: 0, dodgeT: 0, dodgeVel: null, toast: '', toastUntil: 0, dayDim: 1,
  fps: 0, time: 0, autoDrive: params.get('auto') === 'drive',
  loaded: new Map(), loadingIds: new Set(), failedIds: new Set(),
  sceneY: null, vehicles: [], activeVehicle: null, solidIndex: null,
  chunkSolids: new Map(), takenVehicles: new Set(), landTris: [],
};
window.__game = { ready: false, state: S, version: 'mobile-test-1' };
// Ryan's own car keeps its identity while S.car points at whichever car is
// being driven (his, or any parked city car he gets into).
const ownVehicle = Object.assign(S.car, { id: 'ryan', own: true, w: 1.95, d: 4.6, baseY: 0 });
S.vehicles.push(ownVehicle);
let ambient = null;
function rebuildSolidIndex() {
  const boxes = [...S.colliders], circles = [];
  for (const c of S.chunkSolids.values()) { boxes.push(...c.boxes); circles.push(...c.circles); }
  S.solidIndex = buildColliderIndex(boxes, circles);
}
/** Everything solid at a point: buildings, tree trunks, poles, props,
 *  parked/driven cars, story cars, traffic, and people. One entry point
 *  for Ryan, driving, enemies and exits, so nothing can walk through a
 *  tree or a car again (founder playtest 2026-12-14). */
function resolveSolidAt(x, z, r, opts = {}) {
  const q = queryColliders(S.solidIndex, x, z, r + 2.5);
  const boxes = [...q.boxes];
  for (const v of S.vehicles) {
    if (v === opts.skipVehicle) continue;
    if (Math.abs(v.x - x) < 8 && Math.abs(v.z - z) < 8)
      boxes.push({ x: v.x, z: v.z, w: v.w || 1.9, d: v.d || 4.5, ry: v.heading });
  }
  if (story) boxes.push(...story.solidBoxes().filter((b) => Math.abs(b.x - x) < 8 && Math.abs(b.z - z) < 8));
  if (ambient) boxes.push(...ambient.solidBoxes().filter((b) => Math.abs(b.x - x) < 8 && Math.abs(b.z - z) < 8));
  const circles = [...q.circles];
  if (!opts.skipPeople) {
    if (story) circles.push(...story.solidCircles());
    if (ambient) circles.push(...ambient.solidCircles());
  }
  return resolveSolid(x, z, r, boxes, circles);
}

function setProgress(pct, text) {
  $('bar-fill').style.width = `${clamp(pct, 2, 100)}%`;
  if (text) $('load-status').textContent = text;
}
function fatal(msg) {
  const e = $('load-error');
  e.classList.remove('hidden');
  e.textContent = `Could not load the island. ${msg} — check that public/map/manifest.json and the GLB chunks are in the build, then reload.`;
  $('load-status').textContent = 'Loading failed.';
  window.__game.error = String(msg);
}

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ canvas: $('game'), antialias: true, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.14;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
// One horizon colour shared by fog, background and the sky dome, so distant
// chunks dissolve into the sky instead of ending on a visible line. Three
// applies fog AFTER tone mapping/colour space, so the fog colour must be set
// in display (sRGB) values directly or it renders much darker than the sky.
const HORIZON = [0.76, 0.85, 0.91];
scene.background = new THREE.Color().setRGB(...HORIZON);
scene.fog = new THREE.Fog(0xffffff, 75, 305);
scene.fog.color.setRGB(...HORIZON);
const camera = new THREE.PerspectiveCamera(62, 1, 0.1, 460);

// Late-afternoon sun: warm key light, cool sky fill, greenish ground bounce.
// Contrast comes from the sun; the hemisphere only lifts the shadows.
const hemi = new THREE.HemisphereLight(0xcfe4ff, 0x66755a, 0.92);
scene.add(hemi);
// Sky/ground bounce fill from opposite the sun, no shadows: building faces
// away from the sun rendered near-black (see qa/map-city.png) because the
// hemisphere alone cannot lift a vertical wall. 0.38 keeps modelling.
const fill = new THREE.DirectionalLight(0xbcd4e8, 0.38);
fill.position.set(-70, 46, -55); scene.add(fill, fill.target);
// Image-based light from a tiny procedural sky (one-time PMREM, no HDR
// file): PBR materials at roughness ~1 otherwise get zero specular, so
// glass, car paint and wet-look road markings read as chalk. Kept low.
try {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const dome = new THREE.Mesh(new THREE.SphereGeometry(10, 16, 8),
    new THREE.ShaderMaterial({ side: THREE.BackSide,
      vertexShader: 'varying vec3 v; void main(){ v=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: `varying vec3 v; void main(){ vec3 d=normalize(v);
        vec3 c = mix(vec3(0.42,0.44,0.36), vec3(0.55,0.68,0.86), smoothstep(-0.25,0.65,d.y));
        c += vec3(1.0,0.82,0.55) * pow(max(dot(d, normalize(vec3(0.68,0.59,0.31))),0.0), 24.0) * 2.2;
        gl_FragColor = vec4(c,1.0); }` }));
  envScene.add(dome);
  scene.environment = pmrem.fromScene(envScene, 0.04).texture;
  scene.environmentIntensity = 0.34;
  pmrem.dispose();
} catch (e) { console.warn('[env] PMREM failed, continuing without', e); }
const SUN_OFF = new THREE.Vector3(88, 76, 40); // east, up, south of the player
const sun = new THREE.DirectionalLight(0xffe7c2, 2.55);
sun.shadow.mapSize.set(1024, 1024);
// Tight player-following shadow box: 76 m across at 1024 px keeps shadows
// readable on a phone without re-rendering the whole island into the map.
Object.assign(sun.shadow.camera, { left: -38, right: 38, top: 38, bottom: -38, near: 10, far: 220 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.3; // simplified low-poly geometry acnes without this
sun.shadow.camera.updateProjectionMatrix();
scene.add(sun, sun.target);

// Sky dome that follows the player (radius inside camera far, no fog):
// hazy horizon -> blue zenith, warm glow and disc around the real sun dir.
// One cheap fullscreen-ish gradient, no textures, no clouds to look fake.
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(360, 24, 12),
  new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      sunDir: { value: SUN_OFF.clone().normalize() },
      horizon: { value: new THREE.Vector3(...HORIZON) },
      uTime: { value: 0 }, uDim: { value: 1 },
    },
    vertexShader: 'varying vec3 v; void main(){ v=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `varying vec3 v; uniform vec3 sunDir; uniform vec3 horizon;
      uniform float uTime; uniform float uDim;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
      float fbm(vec2 p){ float a=0.5, s=0.0;
        for(int i=0;i<4;i++){ s+=a*noise(p); p=p*2.03+vec2(17.3,9.1); a*=0.55; } return s; }
      void main(){
      vec3 d = normalize(v);
      float h = max(d.y, 0.0);
      // horizon uniform is the grade's display colour (matches fog exactly);
      // only zenith/sun/clouds scale with uDim, else night fog glowed.
      vec3 c = mix(horizon, vec3(0.36,0.58,0.80) * uDim, pow(h, 0.42));
      c = mix(c, vec3(0.13,0.34,0.64) * uDim, pow(h, 1.6) * 0.85);
      float s = max(dot(d, sunDir), 0.0);
      c += vec3(1.0,0.78,0.48) * pow(s, 9.0) * 0.20 * uDim;   // warm haze
      c += vec3(1.0,0.85,0.60) * pow(s, 160.0) * 0.55 * uDim; // glow
      c += vec3(1.0,0.94,0.82) * smoothstep(0.9993, 0.99975, s) * uDim; // disc
      float nightK = clamp((0.62 - uDim) / 0.30, 0.0, 1.0);
      if (nightK > 0.01 && d.y > 0.02) {
        // Stars: hashed direction cells, twinkle; moon opposite the sun.
        vec2 sp = vec2(atan(d.z, d.x) * 28.0, asin(clamp(d.y,-1.0,1.0)) * 44.0);
        vec2 cell = floor(sp); vec2 f = fract(sp) - 0.5;
        float sh2 = hash(cell);
        float star = smoothstep(0.16, 0.02, length(f)) * step(0.82, sh2)
          * (0.65 + 0.35 * sin(uTime * (1.5 + sh2 * 3.0) + sh2 * 40.0));
        c += vec3(0.85, 0.90, 1.0) * star * nightK * smoothstep(0.02, 0.30, d.y) * 0.85;
        float md = max(dot(d, normalize(vec3(-0.48, 0.60, -0.38))), 0.0);
        c += vec3(0.82, 0.88, 0.98) * (smoothstep(0.99935, 0.99972, md) * 0.9
          + pow(md, 220.0) * 0.16) * nightK;
      }
      // Slow procedural cloud deck, projected on a plane above the dome.
      // Fades at the horizon so it never slices the fog line; lit warm on
      // the sun side, grey-blue in its own shadow. 4-octave fbm on the sky
      // only is the cheapest big realism win available on a phone.
      if (d.y > 0.015) {
        vec2 cp = d.xz / (d.y + 0.18) * 1.35 + vec2(uTime * 0.006, uTime * 0.0022);
        float cl = fbm(cp);
        float cover = smoothstep(0.52, 0.78, cl) * smoothstep(0.015, 0.22, d.y);
        float shade = fbm(cp + vec2(0.35, 0.18));
        vec3 cloudCol = mix(vec3(0.62,0.68,0.76), vec3(1.02,0.99,0.94),
          clamp(shade * 1.15 - 0.12 + pow(s, 3.0) * 0.35, 0.0, 1.0));
        c = mix(c, cloudCol * (0.16 + 0.84 * uDim), cover * 0.82);
      }
      gl_FragColor = vec4(c, 1.0); }`,
  }),
);
sky.frustumCulled = false;
scene.add(sky);

// Animated sea overlay: the base chunk water is one flat transparent plane.
// This shader sheet sits 12 cm above it (still 0.48 m below land, so it can
// never cover beach/road) and adds moving wave sparkle, sun glint and a
// fresnel sky reflection. World-space pattern, mesh snapped to a 64 m grid
// following the player, so waves never swim. One draw, no textures.
const water = new THREE.Mesh(
  new THREE.PlaneGeometry(1700, 1700, 1, 1),
  new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false,
    uniforms: { uTime: { value: 0 }, uDim: { value: 1 },
      sunDir: { value: SUN_OFF.clone().normalize() },
      horizon: { value: new THREE.Vector3(...HORIZON) } },
    vertexShader: `varying vec3 wp; void main(){
      vec4 w = modelMatrix * vec4(position,1.0); wp = w.xyz;
      gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `varying vec3 wp; uniform float uTime; uniform float uDim;
      uniform vec3 sunDir; uniform vec3 horizon;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
      void main(){
        vec2 p = wp.xz;
        float t = uTime;
        // Two scrolling noise octaves -> a cheap moving normal.
        float e = 0.55;
        float h0 = noise(p*0.16 + vec2(t*0.055, t*0.031)) + 0.55*noise(p*0.52 - vec2(t*0.09, t*0.04));
        float hx = noise((p+vec2(e,0.0))*0.16 + vec2(t*0.055, t*0.031)) + 0.55*noise((p+vec2(e,0.0))*0.52 - vec2(t*0.09, t*0.04));
        float hz = noise((p+vec2(0.0,e))*0.16 + vec2(t*0.055, t*0.031)) + 0.55*noise((p+vec2(0.0,e))*0.52 - vec2(t*0.09, t*0.04));
        vec3 n = normalize(vec3(-(hx-h0)*0.85, 1.0, -(hz-h0)*0.85));
        vec3 view = normalize(cameraPosition - wp);
        float fres = pow(1.0 - max(dot(view, n), 0.0), 3.0);
        vec3 deep = vec3(0.045, 0.20, 0.30);
        vec3 shallow = vec3(0.10, 0.38, 0.44);
        vec3 c = mix(deep, shallow, clamp(h0 * 0.75, 0.0, 1.0));
        c = mix(c, horizon * 0.96, 0.18 + fres * 0.62);      // sky reflection
        vec3 hv = normalize(view + sunDir);
        c += vec3(1.0, 0.86, 0.62) * pow(max(dot(n, hv), 0.0), 140.0) * 1.15; // sun glint
        c += vec3(0.9, 0.97, 1.0) * pow(max(dot(n, hv), 0.0), 22.0) * 0.10;
        // Crest foam (pass 9): whitecaps where the wave field peaks, broken
        // up by a finer noise so it reads as foam, not paint.
        float foam = smoothstep(1.02, 1.38, h0 + 0.35 * noise(p * 2.6 + vec2(t * 0.14, -t * 0.10)));
        c = mix(c, vec3(0.88, 0.95, 0.97), foam * 0.38 * (0.35 + 0.65 * uDim));
        float dist = length(cameraPosition - wp);
        vec3 col = mix(c * uDim, horizon, smoothstep(180.0, 620.0, dist)); // own fog
        gl_FragColor = vec4(col, 0.62 + fres * 0.30);
      }`,
  }),
);
water.rotation.x = -Math.PI / 2; water.position.y = -0.48;
water.renderOrder = 1; water.frustumCulled = false;
scene.add(water);

// Ambient drifting motes/leaves around the player: still air reads as a
// dead render; a few hundred soft points sell wind and depth for ~nothing.
// Wrapped in a 56 m box centred on the player, updated on CPU (240 pts).
const MOTES = 240, MOTE_BOX = 56;
const moteGeo = new THREE.BufferGeometry();
const motePos = new Float32Array(MOTES * 3), moteSeed = new Float32Array(MOTES);
for (let i = 0; i < MOTES; i++) {
  motePos[i * 3] = (Math.random() - 0.5) * MOTE_BOX;
  motePos[i * 3 + 1] = Math.random() * 7;
  motePos[i * 3 + 2] = (Math.random() - 0.5) * MOTE_BOX;
  moteSeed[i] = Math.random() * 100;
}
moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
const motes = new THREE.Points(moteGeo, new THREE.PointsMaterial({
  color: 0xfff2cf, size: 0.09, transparent: true, opacity: 0.42,
  depthWrite: false, sizeAttenuation: true }));
motes.frustumCulled = false; motes.renderOrder = 3;
scene.add(motes);
function updateMotes(dt, cx, cy, cz) {
  const a = moteGeo.attributes.position.array, t = S.time;
  for (let i = 0; i < MOTES; i++) {
    const j = i * 3, s = moteSeed[i];
    a[j] += (0.55 + Math.sin(t * 0.7 + s) * 0.35) * dt;          // breeze +x
    a[j + 1] += Math.sin(t * 1.3 + s * 2.1) * 0.16 * dt;
    a[j + 2] += Math.cos(t * 0.5 + s) * 0.28 * dt;
    // Wrap around the player so the field is endless and never pops far.
    for (const [k, c] of [[j, cx], [j + 2, cz]]) {
      if (a[k] - c > MOTE_BOX / 2) a[k] -= MOTE_BOX;
      if (a[k] - c < -MOTE_BOX / 2) a[k] += MOTE_BOX;
    }
    if (a[j + 1] < cy + 0.15) a[j + 1] = cy + 0.15 + (s % 1);
    if (a[j + 1] > cy + 8) a[j + 1] = cy + 8;
  }
  moteGeo.attributes.position.needsUpdate = true;
}

// Distant birds (pass 4): 12 two-triangle silhouettes circling slow thermals
// 55-85 m up, wings flapping. An empty sky reads as a dead render; this is
// one draw and a few dozen CPU ops. Centres drift with the player (snapped
// far away, so the follow is never visible).
const BIRDS = 12;
const birdGeo = new THREE.BufferGeometry();
const birdPos = new Float32Array(BIRDS * 6 * 3);
birdGeo.setAttribute('position', new THREE.BufferAttribute(birdPos, 3));
const birds = new THREE.Mesh(birdGeo, new THREE.MeshBasicMaterial({
  color: 0x2c3844, side: THREE.DoubleSide, fog: true }));
birds.frustumCulled = false;
scene.add(birds);
const birdSeed = Array.from({ length: BIRDS }, (_, i) => ({
  r: 38 + (i % 4) * 17 + Math.random() * 9, h: 55 + (i % 3) * 14,
  ph: Math.random() * Math.PI * 2, sp: 0.045 + Math.random() * 0.03,
  flap: 7 + Math.random() * 3, cx: (i % 3 - 1) * 90, cz: ((i / 3 | 0) % 2 - 0.5) * 140,
}));
function updateBirds(cx, cz) {
  const t = S.time, a = birdPos;
  for (let i = 0; i < BIRDS; i++) {
    const b = birdSeed[i], ang = b.ph + t * b.sp;
    const x = cx + b.cx + Math.cos(ang) * b.r, z = cz + b.cz + Math.sin(ang) * b.r;
    const y = b.h + Math.sin(t * 0.35 + b.ph) * 3.5;
    // Heading tangent to the circle; wings span sideways, tips flap.
    const hx = -Math.sin(ang), hz = Math.cos(ang);
    const flapY = Math.sin(t * b.flap + b.ph * 3) * 0.55;
    const span = 1.05, nose = 0.42;
    const j = i * 18;
    // Left wing triangle: nose, tail, left tip. Right wing mirrored.
    a[j] = x + hx * nose; a[j + 1] = y; a[j + 2] = z + hz * nose;
    a[j + 3] = x - hx * nose; a[j + 4] = y; a[j + 5] = z - hz * nose;
    a[j + 6] = x + hz * span; a[j + 7] = y + flapY; a[j + 8] = z - hx * span;
    a[j + 9] = x + hx * nose; a[j + 10] = y; a[j + 11] = z + hz * nose;
    a[j + 12] = x - hx * nose; a[j + 13] = y; a[j + 14] = z - hz * nose;
    a[j + 15] = x - hz * span; a[j + 16] = y + flapY; a[j + 17] = z + hx * span;
  }
  birdGeo.attributes.position.needsUpdate = true;
}

// Blob contact shadows (Low quality grounding): one radial-gradient sprite
// texture on flat planes, effectively free, stops Ryan/car floating when the
// real shadow map is off. Hidden on Medium, where the sun casts real ones.
function blobShadow(w, d, opacity) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const g = cv.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 6, 64, 64, 62);
  grad.addColorStop(0, 'rgba(8,14,10,0.85)'); grad.addColorStop(0.62, 'rgba(8,14,10,0.45)');
  grad.addColorStop(1, 'rgba(8,14,10,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true,
      opacity, depthWrite: false }));
  // 0.11 m: base-chunk road/marking nodes sit up to ~0.13 m, so a blob at
  // ground level vanishes under the road exactly where the car drives.
  m.rotation.x = -Math.PI / 2; m.position.y = 0.11; m.renderOrder = 2;
  return m;
}
const blobs = [];

// Warm cafe practical light (pass 5): one no-shadow point light makes the
// cafe front glow against the blue dusk/night grades and lifts faces at
// the counter in daylight. Position set in boot from manifest points.
const cafeLight = new THREE.PointLight(0xffc98a, 14, 24, 1.8);
scene.add(cafeLight);
const ryan = buildCharacter();
scene.add(ryan.group);
// Directional fake shadows (pass 6): blobs used to sit centred under Ryan/
// car, which reads as a dark rug. Scene-level now, offset and stretched
// away from the sun each frame (updateBlobs), longer/softer at dusk.
const ryanBlob = blobShadow(1.15, 1.15, 0.8);
scene.add(ryanBlob);
const carGroup = new THREE.Group();
scene.add(carGroup);
const carBlob = blobShadow(2.7, 5.4, 0.9); // a little larger than the 1.97 x 4.60 m car
scene.add(carBlob);
blobs.push(ryanBlob, carBlob);
const SUN_H = (() => { const l = Math.hypot(SUN_OFF.x, SUN_OFF.z);
  return [-SUN_OFF.x / l, -SUN_OFF.z / l]; })(); // shadow fall direction
function updateBlobs() {
  const dim = S.dayDim, len = lerp(1.9, 1.25, dim); // dusk shadows stretch
  const ang = Math.atan2(SUN_H[0], SUN_H[1]);
  const place = (blob, x, z, off, baseOp, stretch) => {
    const bx = x + SUN_H[0] * off * len, bz = z + SUN_H[1] * off * len;
    blob.position.set(bx, groundHeight(bx, bz) + 0.11, bz);
    blob.rotation.set(-Math.PI / 2, 0, ang);
    blob.scale.set(1, stretch * len, 1);
    blob.material.opacity = baseOp * clamp(dim * 1.15, 0.25, 1);
  };
  ryanBlob.visible = S.quality !== 'Medium' && S.mode === 'foot';
  place(ryanBlob, S.player.x, S.player.z, 0.34, 0.8, 1.35);
  place(carBlob, S.car.x, S.car.z, 0.55, 0.9, 1.18);
}
// Car headlights (pass 6): one no-shadow spotlight + a glow sprite, on at
// dusk/night grades so the chase/fight drives are not blind. Intensity is
// in candela (physical lights), hence the big number.
const headlight = new THREE.SpotLight(0xffe2b0, 0, 60, 0.46, 0.65, 1.6);
scene.add(headlight, headlight.target);
const headGlow = (() => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const g = cv.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255,236,190,0.95)'); grad.addColorStop(0.4, 'rgba(255,214,140,0.38)');
  grad.addColorStop(1, 'rgba(255,214,140,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv),
    transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
  sp.scale.set(2.6, 1.5, 1); scene.add(sp); return sp;
})();
function updateHeadlight() {
  const k = S.mode === 'car' ? clamp((0.88 - S.dayDim) / 0.55, 0, 1) : 0;
  headlight.intensity = k * 420;
  headGlow.material.opacity = k * 0.85;
  if (!k) return;
  const [fx, fz] = forward(S.car.heading), gy = groundHeight(S.car.x, S.car.z);
  headlight.position.set(S.car.x + fx * 2.1, gy + 0.78, S.car.z + fz * 2.1);
  const tx = S.car.x + fx * 27, tz = S.car.z + fz * 27;
  headlight.target.position.set(tx, groundHeight(tx, tz) + 0.35, tz);
  headGlow.position.set(S.car.x + fx * 2.35, gy + 0.72, S.car.z + fz * 2.35);
}
// Brake/reverse glow (pass 8): red rear glow while braking, white in
// reverse; visible day and night, stronger after dark. One sprite.
const brakeGlow = (() => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const g = cv.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)'); grad.addColorStop(0.4, 'rgba(255,255,255,0.35)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv),
    transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
  sp.scale.set(2.0, 0.85, 1); scene.add(sp); return sp;
})();
function updateBrakeGlow() {
  const braking = S.mode === 'car' && S.carBraking;
  const reversing = S.mode === 'car' && S.car.speed < -0.6;
  const k = braking || reversing ? 1 : 0;
  brakeGlow.material.opacity += ((k * (0.45 + (1 - S.dayDim) * 0.5)) - brakeGlow.material.opacity) * 0.35;
  if (brakeGlow.material.opacity < 0.01) return;
  brakeGlow.material.color.setHex(reversing && !braking ? 0xeaf2ff : 0xff2a18);
  const [fx, fz] = forward(S.car.heading);
  brakeGlow.position.set(S.car.x - fx * 2.25, groundHeight(S.car.x, S.car.z) + 0.66, S.car.z - fz * 2.25);
}
// Skid marks (pass 8): fading dark quads laid at the rear wheels under
// handbrake / hard cornering. Pool of 140, ~14 s fade, no allocation.
const SKIDS = 140, skidPool = [];
{
  const geo = new THREE.PlaneGeometry(0.3, 1.5);
  for (let i = 0; i < SKIDS; i++) {
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x14161a,
      transparent: true, opacity: 0, depthWrite: false, polygonOffset: true,
      polygonOffsetFactor: -2 }));
    m.rotation.x = -Math.PI / 2; m.visible = false; m.renderOrder = 2;
    scene.add(m); skidPool.push({ m, life: 0 });
  }
}
let skidIdx = 0, skidAcc = 0;
function updateSkids(dt) {
  const sliding = S.mode === 'car' && Math.abs(S.car.speed) > 7 &&
    (S.carHand || Math.abs(S.car.steer || 0) > 0.72);
  if (sliding) {
    skidAcc += dt * Math.abs(S.car.speed) * 0.85;
    const [fx, fz] = forward(S.car.heading);
    const rx = -Math.cos(S.car.heading), rz = Math.sin(S.car.heading);
    while (skidAcc > 1) { skidAcc -= 1;
      for (const side of [-0.82, 0.82]) {
        const sk = skidPool[skidIdx++ % SKIDS];
        const x = S.car.x - fx * 1.55 + rx * side, z = S.car.z - fz * 1.55 + rz * side;
        sk.m.position.set(x, groundHeight(x, z) + 0.055, z);
        sk.m.rotation.z = -S.car.heading;
        sk.life = 1; sk.m.visible = true;
      } }
  } else skidAcc = 0;
  for (const sk of skidPool) {
    if (sk.life <= 0) continue;
    sk.life -= dt / 14;
    if (sk.life <= 0) { sk.m.visible = false; sk.m.material.opacity = 0; continue; }
    sk.m.material.opacity = Math.min(0.5, sk.life * 0.62) * (0.35 + S.dayDim * 0.65);
  }
}
// Dust puffs (pass 6): pool of soft sprites kicked up at Ryan's feet when
// running and at the car wheels at speed / handbrake. Sells ground contact
// and speed for a handful of transparent quads; no per-frame allocation.
const DUST = 36, dustPool = [];
{
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const g = cv.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(214,196,164,0.55)'); grad.addColorStop(1, 'rgba(214,196,164,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(cv);
  for (let i = 0; i < DUST; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true,
      opacity: 0, depthWrite: false }));
    sp.visible = false; scene.add(sp);
    dustPool.push({ sp, life: 0, vx: 0, vy: 0, vz: 0, grow: 1 });
  }
}
let dustAcc = 0, dustIdx = 0;
function spawnDust(x, y, z, vx, vz, big, grey) {
  const d = dustPool[dustIdx++ % DUST];
  d.sp.material.color.setHex(grey ? 0x9aa0a6 : 0xffffff);
  d.life = 1; d.vx = vx; d.vz = vz; d.vy = 0.55 + Math.random() * 0.5;
  d.grow = big ? 2.6 : 1.15;
  d.sp.position.set(x + (Math.random() - 0.5) * 0.5, y + 0.22, z + (Math.random() - 0.5) * 0.5);
  d.sp.visible = true;
}
function updateDust(dt) {
  if (S.mode === 'foot' && S.player.speed > 4.2 && !story?.controlsLocked) {
    dustAcc += dt * 7;
    const [fx, fz] = forward(S.player.heading);
    while (dustAcc > 1) { dustAcc -= 1;
      spawnDust(S.player.x - fx * 0.3, groundHeight(S.player.x, S.player.z),
        S.player.z - fz * 0.3, -fx * 0.7, -fz * 0.7, false); }
  } else if (S.mode === 'car' && Math.abs(S.car.speed) > 9) {
    dustAcc += dt * Math.min(22, Math.abs(S.car.speed) * 0.55);
    const [fx, fz] = forward(S.car.heading);
    const rx = -Math.cos(S.car.heading), rz = Math.sin(S.car.heading);
    while (dustAcc > 1) { dustAcc -= 1; const side = Math.random() < 0.5 ? -0.85 : 0.85;
      spawnDust(S.car.x - fx * 1.7 + rx * side, groundHeight(S.car.x, S.car.z),
        S.car.z - fz * 1.7 + rz * side, -fx * 1.6, -fz * 1.6, true); }
  } else if (S.mode === 'car' && S.carGas && Math.abs(S.car.speed) < 16) {
    // Exhaust (pass 8): grey puffs at the tailpipe pulling away.
    dustAcc += dt * 9;
    const [fx, fz] = forward(S.car.heading);
    while (dustAcc > 1) { dustAcc -= 1;
      spawnDust(S.car.x - fx * 2.3, groundHeight(S.car.x, S.car.z) + 0.05,
        S.car.z - fz * 2.3, -fx * 2.2, -fz * 2.2, false, true); }
  } else dustAcc = 0;
  for (const d of dustPool) {
    if (d.life <= 0) continue;
    d.life -= dt / 0.85;
    if (d.life <= 0) { d.sp.visible = false; d.sp.material.opacity = 0; continue; }
    d.sp.position.x += d.vx * dt; d.sp.position.y += d.vy * dt; d.sp.position.z += d.vz * dt;
    const sc = (1.05 - d.life) * d.grow + 0.35;
    d.sp.scale.set(sc, sc * 0.72, 1);
    d.sp.material.opacity = Math.sin(Math.min(1, 1.05 - d.life) * Math.PI) * 0.34 * S.dayDim;
  }
}

// Story daylight: same sun/sky, exposure + sun colour/intensity only —
// cheap, no extra lights. Night is dusk-dark, never pitch black on a phone.
const DAYLIGHT = { morning:[1.08,0xffdfb0,2.3], day:[1.14,0xffe7c2,2.55],
  afternoon:[1.12,0xffd9a0,2.45], dusk:[0.92,0xffb37a,1.7], night:[0.72,0x9db8dd,0.85] };
const DAYDIM = { morning:0.94, day:1, afternoon:0.97, dusk:0.72, night:0.34 };
// Display horizon per grade (pass 7): fog, background, sky base and sea fog
// must all be this colour or distant chunks end on a glowing line at night.
const DAYHORIZON = { morning:[0.82,0.84,0.86], day:[0.76,0.85,0.91],
  afternoon:[0.80,0.83,0.88], dusk:[0.55,0.47,0.50], night:[0.09,0.13,0.19] };
function setDaylight(name){ const d=DAYLIGHT[name]; if(!d) return;
  renderer.toneMappingExposure=d[0]; sun.color.setHex(d[1]); sun.intensity=d[2];
  const dim = DAYDIM[name] ?? 1; S.dayDim = dim;
  sky.material.uniforms.uDim.value = dim;
  water.material.uniforms.uDim.value = dim;
  glassDim.value = dim;
  hemi.intensity = 0.92 * (0.32 + dim * 0.68);
  const hz = DAYHORIZON[name] || HORIZON;
  scene.fog.color.setRGB(...hz);
  scene.background.setRGB(...hz);
  sky.material.uniforms.horizon.value.set(...hz);
  water.material.uniforms.horizon.value.set(...hz);
  fill.intensity = 0.38 * (0.35 + dim * 0.65);
  scene.environmentIntensity = 0.34 * (0.3 + dim * 0.7);
  motes.material.opacity = 0.42 * dim;
  cafeLight.intensity = 8 + (1 - dim) * 42; }
let story = null;
let basePR = 1, prScale = 1; // adaptive resolution (pass 5): weak phones step down instead of stuttering
function applyQuality() {
  const q = QUALITY[S.quality];
  const small = Math.min(innerWidth, innerHeight) < 500;
  basePR = Math.min(devicePixelRatio || 1, small ? q.prSmall : q.pr); prScale = 1;
  renderer.setPixelRatio(basePR);
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = q.shadows;
  sun.castShadow = q.shadows;
  for (const b of blobs) b.visible = !q.shadows;
  characterModule.setContactShadows?.(!q.shadows);
  scene.fog.near = q.fog[0]; scene.fog.far = q.fog[1];
  camera.far = q.far; camera.aspect = innerWidth / Math.max(1, innerHeight);
  camera.updateProjectionMatrix();
  scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
  $('quality').textContent = `Quality: ${S.quality}`;
  $('rotate').classList.toggle('hidden', !(innerHeight > innerWidth && params.get('portrait') !== 'ok'));
}
addEventListener('resize', applyQuality);
addEventListener('orientationchange', () => setTimeout(applyQuality, 120));

// ---------- assets ----------
let loader;
function makeLoader(compression) {
  loader = new GLTFLoader();
  if (compression === 'draco') {
    const d = new DRACOLoader();
    d.setDecoderPath(assetUrl('draco/'));
    loader.setDRACOLoader(d);
  }
  // Always available (bundled, no extra fetch): harmless for plain GLBs and
  // saves the build if a chunk is meshopt but the manifest label drifts.
  loader.setMeshoptDecoder(MeshoptDecoder);
  return loader;
}
function loadGLB(url, onProgress) {
  return new Promise((res, rej) => loader.load(url, (g) => res(g.scene), onProgress, rej));
}
const MAX_ANISO = Math.min(4, renderer.capabilities.getMaxAnisotropy());
// Shared contact-shadow disc for instanced trees (see prepareMap).
const discGeo = new THREE.CircleGeometry(1, 18);
// Soft radial falloff: the hard-edged disc read as a dark oval sticker on
// the lawn in pass-2 screenshots, not as shade.
const discCv = document.createElement('canvas'); discCv.width = discCv.height = 128;
{ const g = discCv.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 63);
  grad.addColorStop(0, 'rgba(10,20,12,0.62)'); grad.addColorStop(0.55, 'rgba(10,20,12,0.34)');
  grad.addColorStop(1, 'rgba(10,20,12,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128); }
const discMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(discCv),
  transparent: true, opacity: 0.85, depthWrite: false });
const FOLIAGE = /pine|branch|leaf|leaves|foliage|oak|bush|palm|tree|grass|plant/i;
const GLASSY = /glass|window/i;
// Foliage wind (pass 5): alpha-card trees were frozen statues. A small
// vertex sway, weighted by local height and phased per instance, sells a
// sea breeze for a few ALU ops. Shadow depth material does not sway; at
// 3-8 cm nobody can tell.
const windTime = { value: 0 };
const foliagePlayer = { value: new THREE.Vector3() }; // occlusion-fade target (pass 9)
function foliageWind(m) {
  if (!m || m.userData?.wind || !m.isMeshStandardMaterial) return;
  m.userData.wind = true;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uWindTime = windTime;
    sh.uniforms.uPlayerPos = foliagePlayer;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWindTime; varying vec3 vWpF;')
      .replace('#include <project_vertex>', `#include <project_vertex>
      { vec4 wpF = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wpF = instanceMatrix * wpF;
        #endif
        vWpF = (modelMatrix * wpF).xyz; }`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      {
        vec2 phaseXZ = vec2(modelMatrix[3][0], modelMatrix[3][2]);
        #ifdef USE_INSTANCING
          phaseXZ += vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
        #endif
        float ph = dot(phaseXZ, vec2(0.37, 0.53));
        float wgt = smoothstep(0.4, 5.0, position.y);
        float gust = 0.6 + 0.4 * sin(uWindTime * 0.45 + ph * 0.08);
        transformed.x += (sin(uWindTime * 1.35 + ph) + 0.5 * sin(uWindTime * 2.6 + ph * 1.7)) * 0.045 * wgt * gust;
        transformed.z += cos(uWindTime * 1.05 + ph * 1.3) * 0.032 * wgt * gust;
      }`);
    // Near-camera dither fade (pass 9): dense jungle canopy hid Ryan
    // entirely on the hill. Foliage within ~6 m of the camera screen-door
    // fades (max 78%, never fully gone) so the player stays readable;
    // discard keeps alpha-test sorting/shadows untouched.
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWpF; uniform vec3 uPlayerPos;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      { // Occlusion fade: only foliage actually between camera and player
        // (distance to that segment), plus a small very-near-camera fade.
        vec3 pa = vWpF - cameraPosition, ba = uPlayerPos - cameraPosition;
        float hSeg = clamp(dot(pa, ba) / max(dot(ba, ba), 0.001), 0.0, 1.0);
        float dSeg = length(pa - ba * hSeg);
        float fadeF = (1.0 - smoothstep(0.35, 1.35, dSeg))
          * smoothstep(0.08, 0.25, hSeg) * (1.0 - smoothstep(0.90, 1.0, hSeg)) * 0.88;
        fadeF = max(fadeF, (1.0 - smoothstep(1.2, 3.2, length(pa))) * 0.70);
        if (fadeF > 0.01) {
          float hF = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
          if (hF < fadeF) discard;
        } }`);
  };
  m.customProgramCacheKey = () => 'rl-foliage-wind-fade';
}
// Glass curtain detail (pass 5): the tower glass was one flat near-black
// sheet. World-space pane grid (1.5 m bays, 3.1 m floors), mullion lines,
// per-pane tint variation, a few warm lit panes, and a sky-gradient lift
// that strengthens at grazing angles like real curtain wall.
const glassDim = { value: 1 }; // daylight dim shared into glass shader (pass 7)
function glassDetail(m) {
  if (!m || m.userData?.glassDetail || !m.isMeshStandardMaterial) return;
  m.userData.glassDetail = true;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uGlassDim = glassDim;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWpG; varying vec3 vWnG;')
      .replace('#include <worldpos_vertex>',
        '#include <worldpos_vertex>\nvWpG = (modelMatrix * vec4(transformed, 1.0)).xyz; vWnG = mat3(modelMatrix) * objectNormal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWpG; varying vec3 vWnG; uniform float uGlassDim;
        float rlHashG(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
      {
        vec3 nrm = normalize(vWnG);
        float vert = 1.0 - smoothstep(0.25, 0.65, abs(nrm.y));
        float along = abs(nrm.x) > abs(nrm.z) ? vWpG.z : vWpG.x;
        vec2 cell = vec2(floor(along / 1.5), floor(vWpG.y / 3.1));
        float pane = rlHashG(cell);
        vec3 view = normalize(cameraPosition - vWpG);
        float fres = pow(1.0 - abs(dot(view, nrm)), 2.0);
        vec3 c = diffuseColor.rgb;
        // Sky reflection: brighter high up and at grazing angles.
        float litK = clamp((0.90 - uGlassDim) / 0.55, 0.0, 1.0);
        c = mix(c, vec3(0.50, 0.66, 0.82), (0.30 + fres * 0.55) * vert * (0.22 + 0.78 * uGlassDim)); // pass 9: stronger daytime sky reflection, tower was still a void
        c *= 0.90 + pane * 0.34;                       // per-pane tint
        // Lit panes: few by day, a third of the tower warm at night.
        if (pane > 0.86 - 0.34 * litK)
          c = mix(c, vec3(0.85, 0.62, 0.34) * (1.0 + litK * 1.15), 0.35 + 0.45 * litK);
        // Mullions: dark frame lines at bay/floor edges.
        float fx = abs(fract(along / 1.5) - 0.5), fy = abs(fract(vWpG.y / 3.1) - 0.5);
        float mull = max(smoothstep(0.455, 0.5, fx), smoothstep(0.465, 0.5, fy));
        c *= 1.0 - mull * 0.55 * vert;
        diffuseColor.rgb = c;
      }`);
  };
  m.customProgramCacheKey = () => 'rl-glass-detail';
}
function tuneMaterial(m, meshName) {
  if (!m || m.userData?.tuned) return;
  m.userData.tuned = true;
  const name = `${m.name || ''} ${meshName || ''}`;
  if (FOLIAGE.test(name)) {
    // Foliage textures are dark and alpha-card normals point every way, so
    // the jungle rendered near-black (qa/map-jungle-ground.png). A whisper
    // of green emissive + lower env keeps it leafy, not neon.
    m.emissive?.setRGB(0.020, 0.045, 0.014);
    if ('envMapIntensity' in m) m.envMapIntensity = 0.25;
    if (m.alphaTest > 0) m.side = THREE.DoubleSide; // cards seen edge-on vanish otherwise
    foliageWind(m);
  } else if (GLASSY.test(name)) {
    // Glass_Generic texture is near-black navy; the cafe tower read as a
    // void. Lift the tint past 1 and lean on the env sky so panes reflect
    // blue-grey like real curtain wall instead of absorbing the scene.
    m.roughness = Math.min(m.roughness ?? 1, 0.12);
    m.metalness = Math.max(m.metalness ?? 0, 0.08);
    m.color?.setRGB(1.45, 1.62, 1.85);
    m.emissive?.setRGB(0.020, 0.040, 0.068);
    if ('envMapIntensity' in m) m.envMapIntensity = 1.25;
    glassDetail(m);
  } else {
    // Source materials ship roughness 1 / metalness 0: fully chalk. 0.92
    // lets the env sky give roofs, roads and paint a faint sheen.
    if ((m.roughness ?? 1) >= 0.99) m.roughness = 0.92;
    if ('envMapIntensity' in m) m.envMapIntensity = 0.55;
  }
}

// Procedural ground detail (pass 3): base ground/roads/sand ship as flat
// colour or one stretched texture, so at player height the lawn is a green
// sheet and pavement a grey sheet. Inject world-space multi-scale noise
// into the diffuse of large flat meshes only: grass patchiness + blade
// speckle + worn dirt, asphalt/pavement grain + stains, sand ripples.
// Classification is by the sampled colour itself, so one injection serves
// every surface and never touches markings (bright/painted colours pass
// through almost unchanged). Fades with distance against shimmer.
function groundDetail(m) {
  if (!m || m.userData?.groundDetail || !m.isMeshStandardMaterial) return;
  m.userData.groundDetail = true;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uGlassDim = glassDim;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWp; varying vec3 vWn;')
      .replace('#include <worldpos_vertex>',
        '#include <worldpos_vertex>\nvWp = (modelMatrix * vec4(transformed, 1.0)).xyz; vWn = mat3(modelMatrix) * objectNormal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWp; varying vec3 vWn;
        float rlHash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
        float rlNoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
          return mix(mix(rlHash(i),rlHash(i+vec2(1,0)),f.x),
                     mix(rlHash(i+vec2(0,1)),rlHash(i+vec2(1,1)),f.x), f.y); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
      {
        vec2 gp = vWp.xz;
        float dist = length(cameraPosition - vWp);
        // Up-facing only: a material shared with a wall must not streak it.
        float fade = exp(-dist / 85.0) * smoothstep(0.45, 0.8, normalize(vWn).y);
        vec3 c = diffuseColor.rgb;
        float lum = dot(c, vec3(0.333));
        float rlPatch = rlNoise(gp * 0.055) * 0.6 + rlNoise(gp * 0.23) * 0.4;
        float grain = rlNoise(gp * 2.6) * 0.55 + rlNoise(gp * 9.0) * 0.45;
        float isGrass = smoothstep(0.02, 0.10, c.g - max(c.r, c.b)) * step(lum, 0.55);
        float isSand = smoothstep(0.06, 0.16, c.r - c.b) * smoothstep(0.28, 0.45, lum)
                       * (1.0 - isGrass);
        float isGrey = (1.0 - isGrass) * (1.0 - isSand)
                       * smoothstep(0.14, 0.05, max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b)));
        // Grass: sun-bleached patches, dark damp patches, blade speckle,
        // worn dirt where the big rlPatch noise peaks.
        vec3 grass = c * (0.78 + rlPatch * 0.52);
        grass = mix(grass, grass * vec3(1.22, 1.10, 0.55), smoothstep(0.62, 0.85, rlPatch) * 0.55);
        grass *= 0.88 + grain * 0.30;
        grass = mix(grass, vec3(0.16, 0.115, 0.07), smoothstep(0.80, 0.94, rlNoise(gp * 0.11 + 7.0)) * 0.5);
        c = mix(c, grass, isGrass * fade);
        // Asphalt / pavement: aggregate grain, oil stains, pale wear.
        vec3 grey = c * (0.86 + grain * 0.30);
        grey *= 0.82 + rlPatch * 0.36;
        grey = mix(grey, grey * 0.55, smoothstep(0.74, 0.92, rlNoise(gp * 0.09 + 3.0)) * 0.6);
        c = mix(c, grey, isGrey * fade);
        // Sand: wind ripples + grain, damp darkening in patches.
        float ripple = sin((gp.x * 0.8 + gp.y * 0.6) * 2.4 + rlNoise(gp * 0.35) * 5.0);
        vec3 sand = c * (0.90 + ripple * 0.055 + grain * 0.14);
        sand *= 0.88 + rlPatch * 0.24;
        c = mix(c, sand, isSand * fade);
        diffuseColor.rgb = c;
      }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      {
        vec3 dc = diffuseColor.rgb;
        float isG = smoothstep(0.02, 0.10, dc.g - max(dc.r, dc.b));
        float wet = smoothstep(0.62, 0.9, rlNoise(vWp.xz * 0.07 + 11.0));
        // Asphalt/pavement gets damp reflective patches; grass stays matte.
        roughnessFactor = mix(roughnessFactor, 0.42, wet * (1.0 - isG) * 0.75);
        roughnessFactor = mix(roughnessFactor, 1.0, isG * 0.8);
      }`);
  };
  m.customProgramCacheKey = () => 'rl-ground-detail';
}
// Wall detail (pass 4): building facades ship as flat colour/texture, so at
// player height walls read as cardboard. Same world-space injection trick
// as groundDetail, vertical faces only: rain-grime streaks running down,
// faint floor-slab shadow lines every ~3.2 m, slight sun-bleach variation.
// Deliberately subtle (a few percent) so houses/signs never stripe badly.
function wallDetail(m) {
  if (!m || m.userData?.wallDetail || m.userData?.groundDetail || !m.isMeshStandardMaterial) return;
  m.userData.wallDetail = true;
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWp; varying vec3 vWn;')
      .replace('#include <worldpos_vertex>',
        '#include <worldpos_vertex>\nvWp = (modelMatrix * vec4(transformed, 1.0)).xyz; vWn = mat3(modelMatrix) * objectNormal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWp; varying vec3 vWn; uniform float uGlassDim;
        float rlHashW(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
        float rlNoiseW(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
          return mix(mix(rlHashW(i),rlHashW(i+vec2(1,0)),f.x),
                     mix(rlHashW(i+vec2(0,1)),rlHashW(i+vec2(1,1)),f.x), f.y); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
      {
        float dist = length(cameraPosition - vWp);
        float vert = 1.0 - smoothstep(0.25, 0.65, abs(normalize(vWn).y));
        float fade = exp(-dist / 110.0) * vert;
        float along = vWp.x + vWp.z;
        // Grime streaks: noise stretched vertically, darker where it peaks.
        float streak = rlNoiseW(vec2(along * 0.55, vWp.y * 0.045));
        float streak2 = rlNoiseW(vec2(along * 2.3 + 9.0, vWp.y * 0.10));
        vec3 c = diffuseColor.rgb;
        c *= 1.0 - smoothstep(0.58, 0.92, streak) * 0.13 - smoothstep(0.62, 0.95, streak2) * 0.07;
        // Patchy bleach / damp at large scale.
        c *= 0.95 + rlNoiseW(vec2(along * 0.05, vWp.y * 0.06)) * 0.10;
        // Faint slab line every 3.2 m of height.
        float slab = smoothstep(0.055, 0.0, abs(fract(vWp.y / 3.2) - 0.5) - 0.445);
        c *= 1.0 - slab * 0.045;
        // Contact AO: walls darken toward the pavement line (city is flat
        // y=0, so world height is the right signal here).
        c *= 1.0 - smoothstep(1.7, 0.0, vWp.y) * 0.20;
        diffuseColor.rgb = mix(diffuseColor.rgb, c, fade);
        // Windows (pass 8): 2.6 m bays x 3.2 m floors on vertical faces.
        // Day: faint cool glass tint. Night: ~38% warm lit, so the city
        // reads inhabited instead of black slabs. World-space grid, so
        // windows never swim; hash is per-cell, stable across frames.
        if (vert > 0.05 && vWp.y > 2.2) {
          vec3 wn = normalize(vWn);
          float u = abs(wn.x) > abs(wn.z) ? vWp.z : vWp.x;
          vec2 cell = vec2(floor(u / 2.6), floor(vWp.y / 3.2));
          vec2 f = vec2(fract(u / 2.6), fract(vWp.y / 3.2));
          float win = smoothstep(0.16, 0.22, f.x) * smoothstep(0.84, 0.78, f.x)
                    * smoothstep(0.24, 0.30, f.y) * smoothstep(0.80, 0.74, f.y);
          float lit = step(0.62, rlHashW(cell + floor(vWp.xz / 37.0)));
          float nightK = clamp((0.90 - uGlassDim) / 0.55, 0.0, 1.0);
          vec3 glass = diffuseColor.rgb * 0.72 + vec3(0.05, 0.08, 0.11);
          diffuseColor.rgb = mix(diffuseColor.rgb, glass, win * vert * exp(-dist / 150.0) * 0.55);
          diffuseColor.rgb += vec3(1.0, 0.72, 0.38) * win * lit * nightK * vert * 0.85;
        }
        // Roof detail (pass 6): up-facing faces of tall structures were flat
        // colour sheets from any raised camera. Gravel/patch noise, faint
        // 4 m membrane seams, damp pooling. Same injection, roof branch.
        float roof = smoothstep(0.55, 0.85, normalize(vWn).y);
        if (roof > 0.01) {
          vec2 rp = vWp.xz;
          vec3 rc = diffuseColor.rgb;
          rc *= 0.86 + rlNoiseW(rp * 0.35) * 0.22 + rlNoiseW(rp * 2.8) * 0.12;
          float seam = max(smoothstep(0.035, 0.0, abs(fract(rp.x / 4.0) - 0.5) - 0.465),
                           smoothstep(0.035, 0.0, abs(fract(rp.y / 4.0) - 0.5) - 0.465));
          rc *= 1.0 - seam * 0.10;
          rc = mix(rc, rc * 0.62, smoothstep(0.68, 0.92, rlNoiseW(rp * 0.06 + 5.0)) * 0.55);
          diffuseColor.rgb = mix(diffuseColor.rgb, rc, roof * exp(-dist / 130.0));
        }
      }`);
  };
  m.customProgramCacheKey = () => 'rl-wall-detail';
}

// Solid world derived from the chunk itself (2026-12-14): the map ships
// building footprints only, so Ryan walked through every tree and car.
// Named groups give trees/props/parked cars exactly; instanced batches
// (jungle trees, palms, street lights, umbrellas, instanced cars) are
// classified by their real world bounds — tall, grounded, not huge — so
// windows, awnings, decals and roofs never become invisible walls.
function extractSolids(root) {
  const boxes = [], circles = [], vehicleNodes = [];
  const seen = new Map();
  const addCircle = (x, z, r) => {
    const k = `${Math.round(x / 0.9)},${Math.round(z / 0.9)}`;
    if (seen.has(k)) return;
    seen.set(k, 1); circles.push({ x, z, r });
  };
  const hasAncestor = (o, re) => { let a = o.parent; while (a) { if (re.test(a.name || '')) return true; a = a.parent; } return false; };
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const name = o.name || '';
    if (/^RL_(car\d|police_vehicle)/.test(name) && !hasAncestor(o, /^RL_(car|police)/)) {
      vehicleNodes.push(o);
      o.traverse((m) => { m.userData.inVehicle = true; });
      return;
    }
    if (/^RL_(tree|palm)/.test(name) && !hasAncestor(o, /^RL_(tree|palm)/)) {
      const bb = new THREE.Box3().setFromObject(o);
      if (bb.max.y - bb.min.y > 2) addCircle((bb.min.x + bb.max.x) / 2, (bb.min.z + bb.max.z) / 2, 0.45);
      return;
    }
    if (/^RL_(traffic_light|street_bin|cafe_table)/.test(name)) {
      const bb = new THREE.Box3().setFromObject(o);
      addCircle((bb.min.x + bb.max.x) / 2, (bb.min.z + bb.max.z) / 2,
        /cafe_table/.test(name) ? 0.62 : 0.3);
      return;
    }
    if (/^RL_cafe_shop/.test(name)) {
      // The cafe building itself is missing from colliders.json.
      const bb = new THREE.Box3().setFromObject(o);
      const w = bb.max.x - bb.min.x, d = bb.max.z - bb.min.z;
      if (w > 3 && w < 34 && d > 3 && d < 34)
        boxes.push({ x: (bb.min.x + bb.max.x) / 2, z: (bb.min.z + bb.max.z) / 2, w, d, ry: 0, cafe: true });
    }
  });
  const m4 = new THREE.Matrix4(), v = new THREE.Vector3();
  root.traverse((o) => {
    if (!o.isInstancedMesh || !o.geometry) return;
    const mats = (Array.isArray(o.material) ? o.material : [o.material]).map((m) => m?.name || '').join(' ');
    if (/wheel/i.test(mats)) return;
    o.geometry.computeBoundingBox();
    const b = o.geometry.boundingBox;
    const corners = [];
    for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y])
      for (const z of [b.min.z, b.max.z]) corners.push([x, y, z]);
    const isCar = /car/i.test(mats);
    for (let i = 0; i < o.count; i++) {
      o.getMatrixAt(i, m4); m4.premultiply(o.matrixWorld);
      let mnx = 1e9, mny = 1e9, mnz = 1e9, mxx = -1e9, mxy = -1e9, mxz = -1e9;
      for (const c of corners) {
        v.set(c[0], c[1], c[2]).applyMatrix4(m4);
        mnx = Math.min(mnx, v.x); mxx = Math.max(mxx, v.x);
        mny = Math.min(mny, v.y); mxy = Math.max(mxy, v.y);
        mnz = Math.min(mnz, v.z); mxz = Math.max(mxz, v.z);
      }
      const cx = (mnx + mxx) / 2, cz = (mnz + mxz) / 2;
      const h = mxy - mny, fx = mxx - mnx, fz = mxz - mnz;
      if (!Number.isFinite(cx + cz + h)) continue;
      if (isCar && h > 0.7 && h < 2.4 && Math.max(fx, fz) > 2.4) {
        const e = m4.elements;
        boxes.push({ x: cx, z: cz, w: clamp(Math.min(fx, fz), 1.5, 2.2),
          d: clamp(Math.max(fx, fz), 3.4, 5.2), ry: Math.atan2(e[8], e[10]) });
        continue;
      }
      const gy = groundHeight(cx, cz);
      if (h < 2.1 || mny > gy + 1.1 || mny < gy - 2.5) continue; // decals, awnings, windows, roofs
      if (Math.max(fx, fz) > 11 || Math.min(fx, fz) < 0.05) continue; // structures / cards edge-on
      addCircle(cx, cz, Math.max(fx, fz) <= 1.4 ? clamp(Math.max(fx, fz) / 2, 0.13, 0.4) : 0.38);
    }
  });
  return { boxes, circles, vehicleNodes };
}
function prepareMap(root, cast = true) {
  const discSpots = [];
  const cullables = [];
  root.updateMatrixWorld(true);
  if (cast) root.userData.solids = extractSolids(root);
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.receiveShadow = true;
    // Medium shadows: unique meshes (buildings, house, cafe) cast; instanced
    // batches (thousands of jungle trees/props in one draw, culled as a whole
    // chunk) and transparent foliage/water do not -- they would re-render
    // most of the chunk into the shadow map for blobby tree shadows.
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    o.castShadow = cast && !o.isInstancedMesh && !mats.some((m) => m?.transparent);
    // Roads/ground at a grazing angle are where a phone looks worst; 4x
    // anisotropic filtering is the cheapest big win available.
    for (const m of mats) { if (m?.map) m.map.anisotropy = MAX_ANISO; tuneMaterial(m, o.name); }
    // Large flat meshes are ground/road/sand (names are stripped in most
    // chunks, geometry is the reliable signal). Buildings are tall, props
    // are small; neither gets the ground shader.
    if (!o.isInstancedMesh && o.geometry) {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const bb = o.geometry.boundingBox, sx = bb.max.x - bb.min.x,
        sy = bb.max.y - bb.min.y, sz = bb.max.z - bb.min.z;
      const namedGround = mats.some((m) => /roadsgound|roadsground|sidewalk/i.test(m?.name || ''));
      if (namedGround || (sy < 3.2 && sx > 26 && sz > 10 && bb.max.y < 4)) {
        for (const m of mats) groundDetail(m);
      } else if (sy > 5 && sx + sz > 8) {
        // Tall structure: facade grime/slab detail (never foliage/glass,
        // their materials are tuned separately and streaks would look wrong).
        for (const m of mats) {
          if (m && !FOLIAGE.test(m.name || '') && !GLASSY.test(m.name || '')) wallDetail(m);
        }
      }
    }
    o.matrixAutoUpdate = false; o.updateMatrix();
    // Instanced trees cast no shadow (chunk re-render cost), so on Low the
    // jungle floats on flat green. Collect trunk bases for one instanced
    // contact-disc draw per chunk instead -- grounded, ~free.
    if (cast && o.isInstancedMesh && FOLIAGE.test(`${o.name} ${mats.map((m) => m?.name).join(' ')}`)) {
      const e = o.instanceMatrix.array, n = o.count;
      // Per-tree tint variation (pass 4): thousands of identical green cards
      // read as plastic; a deterministic hash of position shifts each tree
      // toward yellow-green or deep green. One-time, no extra draw.
      if (!o.instanceColor) {
        const col = new THREE.Color();
        for (let i = 0; i < n; i++) {
          const j = i * 16, hx = Math.sin(e[j + 12] * 12.9898 + e[j + 14] * 78.233) * 43758.5453;
          const h = hx - Math.floor(hx), h2 = (h * 7.31) % 1;
          col.setRGB(0.82 + h * 0.38, 0.88 + h2 * 0.26, 0.78 + h * 0.24);
          o.setColorAt(i, col);
        }
        if (o.instanceColor) o.instanceColor.needsUpdate = true;
      }
      const stride = Math.max(1, Math.floor(n / 900));
      for (let i = 0; i < n; i += stride) {
        const j = i * 16, x = e[j + 12], y = e[j + 13], z = e[j + 14];
        if (!Number.isFinite(x + y + z) || y < -2) continue;
        const sc = Math.hypot(e[j], e[j + 1], e[j + 2]) || 1;
        discSpots.push([x, Math.max(y, groundHeight(x, z)) + 0.07, z,
          clamp(1.5 * sc, 1.1, 4.2)]);
      }
    }
  });
  // Distance culling list: small meshes (props, furniture, signs) are most
  // of the ~350 draws per chunk and invisible past ~150 m in fog. Buildings
  // and ground (large bbox) always draw. Toggled in updateStreaming.
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.userData.inVehicle || !o.geometry?.boundingBox) return;
    const bb = o.geometry.boundingBox;
    const size = new THREE.Vector3(); bb.getSize(size);
    const scale = new THREE.Vector3(); o.getWorldScale(scale);
    const diag = Math.hypot(size.x * scale.x, size.y * scale.y, size.z * scale.z);
    if (diag > 80) return; // pass 5: mid structures cull too, past fog usefulness
    const c = new THREE.Vector3(); bb.getCenter(c); o.localToWorld(c);
    cullables.push({ o, x: c.x, z: c.z, r: diag / 2, diag });
  });
  root.userData.cullables = cullables;
  if (discSpots.length) {
    const discs = new THREE.InstancedMesh(discGeo, discMat, discSpots.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion()
      .setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
    discSpots.forEach(([x, y, z, r], i) => {
      m4.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(r, r, 1));
      discs.setMatrixAt(i, m4);
    });
    discs.renderOrder = 2; discs.matrixAutoUpdate = false; discs.updateMatrix();
    root.add(discs);
  }
  return root;
}
function disposeGroup(root) {
  root.traverse((o) => {
    o.geometry?.dispose();
    const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of ms) { for (const v of Object.values(m)) if (v?.isTexture) v.dispose(); m.dispose(); }
  });
  root.removeFromParent();
}


// Parked city cars are real, separable named groups in the chunks
// (RL_car*/RL_police_vehicle*), so they are genuinely drivable — no fake
// replacement cars. Driving one detaches it from its chunk so streaming
// can never delete the car under Ryan; a reloaded chunk hides its copy.
const MAP_CAR_NOSE = 0; // verified in QA renders: model nose is local +Z
function registerMapVehicle(node, chunkId) {
  if (S.takenVehicles.has(node.name) || S.vehicles.some((v) => v.id === node.name)) {
    node.visible = false; return;
  }
  const bb = new THREE.Box3().setFromObject(node);
  const span = [bb.max.x - bb.min.x, bb.max.z - bb.min.z];
  S.vehicles.push({
    id: node.name, chunkId, group: node, own: false,
    x: node.position.x, z: node.position.z, baseY: node.position.y,
    heading: node.rotation.y + MAP_CAR_NOSE, yawOffset: -MAP_CAR_NOSE,
    speed: 0, w: 1.9, d: clamp(Math.max(...span) + 0.5, 4.0, 5.1),
    label: /police/.test(node.name) ? 'police car' : 'car',
  });
}
function unregisterChunk(chunkId) {
  S.vehicles = S.vehicles.filter((v) => v.chunkId !== chunkId || S.takenVehicles.has(v.id));
  S.chunkSolids.delete(chunkId);
  rebuildSolidIndex();
}

async function loadChunk(meta) {
  if (S.loaded.has(meta.id) || S.loadingIds.has(meta.id)) return;
  S.loadingIds.add(meta.id);
  try {
    const g = prepareMap(await loadGLB(manifestUrl(meta.file)));
    scene.add(g);
    S.loaded.set(meta.id, g);
    if (g.userData.solids) {
      S.chunkSolids.set(meta.id, g.userData.solids);
      for (const node of g.userData.solids.vehicleNodes) registerMapVehicle(node, meta.id);
      rebuildSolidIndex();
    }
  } catch (err) {
    console.warn('[chunks] failed', meta.id, meta.file, err);
    S.failedIds.add(meta.id); // don't hammer a missing file every 0.4 s
  } finally { S.loadingIds.delete(meta.id); }
}

let chunkTimer = 0;
function updateStreaming(dt) {
  chunkTimer -= dt;
  if (chunkTimer > 0 || !S.manifest) return;
  chunkTimer = 0.4;
  const q = QUALITY[S.quality];
  const p = S.mode === 'car' ? S.car : S.player;
  const chunks = S.manifest.chunks || [];
  const have = new Set([...S.loaded.keys(), ...S.loadingIds]);
  const { toLoad, toUnload } = selectChunks(p.x, p.z, chunks, have, q.loadR, q.unloadR);
  for (const id of toUnload) { const g = S.loaded.get(id); if (g) { unregisterChunk(id); disposeGroup(g); S.loaded.delete(id); } }
  // Hide small props beyond fog-useful distance (see prepareMap).
  // Tiered by size (pass 4): a 2 m prop is sub-pixel past ~90 m on a phone
  // even though fog would let a building show at 235 m. Biggest draw-call
  // saving left without touching layout or visible detail.
  const med = S.quality === 'Medium';
  for (const g of S.loaded.values()) {
    for (const c of g.userData.cullables || []) {
      const cullR = c.diag < 3 ? (med ? 135 : 92)
        : c.diag < 10 ? (med ? 185 : 122)
        : c.diag < 30 ? (med ? 235 : 150) : (med ? 360 : 265);
      const d = Math.hypot(c.x - p.x, c.z - p.z);
      c.o.visible = d < cullR + c.r;
    }
  }
  // Max 2 concurrent loads; nearest first (selectChunks sorts).
  for (const id of toLoad) {
    if (S.loadingIds.size >= 2) break;
    if (!S.failedIds.has(id)) loadChunk(chunks.find((c) => c.id === id));
  }
}

// ---------- input ----------
const keys = new Set();
const hold = { gas: false, brake: false, left: false, right: false, hand: false };
let joy = null;   // {id, ox, oy, vec}
let look = null;  // {id, lx, ly}

addEventListener('keydown', (e) => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  keys.add(e.code);
  if (e.code === 'Escape' || e.code === 'KeyP') togglePause();
  if (S.paused) return;
  if (e.code === 'KeyJ' || e.code === 'Enter') doAction();
  if (e.code === 'KeyK') doHit();
  if (e.code === 'KeyL') doDodge();
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => { keys.clear(); Object.keys(hold).forEach((k) => (hold[k] = false)); });

function bindHold(id, key) {
  const el = $(id);
  const on = (e) => { e.preventDefault(); hold[key] = true; el.classList.add('on'); };
  const off = (e) => { e.preventDefault(); hold[key] = false; el.classList.remove('on'); };
  el.addEventListener('pointerdown', on);
  for (const t of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(t, off);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}
function bindTap(id, fn) {
  const el = $(id);
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.classList.add('on'); fn(); });
  for (const t of ['pointerup', 'pointercancel', 'pointerleave'])
    el.addEventListener(t, () => el.classList.remove('on'));
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}
bindHold('btn-gas', 'gas'); bindHold('btn-brake', 'brake');
bindHold('btn-left', 'left'); bindHold('btn-right', 'right'); bindHold('btn-hand', 'hand');
bindTap('btn-action', () => doAction());
bindTap('btn-getout', () => doAction());
bindTap('btn-hit', () => doHit());
bindTap('btn-dodge', () => doDodge());
$('pause-btn').addEventListener('click', () => togglePause(true));
$('resume').addEventListener('click', () => togglePause(false));
$('pause-mute').addEventListener('click', (e) => { if (story) e.target.textContent = `Sound: ${story.toggleMute() ? 'Off' : 'On'}`; });
$('pause-subs').addEventListener('click', (e) => { if (story) e.target.textContent = `Subtitles: ${story.toggleSubs() ? 'Large' : 'Normal'}`; });
$('pause-menu').addEventListener('click', () => { togglePause(false); story?.stopStory(); story?.openMenu(); });
$('quality').addEventListener('click', () => {
  S.quality = S.quality === 'Low' ? 'Medium' : 'Low';
  applyQuality(); chunkTimer = 0;
});

const canvas = $('game');
canvas.addEventListener('pointerdown', (e) => {
  if (S.paused || !S.ready) return;
  canvas.setPointerCapture?.(e.pointerId);
  // CONTROLS.md: joystick appears where the left thumb lands.
  if (S.mode === 'foot' && e.clientX < innerWidth * 0.48 && !joy) {
    joy = { id: e.pointerId, ox: e.clientX, oy: e.clientY, vec: { x: 0, y: 0, mag: 0 } };
    const j = $('joy');
    j.classList.remove('hidden');
    j.style.left = `${e.clientX}px`; j.style.top = `${e.clientY}px`;
    $('joy-knob').style.transform = 'translate(-50%,-50%)';
  } else if (!look) {
    look = { id: e.pointerId, lx: e.clientX, ly: e.clientY };
  }
});
canvas.addEventListener('pointermove', (e) => {
  if (joy?.id === e.pointerId) {
    const dx = e.clientX - joy.ox, dy = e.clientY - joy.oy;
    joy.vec = joystickVector(dx, dy, 62);
    const len = Math.hypot(dx, dy), cap = Math.min(len, 62);
    const kx = len ? (dx / len) * cap : 0, ky = len ? (dy / len) * cap : 0;
    $('joy-knob').style.transform = `translate(calc(-50% + ${kx}px), calc(-50% + ${ky}px))`;
  } else if (look?.id === e.pointerId) {
    S.camYaw -= (e.clientX - look.lx) * 0.0052;   // drag right = look right
    S.camPitch = clamp(S.camPitch + (e.clientY - look.ly) * 0.004, 0.05, 1.05);
    look.lx = e.clientX; look.ly = e.clientY; S.lastLook = S.time;
  }
});
const endPointer = (e) => {
  if (joy?.id === e.pointerId) { joy = null; $('joy').classList.add('hidden'); }
  if (look?.id === e.pointerId) look = null;
};
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);

function togglePause(force) {
  if (!S.ready) return;
  S.paused = force !== undefined ? force : !S.paused;
  $('pause').classList.toggle('hidden', !S.paused);
}
document.addEventListener('visibilitychange', () => { if (document.hidden && S.ready) togglePause(true); });

// ---------- actions ----------
const near = (ax, az, bx, bz, r) => Math.hypot(ax - bx, az - bz) <= r;
function toast(text, secs = 2.6) { S.toast = text; S.toastUntil = S.time + secs; }

function nearestVehicle(maxD = 3.6) {
  let best = null, bd = maxD;
  for (const v of S.vehicles) {
    const d = Math.hypot(v.x - S.player.x, v.z - S.player.z);
    if (d < bd) { bd = d; best = v; }
  }
  return best;
}
function doAction() {
  if (!S.ready || S.paused) return;
  if (story?.controlsLocked || story?.menuOpen) return;
  if (S.mode === 'car') {
    if (Math.abs(S.car.speed) < 1.2) exitCar();
    else toast('Stop the car first');
    return;
  }
  const v = nearestVehicle();
  if (v) enterCar(v);
  else if (near(S.player.x, S.player.z, S.cafe[0], S.cafe[1], 9))
    toast("Mira's Cafe", 2.4);
}
function enterCar(veh = ownVehicle) {
  if (!veh.own && veh.group && !S.takenVehicles.has(veh.id)) {
    scene.attach(veh.group); // streaming must never delete the driven car
    S.takenVehicles.add(veh.id);
  }
  S.activeVehicle = veh; S.car = veh;
  S.mode = 'car'; S.car.speed = 0; S.car.steer = 0; S.car.throttle = 0; S.car.brakeIn = 0;
  footVel = { vx: 0, vz: 0 }; footAccel = 0;
  joy = null; $('joy').classList.add('hidden');
  ryan.group.visible = false;
  $('foot-buttons').classList.add('hidden');
  $('car-buttons').classList.remove('hidden');
  $('speedo').classList.remove('hidden');
  S.camYaw = S.car.heading;
  S.camPitch = Math.min(S.camPitch, 0.24); // lower chase view: less roof in frame leaving the carport
  story?.sfx?.('door'); story?.sfx?.('engine_start');
  toast(veh.own ? 'GAS drive · BRAKE stop / reverse' : 'GAS drive · BRAKE stop / reverse');
}
function exitCar() {
  const veh = S.activeVehicle || ownVehicle;
  // Try both sides and take the first spot that is actually clear, so Ryan
  // never steps out inside a wall, a tree or another car.
  let placed = null;
  for (const side of [1, -1]) {
    const [rx, rz] = [-Math.cos(veh.heading) * side, Math.sin(veh.heading) * side];
    const want = { x: veh.x + rx * 2.1, z: veh.z + rz * 2.1 };
    const q = resolveSolidAt(want.x, want.z, 0.38);
    if (Math.hypot(q.x - want.x, q.z - want.z) < 0.7) { placed = q; break; }
    placed = placed || q;
  }
  const p = clampToBounds(placed.x, placed.z, S.bounds);
  Object.assign(S.player, { x: p.x, z: p.z, heading: veh.heading, speed: 0 });
  veh.speed = 0;
  S.activeVehicle = null; S.car = ownVehicle;
  footVel = { vx: 0, vz: 0 }; footAccel = 0;
  S.mode = 'foot'; S.autoDrive = false;
  ryan.group.visible = true;
  $('foot-buttons').classList.remove('hidden');
  $('car-buttons').classList.add('hidden');
  $('speedo').classList.add('hidden');
  story?.sfx?.('door');
}
function doHit() { if (!S.ready || S.paused || story?.controlsLocked || story?.menuOpen) return;
  if (S.mode === 'foot' && S.hitT <= 0) { S.hitT = 1; story?.onHit(); } }
function doDodge() {
  if (!S.ready || S.paused || story?.controlsLocked || story?.menuOpen || S.mode !== 'foot' || S.dodgeT > 0) return;
  S.dodgeT = 1;
  const v = moveInput();
  const d = v.mag > 0.05 ? v.dir : forward(S.player.heading).map((n) => -n);
  S.dodgeVel = { x: d[0] * 7, z: d[1] * 7 };
}

// ---------- movement ----------
function moveInput() {
  let ix = 0, iy = 0, mag = 0;
  if (joy && joy.vec.mag > 0) { ix = joy.vec.x; iy = joy.vec.y; mag = joy.vec.mag; }
  else {
    const f = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    const r = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    if (f || r) {
      const len = Math.hypot(f, r);
      mag = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 1 : 0.62;
      ix = (r / len) * mag; iy = (-f / len) * mag;
    }
  }
  if (!mag) return { dir: [0, 0], mag: 0 };
  const [fx, fz] = forward(S.camYaw);
  const [rx, rz] = [-Math.cos(S.camYaw), Math.sin(S.camYaw)]; // camera right
  let dx = fx * -iy + rx * ix, dz = fz * -iy + rz * ix;
  const len = Math.hypot(dx, dz) || 1;
  return { dir: [dx / len, dz / len], mag };
}

// On-foot velocity lives here (not in S.player) so story staging/teleports
// can zero it without touching the saved player state shape.
let footVel = { vx: 0, vz: 0 }, footAccel = 0, footY = null; // smoothed visual ground Y (pass 9)
function updateFoot(dt) {
  const v = moveInput();
  const prevSpeed = S.player.speed;
  // Uphill genuinely slows him, downhill helps a little (hill is steep).
  const slope = v.mag > 0 ? slopeAlong(S.player.x, S.player.z, v.dir[0], v.dir[1]) : 0;
  const mag = v.mag * clamp(1 - slope * 0.52, 0.52, 1.14);
  const step = footStep({ ...footVel, heading: S.player.heading }, v.dir, mag, dt);
  footVel = { vx: step.vx, vz: step.vz };
  S.player.heading = step.heading;
  S.player.speed = step.speed;
  footAccel += ((dt > 0 ? (step.speed - prevSpeed) / dt : 0) - footAccel) * dampFactor(7, dt);
  if (v.mag > 0 && S.time - S.lastLook > 2.2) {
    // Camera recentres behind movement, brisker at a run, unless just looked.
    const rate = lerp(0.55, 1.15, clamp(step.speed / 6.5, 0, 1));
    S.camYaw = lerpAngle(S.camYaw, S.player.heading, dampFactor(rate, dt));
  }
  let vx = step.vx, vz = step.vz;
  if (S.dodgeT > 0 && S.dodgeVel) { vx += S.dodgeVel.x * S.dodgeT; vz += S.dodgeVel.z * S.dodgeT; }
  const wantX = S.player.x + vx * dt, wantZ = S.player.z + vz * dt;
  let p = resolveSolidAt(wantX, wantZ, 0.38);
  p = clampToBounds(p.x, p.z, S.bounds);
  // Ran into a wall: bleed the stored velocity so he does not keep grinding
  // at full speed into it (tangential slide still works via the push-out).
  const moved = Math.hypot(p.x - S.player.x, p.z - S.player.z);
  const wanted = Math.hypot(wantX - S.player.x, wantZ - S.player.z);
  if (wanted > 1e-4 && moved < wanted * 0.35) { footVel.vx *= 0.45; footVel.vz *= 0.45; }
  if (!isLand(p.x, p.z, S.landTris)) { // shoreline: slide along it, never walk on sea
    if (isLand(p.x, S.player.z, S.landTris)) p = { x: p.x, z: S.player.z };
    else if (isLand(S.player.x, p.z, S.landTris)) p = { x: S.player.x, z: p.z };
    else p = { x: S.player.x, z: S.player.z };
  }
  S.player.x = p.x; S.player.z = p.z;
  S.hitT = Math.max(0, S.hitT - dt / 0.38);
  S.hurtT = Math.max(0, S.hurtT - dt / 0.42);
  S.dodgeT = Math.max(0, S.dodgeT - dt / 0.42);
  const gy = groundHeight(p.x, p.z);
  // Smooth the visual Y over terrain steps/rim (snap on teleports) so
  // climbing the hill does not jitter Ryan/camera frame to frame.
  footY = (footY === null || Math.abs(gy - footY) > 2.5) ? gy
    : footY + (gy - footY) * dampFactor(14, dt);
  ryan.group.position.set(p.x, footY, p.z);
  // Lean into the slope he stands on (half the gradient: full looks drunk).
  const [fx2, fz2] = forward(S.player.heading);
  ryan.group.rotation.order = 'YXZ';
  ryan.group.rotation.y = S.player.heading;
  ryan.group.rotation.x = -Math.atan(slopeAlong(p.x, p.z, fx2, fz2)) * 0.45;
  ryan.group.rotation.z = Math.atan(slopeAlong(p.x, p.z, -fz2, fx2)) * 0.35;
  ryan.animate({ speed: S.player.speed, dt, hitT: S.hitT, hurtT: S.hurtT, dodgeT: S.dodgeT,
    turn: step.turn, accel: footAccel, time: S.time,
    pose: S.player.speed > 0.7 ? undefined : story?.pose });
}

function updateCar(dt) {
  const input = {
    gas: hold.gas || keys.has('KeyW') || keys.has('ArrowUp') || S.autoDrive ? 1 : 0,
    brake: hold.brake || keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0,
    steer: ((hold.right || keys.has('KeyD') || keys.has('ArrowRight')) ? 1 : 0)
         - ((hold.left || keys.has('KeyA') || keys.has('ArrowLeft')) ? 1 : 0),
    handbrake: hold.hand || keys.has('Space'),
  };
  const before = { ...S.car };
  const [cfx, cfz] = forward(S.car.heading);
  input.slope = slopeAlong(S.car.x, S.car.z, cfx, cfz) * Math.sign(S.car.speed || 1);
  S.carBraking = !!input.brake && S.car.speed > 0.4;
  S.carHand = !!input.handbrake; S.carGas = !!input.gas;
  // Substep so a fast car cannot tunnel through a trunk between frames.
  const steps = Math.max(1, Math.ceil(Math.abs(S.car.speed) * dt / 0.55));
  let hitWorld = false;
  for (let i = 0; i < steps; i++) {
    const prevX = S.car.x, prevZ = S.car.z;
    Object.assign(S.car, carStep(S.car, input, dt / steps));
    if (!isLand(S.car.x, S.car.z, S.landTris)) { S.car.x = prevX; S.car.z = prevZ; hitWorld = true; break; }
    const [sfx2, sfz2] = forward(S.car.heading);
    for (const off of [1.35, -1.35, 0]) {
      const cx = S.car.x + sfx2 * off, cz = S.car.z + sfz2 * off;
      const r = resolveSolidAt(cx, cz, off === 0 ? 1.0 : 0.92, { skipVehicle: S.activeVehicle });
      if (r.hit) { S.car.x += r.x - cx; S.car.z += r.z - cz; hitWorld = true; }
    }
    if (hitWorld) break;
  }
  const hit = hitWorld; // nose/centre/tail circles vs the solid world, above
  if (hit) { if (Math.abs(before.speed) > 6) { camShake = Math.min(0.5, Math.abs(before.speed) * 0.016); story?.sfx?.('punch_heavy'); }
    S.car.speed *= Math.abs(before.speed) > 8 ? 0.18 : 0.45; } // scrub speed, don't bounce
  const c = clampToBounds(S.car.x, S.car.z, S.bounds);
  if (c.x !== S.car.x || c.z !== S.car.z) S.car.speed *= 0.5;
  S.car.x = c.x; S.car.z = c.z;
  S.player.x = S.car.x; S.player.z = S.car.z;
  if (S.time - S.lastLook > 1.6 && Math.abs(S.car.speed) > 2) {
    // Follow rate grows with speed; frame-rate independent like the rest.
    const rate = lerp(0.9, 2.1, clamp(Math.abs(S.car.speed) / 38, 0, 1));
    S.camYaw = lerpAngle(S.camYaw, S.car.speed >= 0 ? S.car.heading : S.car.heading + Math.PI, dampFactor(rate, dt));
  }
  $('speedo-num').textContent = Math.round(Math.abs(S.car.speed) * 3.6);
  $('btn-getout').classList.toggle('hidden', Math.abs(S.car.speed) >= 1.2);
}

const camPos = new THREE.Vector3(), camGoal = new THREE.Vector3();
let camShake = 0; // collision impulse (pass 7), decays fast, never in dialogue cam
const lookPos = new THREE.Vector3(), lookGoal = new THREE.Vector3();
let camInit = false;
// Frame-rate independent smoothing (dt*k lerp feels different at 30 vs 90 fps).
const damp = (k, dt) => 1 - Math.exp(-k * dt);
// Camera collision, cheap version: if the camera point is inside a building
// footprint, pull it toward the subject until it is clear. Found by QA
// screenshot, not theory -- Ryan's car is parked 6 m from his house, so the
// 9 m chase camera started INSIDE the house and the screen was roof beams.
// Footprints only (no heights), so it also pulls in over a low roof; that is
// the safe direction on a phone.
function keepCameraClear(pos, p) {
  const baseY = groundHeight(p.x, p.z) + 1.7;
  if (!resolveCollisions(pos.x, pos.z, 0.5, queryColliders(S.solidIndex, pos.x, pos.z, 3).boxes).hit) return;
  for (const t of [0.82, 0.68, 0.55, 0.43, 0.32, 0.22, 0.14]) {
    const x = p.x + (pos.x - p.x) * t, z = p.z + (pos.z - p.z) * t;
    // Lower with the pull-in too, or a blocked camera ends up hovering over
    // the carport roof looking at shingles instead of the car.
    if (!resolveCollisions(x, z, 0.5, queryColliders(S.solidIndex, x, z, 3).boxes).hit) {
      pos.x = x; pos.z = z; pos.y = baseY + (pos.y - baseY) * t; return;
    }
  }
  pos.x = p.x; pos.z = p.z;
}
function updateCamera(dt) {
  if (story?.cam) { const c = story.cam; // staged dialogue framing
    camGoal.set(c.x, c.y, c.z); lookGoal.set(c.lx, c.ly, c.lz);
    if (!camInit) { camPos.copy(camGoal); lookPos.copy(lookGoal); camInit = true; }
    if (Math.abs(camera.fov - 46) > 0.05) { camera.fov = lerp(camera.fov, 46, damp(4, dt)); camera.updateProjectionMatrix(); }
    camPos.lerp(camGoal, damp(3.5, dt)); lookPos.lerp(lookGoal, damp(5, dt));
    camera.position.copy(camPos); camera.lookAt(lookPos);
    followSky(S.player.x, S.player.z); return; }
  const inCar = S.mode === 'car';
  const p = inCar ? S.car : S.player;
  const speedK = inCar ? clamp(Math.abs(S.car.speed) / 38, 0, 1) : 0;
  const runK = inCar ? 0 : clamp((S.player.speed - 2.4) / 4.1, 0, 1);
  const wantDist = inCar ? lerp(7.6, 11.8, speedK) : lerp(5.4, 6.2, runK);
  // Pull back slowly, come back in quicker: lag sells speed, delay annoys.
  S.camDist = lerp(S.camDist, wantDist, damp(wantDist > S.camDist ? 1.9 : 3.2, dt));
  // Speed feel: FOV opens with speed (car 62 -> 73, run 62 -> 65), eased
  // asymmetrically so it never snaps. No shake, no fake motion blur.
  const wantFov = 62 + (inCar ? Math.pow(speedK, 1.6) * 11 : runK * 3);
  if (Math.abs(camera.fov - wantFov) > 0.02) {
    camera.fov = lerp(camera.fov, wantFov, damp(wantFov > camera.fov ? 1.8 : 3.0, dt));
    camera.updateProjectionMatrix();
  }
  const [fx, fz] = forward(S.camYaw);
  const horiz = Math.cos(S.camPitch) * S.camDist;
  const pGround = groundHeight(p.x, p.z);
  camGoal.set(p.x - fx * horiz, pGround + 1.7 + Math.sin(S.camPitch) * S.camDist, p.z - fz * horiz);
  // Never sink into the hill behind him either.
  camGoal.y = Math.max(camGoal.y, groundHeight(camGoal.x, camGoal.z) + 0.7);
  // Look ahead of the subject, further at speed; in the car also glance
  // into the turn so the road you are steering toward opens up.
  const ahead = inCar ? 2.4 + speedK * 5 : lerp(2.0, 2.9, runK);
  const glance = inCar ? (S.car.steer || 0) * speedK * 2.2 : 0;
  const [rx, rz] = [-Math.cos(S.camYaw), Math.sin(S.camYaw)]; // camera right
  lookGoal.set(p.x + fx * ahead + rx * glance, pGround + (inCar ? 1.45 : 1.7), p.z + fz * ahead + rz * glance);
  if (!camInit) { camPos.copy(camGoal); lookPos.copy(lookGoal); camInit = true; }
  keepCameraClear(camGoal, p);
  // A little more lag at a run / at car speed, tight when slow and precise.
  camPos.lerp(camGoal, damp(inCar ? lerp(6.5, 4.8, speedK) : lerp(7, 5.6, runK), dt));
  keepCameraClear(camPos, p); // smoothing must not drag it through a wall either
  lookPos.lerp(lookGoal, damp(9, dt));
  camera.position.copy(camPos);
  if (camShake > 0.002) { // thud, not earthquake: ~1-2 cm at speed, gone in 0.3 s
    camera.position.y += Math.sin(S.time * 72) * camShake * 0.045;
    camera.position.x += Math.sin(S.time * 59 + 1.7) * camShake * 0.03;
    camShake *= Math.exp(-9 * dt);
  } else if (!inCar && runK > 0.05) {
    camera.position.y += Math.sin(S.time * (6.5 + S.player.speed * 0.85)) * 0.022 * runK; // run bob
  }
  camera.lookAt(lookPos);
  followSky(p.x, p.z);
}
// Sky dome, sun, fill, water sheet and motes all ride with the subject.
function followSky(x, z) {
  const gy = groundHeight(x, z);
  foliagePlayer.value.set(x, gy + 1.2, z);
  sky.position.set(x, gy, z);
  sun.position.set(x + SUN_OFF.x, gy + SUN_OFF.y, z + SUN_OFF.z);
  sun.target.position.set(x, gy, z);
  fill.position.set(x - 70, gy + 46, z - 55);
  fill.target.position.set(x, gy, z);
  water.position.x = Math.round(x / 64) * 64;
  water.position.z = Math.round(z / 64) * 64;
}

// ---------- HUD ----------
function updatePrompt() {
  let text = '', label = 'ACTION';
  if (S.mode === 'car') {
    text = Math.abs(S.car.speed) < 1.2 ? 'Tap Get Out' : '';
  } else if (nearestVehicle()) {
    const v = nearestVehicle();
    label = 'Car'; text = v.own ? 'Tap ACTION — Get in your car' : `Tap ACTION — Drive this ${v.label || 'car'}`;
  } else if (near(S.player.x, S.player.z, S.cafe[0], S.cafe[1], 9)) {
    label = 'Cafe'; text = "Mira's Cafe";
  } else if (S.time < 14 && !story?.active) {
    text = 'Left thumb: walk · push far: run';
  }
  if (S.time < S.toastUntil) text = S.toast;
  $('prompt').textContent = text;
  $('btn-action').textContent = label;
}

const mm = $('minimap').getContext('2d');
function drawMinimap() {
  const W = 176, H = 132, [x0, z0, x1, z1] = S.bounds, pad = 8;
  const sx = (W - pad * 2) / (x1 - x0), sz = (H - pad * 2) / (z1 - z0), sc = Math.min(sx, sz);
  const ox = (W - (x1 - x0) * sc) / 2, oy = (H - (z1 - z0) * sc) / 2;
  const X = (x) => ox + (x - x0) * sc, Y = (z) => oy + (z - z0) * sc; // -z (north) up
  mm.clearRect(0, 0, W, H);
  const sea = mm.createLinearGradient(0, 0, 0, H);
  sea.addColorStop(0, '#1a5a80'); sea.addColorStop(1, '#0e3a5c');
  mm.fillStyle = sea; mm.fillRect(0, 0, W, H);
  // Island = union of chunk bounds (road-less, honest, cheap), with a pale
  // shore line drawn first so the coast reads at a glance on a phone.
  const chunks = (S.manifest?.chunks || []).filter((c) => c.bounds);
  const land = (grow) => {
    if (!chunks.length) return mm.fillRect(X(x0) - grow, Y(z0) - grow, (x1 - x0) * sc + grow * 2, (z1 - z0) * sc + grow * 2);
    for (const c of chunks)
      mm.fillRect(X(c.bounds[0]) - grow, Y(c.bounds[1]) - grow,
        (c.bounds[2] - c.bounds[0]) * sc + grow * 2, (c.bounds[3] - c.bounds[1]) * sc + grow * 2);
  };
  mm.fillStyle = '#cbbd8f'; land(1.6);
  const grass = mm.createLinearGradient(0, 0, W, H);
  grass.addColorStop(0, '#4a7a4e'); grass.addColorStop(1, '#33593c');
  mm.fillStyle = grass; land(0);
  mm.strokeStyle = 'rgba(255,255,255,.16)'; mm.lineWidth = 1;
  for (const c of chunks) if (S.loaded.has(c.id))
    mm.strokeRect(X(c.bounds[0]), Y(c.bounds[1]), (c.bounds[2] - c.bounds[0]) * sc, (c.bounds[3] - c.bounds[1]) * sc);
  // North mark (map is north-up and never rotates).
  mm.fillStyle = 'rgba(6,20,34,.72)';
  mm.beginPath(); mm.arc(W - 13, 13, 9, 0, 7); mm.fill();
  mm.fillStyle = '#eaf4fb'; mm.font = '800 10px sans-serif'; mm.textAlign = 'center';
  mm.fillText('N', W - 13, 16.5);
  // Mira's Cafe gold pin + car + player arrow, all with a dark keyline.
  const dot = (x, z, col, r) => { mm.fillStyle = col; mm.beginPath(); mm.arc(X(x), Y(z), r, 0, 7); mm.fill(); mm.strokeStyle = '#071423'; mm.lineWidth = 1.4; mm.stroke(); };
  mm.fillStyle = 'rgba(232,182,76,.35)';
  mm.beginPath(); mm.arc(X(S.cafe[0]), Y(S.cafe[1]), 9, 0, 7); mm.fill();
  dot(S.cafe[0], S.cafe[1], '#e8b64c', 5.5);
  mm.fillStyle = '#2a1c04'; mm.font = '800 8.5px sans-serif';
  mm.fillText('M', X(S.cafe[0]), Y(S.cafe[1]) + 3);
  dot(-424.5, 251, '#dfe9f2', 3.2); // Ryan's house
  if (!(S.mode === 'car' && S.activeVehicle?.own)) dot(ownVehicle.x, ownVehicle.z, '#57d7e8', 3.5);
  const p = S.mode === 'car' ? S.car : S.player;
  const a = Math.atan2(Math.cos(p.heading), Math.sin(p.heading));
  mm.save(); mm.translate(X(p.x), Y(p.z)); mm.rotate(a);
  mm.fillStyle = '#fff'; mm.strokeStyle = '#071423'; mm.lineWidth = 1.4;
  mm.beginPath(); mm.moveTo(8.5, 0); mm.lineTo(-5.5, 5); mm.lineTo(-3, 0); mm.lineTo(-5.5, -5); mm.closePath();
  mm.fill(); mm.stroke(); mm.restore();
  if (story?.active && story.marker) { // route line + pulsing story objective
    mm.strokeStyle = 'rgba(255,217,122,.85)'; mm.lineWidth = 1.8; mm.setLineDash([4, 3]);
    mm.beginPath(); mm.moveTo(X(p.x), Y(p.z)); mm.lineTo(X(story.marker[0]), Y(story.marker[1])); mm.stroke();
    mm.setLineDash([]);
    mm.fillStyle = 'rgba(255,217,122,.45)';
    mm.beginPath(); mm.arc(X(story.marker[0]), Y(story.marker[1]), 8 + Math.sin(S.time * 4) * 2, 0, 7); mm.fill();
    dot(story.marker[0], story.marker[1], '#ffd97a', 5);
    const d = Math.round(Math.hypot(p.x - story.marker[0], p.z - story.marker[1]));
    $('cafe-dist').textContent = `◆ ${d} m`;
  } else {
    const d = Math.round(Math.hypot(p.x - S.cafe[0], p.z - S.cafe[1]));
    $('cafe-dist').textContent = `☕ Mira's Cafe · ${d} m`;
  }
}

// ---------- boot ----------
async function boot() {
  applyQuality();
  setProgress(5, 'Reading the island map…');
  let man;
  try {
    const r = await fetch(assetUrl('map/manifest.json'));
    if (!r.ok) throw new Error(`manifest.json HTTP ${r.status}`);
    man = await r.json();
  } catch (e) { return fatal(e.message); }
  if (!man.base?.file) return fatal('manifest.json has no base chunk.');
  man.chunks = (man.chunks || []).filter((c) => c.id !== man.base.id && c.file);
  S.manifest = man;
  makeLoader(man.compression);

  // Chunks only: the base bounds are the +-2800 m water plane, which would
  // wreck the minimap and the world clamp.
  const all = (man.chunks.length ? man.chunks : [man.base]).map((c) => c.bounds).filter(Boolean);
  if (all.length) S.bounds = [
    Math.min(...all.map((b) => b[0])), Math.min(...all.map((b) => b[1])),
    Math.max(...all.map((b) => b[2])), Math.max(...all.map((b) => b[3])),
  ];
  const pts = man.points || {};
  S.cafe = pts.cafe || [0, 0];
  cafeLight.position.set(S.cafe[0], 3.4, S.cafe[1] + 4.5);
  const spawnName = params.get('spawn');
  // ?spawn=house must use the safe spawn point: the house centre is INSIDE
  // the house collider, so spawning there shoved Ryan out through a wall.
  // ?spawn=cafe stands him 9 m south of the door looking at the cafe, not on
  // the doorstep facing away from it. ?spawn=car drops him in the car.
  let spawn = (spawnName && spawnName !== 'house' && pts[spawnName]) || pts.spawn || [0, 0];
  if (spawnName === 'cafe' && pts.cafe) spawn = [pts.cafe[0] + 3, pts.cafe[1] + 9];
  // QA story hooks load the right chunks first (see story.js ?story=).
  const storySpawn = { cafe:[325,-20], fight:[322,-18], coffee:[325,-20], cafe_fight:[322,-18],
    cigarette:[128,-24], chase:[128,-24], ambush:[-148,196], ambush_fight:[-148,196], reveal:[-148,196] }[params.get('story')];
  if (storySpawn) spawn = storySpawn;
  S.player.x = spawn[0]; S.player.z = spawn[1];
  const carPt = pts.car || spawn;
  // manifest carHeading is the model's Three.js rotation.y in the source
  // scene; our heading is nose direction (+Z at 0), and the model child gets
  // carYawOffset, so heading + offset must equal the source rotation.y.
  S.carYawOffset = forwardAxisOffset(man.car?.forwardAxis);
  Object.assign(S.car, { x: carPt[0], z: carPt[1], heading: (pts.carHeading || 0) - S.carYawOffset, speed: 0 });
  // Face the thing we spawned for: the cafe at the cafe, otherwise the car
  // (the house sits in the same opening frame from the safe spawn point).
  const lookAt = spawnName === 'cafe' ? S.cafe
    : Math.hypot(S.car.x - spawn[0], S.car.z - spawn[1]) > 2 ? [S.car.x, S.car.z] : S.cafe;
  S.player.heading = Math.atan2(lookAt[0] - spawn[0], lookAt[1] - spawn[1]);
  S.camYaw = S.player.heading;

  try {
    const r = await fetch(assetUrl('map/colliders.json'));
    if (r.ok) { const j = await r.json(); S.colliders = Array.isArray(j) ? j : j.colliders || []; }
  } catch { console.warn('[colliders] none — walking through buildings in this build'); }
  rebuildSolidIndex();

  try {
    setProgress(10, 'Loading the island…');
    const base = prepareMap(await loadGLB(manifestUrl(man.base.file), (e) => {
      if (e.total) setProgress(10 + (e.loaded / e.total) * 45, 'Loading the island…');
    }), false); // roads/ground/water receive shadows, they must not cast them
    scene.add(base);
    // Shoreline: the base island mesh is one 24-vertex land polygon.
    base.traverse((o) => {
      if (o.name !== 'RL_procedural_1' || !o.geometry?.index) return;
      const a = o.geometry.attributes.position, idx = o.geometry.index.array;
      const pt = (i) => { const v = new THREE.Vector3(a.getX(i), a.getY(i), a.getZ(i)).applyMatrix4(o.matrixWorld); return [v.x, v.z]; };
      for (let i = 0; i + 2 < idx.length; i += 3) S.landTris.push([pt(idx[i]), pt(idx[i + 1]), pt(idx[i + 2])]);
    });
    // Spawn chunk(s) before first frame, the rest stream in during play.
    setProgress(60, 'Loading where Ryan is standing…');
    const nearChunks = man.chunks
      .map((c) => ({ c, d: c.bounds ? boundsDistance(spawn[0], spawn[1], c.bounds) : 1e9 }))
      .sort((a, b) => a.d - b.d).filter((t, i) => i === 0 || t.d <= 60).slice(0, 3);
    for (const [i, t] of nearChunks.entries()) {
      await loadChunk(t.c);
      setProgress(60 + ((i + 1) / Math.max(1, nearChunks.length)) * 25, 'Loading where Ryan is standing…');
    }
  } catch (e) { return fatal(`Map GLB failed (${e?.message || e}).`); }

  setProgress(90, "Loading Ryan's car…");
  try {
    if (!man.car?.file) throw new Error('no car in manifest');
    const car = await loadGLB(manifestUrl(man.car.file, 'models'));
    car.scale.setScalar(man.car.scale || 1);
    car.position.y = man.car.yOffset || 0;
    car.rotation.y = S.carYawOffset;
    car.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      // Source materials: blue paint at roughness 0.98 and glass at 0.81, so
      // the car renders chalk-flat with no sun highlight. No env map on a
      // phone budget, so keep metalness low and let the sun do the shine.
      for (const m of (Array.isArray(o.material) ? o.material : [o.material])) {
        if (!m) continue;
        if ('envMapIntensity' in m) m.envMapIntensity = 0.45;
        if (/car[_ ]?paint/i.test(m.name)) { m.roughness = 0.34; if ('envMapIntensity' in m) m.envMapIntensity = 0.9; m.metalness = Math.min(m.metalness, 0.15); }
        else if (/glass/i.test(m.name)) { m.roughness = 0.14; m.metalness = Math.min(m.metalness, 0.1); }
      }
    });
    carGroup.add(car);
  } catch (e) {
    console.warn('[car] GLB failed, using code-built stand-in:', e);
    window.__game.carFallback = true;
    carGroup.add(buildFallbackCar());
  }

  // Don't spawn inside a building if a point is slightly off.
  const p = resolveSolidAt(S.player.x, S.player.z, 0.38, { skipPeople: true });
  if (!isLand(p.x, p.z, S.landTris)) { // shoreline: slide along it, never walk on sea
    if (isLand(p.x, S.player.z, S.landTris)) p = { x: p.x, z: S.player.z };
    else if (isLand(S.player.x, p.z, S.landTris)) p = { x: S.player.x, z: p.z };
    else p = { x: S.player.x, z: S.player.z };
  }
  S.player.x = p.x; S.player.z = p.z;
  ryan.group.position.set(p.x, groundHeight(p.x, p.z), p.z);
  ryan.group.rotation.y = S.player.heading;

  setProgress(100, 'Ready');
  $('loading').classList.add('hidden');
  $('hud').classList.remove('hidden');
  S.ready = true;
  window.__game.ready = true;
  if (S.failedIds.size) toast(`Warning: ${S.failedIds.size} map chunk(s) failed to load`, 5);
  if (S.autoDrive || params.get('spawn') === 'car') enterCar();
  // Ambient life: pedestrians + traffic (src/ambient.js). Traffic clones
  // Ryan's licence-safe car model with different paint.
  try {
    const template = carGroup.children[0];
    ambient = createAmbient({ THREE, scene, S, character: characterModule,
      cloneCar: (tint) => {
        const g = new THREE.Group();
        if (!template) { g.add(buildFallbackCar()); return g; }
        const c = template.clone(true);
        c.traverse((o) => { if (!o.isMesh) return; o.castShadow = false;
          o.material = Array.isArray(o.material) ? o.material.map((m) => m.clone()) : o.material.clone();
          for (const m of (Array.isArray(o.material) ? o.material : [o.material]))
            if (/car[_ ]?paint/i.test(m.name || '')) m.color.setHex(tint);
        });
        g.add(c); return g;
      } });
  } catch (e) { console.warn('[ambient] skipped', e); }
  story = createStory({ THREE, scene, S, params, character: characterModule,
    enterCar, exitCar, toast, setDaylight, resolveSolidAt,
    ownCar: () => { if (S.mode !== 'car') S.car = ownVehicle; }, resetCamera: () => { camInit = false; chunkTimer = 0; } });
  window.__game.story = story;
  story.boot();
  chunkTimer = 0;
}

// Test / QA hooks (screenshot runs, not player cheats in any UI).
Object.assign(window.__game, {
  teleport(x, z) { S.player.x = x; S.player.z = z; if (S.mode === 'car') { S.car.x = x; S.car.z = z; } camInit = false; chunkTimer = 0; },
  enterCar: () => enterCar(), exitCar: () => exitCar(),
  setQuality(q) { if (QUALITY[q]) { S.quality = q; applyQuality(); chunkTimer = 0; } },
  setDaylight, scene, camera, renderer, resolveSolidAt, nearestVehicle,
  ambient: () => ambient, ownVehicle: () => ownVehicle,
});


// Body motion from carStep: braking dive / power squat / corner roll /
// suspension dip, plus terrain bumps sampled at the wheels. Works for
// Ryan's car and for any city car he is driving (map groups keep their
// own scale; only position/rotation are ours).
function updateVehicleVisual(v, dt) {
  const group = v.own ? carGroup : v.group;
  if (!group) return;
  if (S.activeVehicle !== v) {
    const f = dampFactor(5, dt);
    for (const k of ['pitch', 'roll', 'bodyY']) if (v[k]) v[k] += (0 - v[k]) * f;
  }
  const g = groundHeight(v.x, v.z);
  const [fx, fz] = forward(v.heading);
  const slopePitch = -Math.atan(slopeAlong(v.x, v.z, fx, fz)) * 0.85;
  const slopeRoll = Math.atan(slopeAlong(v.x, v.z, -fz, fx)) * 0.85;
  const ghF = groundHeight(v.x + fx * 1.45, v.z + fz * 1.45);
  const ghB = groundHeight(v.x - fx * 1.45, v.z - fz * 1.45);
  v._bumpY = (v._bumpY || 0) + (((ghF + ghB) / 2 - g) - (v._bumpY || 0)) * dampFactor(9, dt);
  v._bumpP = (v._bumpP || 0) + (Math.atan2(ghB - ghF, 2.9) * 0.5 - (v._bumpP || 0)) * dampFactor(9, dt);
  group.position.set(v.x, g + (v.baseY || 0) + v._bumpY + (v.bodyY || 0), v.z);
  group.rotation.order = 'YXZ';
  group.rotation.set((v.pitch || 0) + slopePitch + v._bumpP,
    v.heading + (v.yawOffset || 0), (v.roll || 0) + slopeRoll);
  for (const ch of group.children) ch.userData?.spinWheels?.(v.speed, v.steer || 0, dt);
}

// ---------- loop ----------
let last = performance.now(), hudTimer = 0, frames = 0, fpsTimer = 0;
let bumpY = 0, bumpPitch = 0; // car terrain-bump suspension state (pass 7)
function frame(now) {
  requestAnimationFrame(frame);
  const dt = clamp((now - last) / 1000, 0, 0.05); // background tab / hitch clamp
  last = now;
  if (!S.ready || S.paused) {
    // One frame under the pause card, then stop: re-rendering the city at
    // full rate while paused just cooks the phone.
    if (S.ready && !frame._pausedDrawn) { renderer.render(scene, camera); frame._pausedDrawn = true; }
    return;
  }
  frame._pausedDrawn = false;
  S.time += dt;
  if (story?.controlsLocked || story?.menuOpen) {
    S.player.speed = 0; footVel = { vx: 0, vz: 0 }; footAccel = 0;
    if (S.mode === 'car') S.car.speed = 0; // a scene must not hand back a moving car
    ryan.group.position.set(S.player.x, S.sceneY ?? groundHeight(S.player.x, S.player.z), S.player.z);
    ryan.group.rotation.set(0, S.player.heading, 0);
    S.hurtT = Math.max(0, S.hurtT - dt / 0.42);
    try { ryan.animate({ speed: 0, dt, hitT: 0, hurtT: S.hurtT, dodgeT: 0, time: S.time, pose: story.pose, talk: story.talkFor?.() }); } catch {}
  } else if (S.mode === 'car') updateCar(dt); else updateFoot(dt);
  story?.update(dt);
  updateVehicleVisual(ownVehicle, dt);
  if (S.activeVehicle && S.activeVehicle !== ownVehicle) updateVehicleVisual(S.activeVehicle, dt);
  ambient?.update(dt, story);
  sky.material.uniforms.uTime.value = S.time;
  windTime.value = S.time;
  water.material.uniforms.uTime.value = S.time;
  const subj = S.mode === 'car' ? S.car : S.player;
  updateBlobs(); updateHeadlight(); updateBrakeGlow(); updateSkids(dt); updateDust(dt);
  updateMotes(dt, subj.x, groundHeight(subj.x, subj.z), subj.z);
  updateBirds(subj.x, subj.z);
  updateStreaming(dt);
  updateCamera(dt);

  frames++; fpsTimer += dt; hudTimer -= dt;
  if (fpsTimer >= 0.5) { S.fps = Math.round(frames / fpsTimer); frames = 0; fpsTimer = 0;
    // Adaptive resolution: sustained low fps steps pixel ratio down (min
    // 62% of base), headroom steps it back up. Cheaper than stutter.
    if (S.time > 4) {
      if (S.fps < 24 && prScale > 0.63) { prScale = Math.max(0.62, prScale * 0.85); renderer.setPixelRatio(basePR * prScale); }
      else if (S.fps > 55 && prScale < 1) { prScale = Math.min(1, prScale * 1.12); renderer.setPixelRatio(basePR * prScale); }
    } }
  if (hudTimer <= 0) {
    hudTimer = 0.12;
    updatePrompt(); drawMinimap();
    if (params.get('debug')) $('stats').textContent = `${S.fps} fps · ${S.loaded.size}/${S.manifest?.chunks?.length ?? 0} chunks · ${S.quality}`;
    else $('stats').classList.add('dev-only');
    Object.assign(window.__game, {
      ready: true, mode: S.mode, fps: S.fps,
      player: { x: S.player.x, z: S.player.z, heading: S.player.heading, speed: S.player.speed },
      car: { ...S.car }, loadedChunks: [...S.loaded.keys()], bounds: S.bounds,
      renderInfo: { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles },
    });
  }
  // QA only (?qaNoRender=1): run the real simulation/inputs headless
  // without SwiftShader drawing the city every frame; screenshots pause
  // and draw one real frame.
  if (!params.get('qaNoRender')) renderer.render(scene, camera);
}
requestAnimationFrame(frame);
boot();
