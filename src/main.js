import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import './style.css';
import {
  clamp, lerp, forward, lerpAngle, joystickVector, footSpeed,
  resolveCollisions, clampToBounds, selectChunks, boundsDistance,
  carStep, forwardAxisOffset,
} from './logic.js';
import { buildCharacter, buildFallbackCar } from './character.js';

// Ryan's Legacy — FIRST MOBILE TEST only.
// Walk / run / drive around the real island. No story, missions, NPCs or
// enemies yet, and nothing here pretends otherwise: HIT is a swing, DODGE a
// hop, the cafe is a marker. Controls follow CONTROLS.md (2026-12-12).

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
  hitT: 0, dodgeT: 0, dodgeVel: null, toast: '', toastUntil: 0,
  fps: 0, time: 0, autoDrive: params.get('auto') === 'drive',
  loaded: new Map(), loadingIds: new Set(), failedIds: new Set(),
};
window.__game = { ready: false, state: S, version: 'mobile-test-1' };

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
scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x66755a, 0.8));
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
    },
    vertexShader: 'varying vec3 v; void main(){ v=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `varying vec3 v; uniform vec3 sunDir; uniform vec3 horizon; void main(){
      vec3 d = normalize(v);
      float h = max(d.y, 0.0);
      vec3 c = mix(horizon, vec3(0.36,0.58,0.80), pow(h, 0.42));
      c = mix(c, vec3(0.13,0.34,0.64), pow(h, 1.6) * 0.85);
      float s = max(dot(d, sunDir), 0.0);
      c += vec3(1.0,0.78,0.48) * pow(s, 9.0) * 0.20;          // warm haze
      c += vec3(1.0,0.85,0.60) * pow(s, 160.0) * 0.55;        // glow
      c += vec3(1.0,0.94,0.82) * smoothstep(0.9993, 0.99975, s); // disc
      gl_FragColor = vec4(c, 1.0); }`,
  }),
);
sky.frustumCulled = false;
scene.add(sky);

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

const ryan = buildCharacter();
scene.add(ryan.group);
const ryanBlob = blobShadow(1.15, 1.15, 0.8);
ryan.group.add(ryanBlob);
const carGroup = new THREE.Group();
scene.add(carGroup);
const carBlob = blobShadow(2.7, 5.4, 0.9); // a little larger than the 1.97 x 4.60 m car
carGroup.add(carBlob);
blobs.push(ryanBlob, carBlob);

function applyQuality() {
  const q = QUALITY[S.quality];
  const small = Math.min(innerWidth, innerHeight) < 500;
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, small ? q.prSmall : q.pr));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = q.shadows;
  sun.castShadow = q.shadows;
  for (const b of blobs) b.visible = !q.shadows;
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
function prepareMap(root, cast = true) {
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
    for (const m of mats) if (m?.map) m.map.anisotropy = MAX_ANISO;
    o.matrixAutoUpdate = false; o.updateMatrix();
  });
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

async function loadChunk(meta) {
  if (S.loaded.has(meta.id) || S.loadingIds.has(meta.id)) return;
  S.loadingIds.add(meta.id);
  try {
    const g = prepareMap(await loadGLB(manifestUrl(meta.file)));
    scene.add(g);
    S.loaded.set(meta.id, g);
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
  for (const id of toUnload) { const g = S.loaded.get(id); if (g) { disposeGroup(g); S.loaded.delete(id); } }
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

function doAction() {
  if (!S.ready || S.paused) return;
  if (S.mode === 'car') {
    if (Math.abs(S.car.speed) < 1.2) exitCar();
    else toast('Stop the car first');
    return;
  }
  if (near(S.player.x, S.player.z, S.car.x, S.car.z, 3.4)) enterCar();
  else if (near(S.player.x, S.player.z, S.cafe[0], S.cafe[1], 9))
    toast("Mira's Cafe — the story comes in a later version", 3.4);
}
function enterCar() {
  S.mode = 'car'; S.car.speed = 0; joy = null; $('joy').classList.add('hidden');
  ryan.group.visible = false;
  $('foot-buttons').classList.add('hidden');
  $('car-buttons').classList.remove('hidden');
  $('speedo').classList.remove('hidden');
  S.camYaw = S.car.heading;
  S.camPitch = Math.min(S.camPitch, 0.24); // lower chase view: less roof in frame leaving the carport
  toast('GAS drive · BRAKE stop / reverse'); // short: the pill must not truncate on a phone
}
function exitCar() {
  const [rx, rz] = [-Math.cos(S.car.heading), Math.sin(S.car.heading)]; // car right
  let p = { x: S.car.x + rx * 2.0, z: S.car.z + rz * 2.0 };
  p = resolveCollisions(p.x, p.z, 0.38, S.colliders);
  p = clampToBounds(p.x, p.z, S.bounds);
  Object.assign(S.player, { x: p.x, z: p.z, heading: S.car.heading, speed: 0 });
  S.mode = 'foot'; S.autoDrive = false;
  ryan.group.visible = true;
  $('foot-buttons').classList.remove('hidden');
  $('car-buttons').classList.add('hidden');
  $('speedo').classList.add('hidden');
}
function doHit() { if (S.ready && !S.paused && S.mode === 'foot' && S.hitT <= 0) S.hitT = 1; }
function doDodge() {
  if (!S.ready || S.paused || S.mode !== 'foot' || S.dodgeT > 0) return;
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

function updateFoot(dt) {
  const v = moveInput();
  let vx = 0, vz = 0;
  S.player.speed = footSpeed(v.mag);
  if (v.mag > 0) {
    vx = v.dir[0] * S.player.speed; vz = v.dir[1] * S.player.speed;
    S.player.heading = lerpAngle(S.player.heading, Math.atan2(v.dir[0], v.dir[1]), Math.min(1, dt * 12));
    // Camera slowly recentres behind movement, unless the player just looked.
    if (S.time - S.lastLook > 2.2) S.camYaw = lerpAngle(S.camYaw, S.player.heading, dt * 0.7);
  }
  if (S.dodgeT > 0 && S.dodgeVel) { vx += S.dodgeVel.x * S.dodgeT; vz += S.dodgeVel.z * S.dodgeT; }
  let p = { x: S.player.x + vx * dt, z: S.player.z + vz * dt };
  p = resolveCollisions(p.x, p.z, 0.38, S.colliders);
  p = clampToBounds(p.x, p.z, S.bounds);
  S.player.x = p.x; S.player.z = p.z;
  S.hitT = Math.max(0, S.hitT - dt / 0.38);
  S.dodgeT = Math.max(0, S.dodgeT - dt / 0.42);
  ryan.group.position.set(p.x, 0, p.z);
  ryan.group.rotation.y = S.player.heading;
  ryan.animate({ speed: S.player.speed, dt, hitT: S.hitT, dodgeT: S.dodgeT, time: S.time });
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
  S.car = carStep(S.car, input, dt);
  // Two collision circles (nose / tail) so a long car cannot clip a corner.
  const [fx, fz] = forward(S.car.heading);
  let hit = false;
  for (const off of [1.35, -1.35, 0]) {
    const cx = S.car.x + fx * off, cz = S.car.z + fz * off;
    const r = resolveCollisions(cx, cz, off === 0 ? 1.05 : 0.95, S.colliders);
    if (r.hit) { S.car.x += r.x - cx; S.car.z += r.z - cz; hit = true; }
  }
  if (hit) S.car.speed *= Math.abs(before.speed) > 8 ? 0.25 : 0.55; // scrub speed, don't bounce
  const c = clampToBounds(S.car.x, S.car.z, S.bounds);
  if (c.x !== S.car.x || c.z !== S.car.z) S.car.speed *= 0.5;
  S.car.x = c.x; S.car.z = c.z;
  S.player.x = S.car.x; S.player.z = S.car.z;
  if (S.time - S.lastLook > 1.6 && Math.abs(S.car.speed) > 2)
    S.camYaw = lerpAngle(S.camYaw, S.car.speed >= 0 ? S.car.heading : S.car.heading + Math.PI, dt * 1.6);
  $('speedo-num').textContent = Math.round(Math.abs(S.car.speed) * 3.6);
  $('btn-getout').classList.toggle('hidden', Math.abs(S.car.speed) >= 1.2);
}

const camPos = new THREE.Vector3(), camGoal = new THREE.Vector3();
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
  if (!resolveCollisions(pos.x, pos.z, 0.5, S.colliders).hit) return;
  for (const t of [0.82, 0.68, 0.55, 0.43, 0.32, 0.22, 0.14]) {
    const x = p.x + (pos.x - p.x) * t, z = p.z + (pos.z - p.z) * t;
    // Lower with the pull-in too, or a blocked camera ends up hovering over
    // the carport roof looking at shingles instead of the car.
    if (!resolveCollisions(x, z, 0.5, S.colliders).hit) {
      pos.x = x; pos.z = z; pos.y = 1.7 + (pos.y - 1.7) * t; return;
    }
  }
  pos.x = p.x; pos.z = p.z;
}
function updateCamera(dt) {
  const inCar = S.mode === 'car';
  const p = inCar ? S.car : S.player;
  const speedK = inCar ? clamp(Math.abs(S.car.speed) / 38, 0, 1) : 0;
  const wantDist = inCar ? lerp(8.2, 13.5, speedK) : 6.4;
  S.camDist = lerp(S.camDist, wantDist, damp(2.2, dt));
  // Speed feel: FOV opens up as the car goes faster (62 -> 73), eased so it
  // never snaps. No shake, no fake motion blur -- both read cheap on a phone.
  const wantFov = 62 + speedK * speedK * 11;
  if (Math.abs(camera.fov - wantFov) > 0.02) {
    camera.fov = lerp(camera.fov, wantFov, damp(2.5, dt));
    camera.updateProjectionMatrix();
  }
  const [fx, fz] = forward(S.camYaw);
  const horiz = Math.cos(S.camPitch) * S.camDist;
  camGoal.set(p.x - fx * horiz, 1.7 + Math.sin(S.camPitch) * S.camDist, p.z - fz * horiz);
  camGoal.y = Math.max(camGoal.y, 0.7);
  // Look a little ahead of the subject, further at speed so the road opens up.
  const ahead = inCar ? 2.4 + speedK * 5 : 2.0;
  lookGoal.set(p.x + fx * ahead, inCar ? 1.45 : 1.7, p.z + fz * ahead);
  if (!camInit) { camPos.copy(camGoal); lookPos.copy(lookGoal); camInit = true; }
  keepCameraClear(camGoal, p);
  camPos.lerp(camGoal, damp(inCar ? 6 : 7, dt));
  keepCameraClear(camPos, p); // smoothing must not drag it through a wall either
  lookPos.lerp(lookGoal, damp(9, dt));
  camera.position.copy(camPos);
  camera.lookAt(lookPos);
  sky.position.set(p.x, 0, p.z);
  sun.position.set(p.x + SUN_OFF.x, SUN_OFF.y, p.z + SUN_OFF.z);
  sun.target.position.set(p.x, 0, p.z);
}

// ---------- HUD ----------
function updatePrompt() {
  let text = '', label = 'ACTION';
  if (S.mode === 'car') {
    text = Math.abs(S.car.speed) < 1.2 ? 'Tap Get Out — leave the car' : '';
  } else if (near(S.player.x, S.player.z, S.car.x, S.car.z, 3.4)) {
    label = 'Car'; text = 'Tap ACTION — Get in your car';
  } else if (near(S.player.x, S.player.z, S.cafe[0], S.cafe[1], 9)) {
    label = 'Cafe'; text = "Mira's Cafe";
  } else if (S.time < 14) {
    text = 'Left thumb to walk · push far to run';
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
  if (S.mode !== 'car') dot(S.car.x, S.car.z, '#57d7e8', 3.5);
  const p = S.mode === 'car' ? S.car : S.player;
  const a = Math.atan2(Math.cos(p.heading), Math.sin(p.heading));
  mm.save(); mm.translate(X(p.x), Y(p.z)); mm.rotate(a);
  mm.fillStyle = '#fff'; mm.strokeStyle = '#071423'; mm.lineWidth = 1.4;
  mm.beginPath(); mm.moveTo(8.5, 0); mm.lineTo(-5.5, 5); mm.lineTo(-3, 0); mm.lineTo(-5.5, -5); mm.closePath();
  mm.fill(); mm.stroke(); mm.restore();
  const d = Math.round(Math.hypot(p.x - S.cafe[0], p.z - S.cafe[1]));
  $('cafe-dist').textContent = `☕ Mira's Cafe · ${d} m`;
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
  const spawnName = params.get('spawn');
  // ?spawn=house must use the safe spawn point: the house centre is INSIDE
  // the house collider, so spawning there shoved Ryan out through a wall.
  // ?spawn=cafe stands him 9 m south of the door looking at the cafe, not on
  // the doorstep facing away from it. ?spawn=car drops him in the car.
  let spawn = (spawnName && spawnName !== 'house' && pts[spawnName]) || pts.spawn || [0, 0];
  if (spawnName === 'cafe' && pts.cafe) spawn = [pts.cafe[0] + 3, pts.cafe[1] + 9];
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

  try {
    setProgress(10, 'Loading the island…');
    const base = prepareMap(await loadGLB(manifestUrl(man.base.file), (e) => {
      if (e.total) setProgress(10 + (e.loaded / e.total) * 45, 'Loading the island…');
    }), false); // roads/ground/water receive shadows, they must not cast them
    scene.add(base);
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
        if (/car[_ ]?paint/i.test(m.name)) { m.roughness = 0.36; m.metalness = Math.min(m.metalness, 0.15); }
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
  const p = resolveCollisions(S.player.x, S.player.z, 0.38, S.colliders);
  S.player.x = p.x; S.player.z = p.z;
  ryan.group.position.set(p.x, 0, p.z);
  ryan.group.rotation.y = S.player.heading;

  setProgress(100, 'Ready');
  $('loading').classList.add('hidden');
  $('hud').classList.remove('hidden');
  S.ready = true;
  window.__game.ready = true;
  if (S.failedIds.size) toast(`Warning: ${S.failedIds.size} map chunk(s) failed to load`, 5);
  if (S.autoDrive || params.get('spawn') === 'car') enterCar();
  chunkTimer = 0;
}

// Test / QA hooks (screenshot runs, not player cheats in any UI).
Object.assign(window.__game, {
  teleport(x, z) { S.player.x = x; S.player.z = z; if (S.mode === 'car') { S.car.x = x; S.car.z = z; } camInit = false; chunkTimer = 0; },
  enterCar: () => enterCar(), exitCar: () => exitCar(),
  setQuality(q) { if (QUALITY[q]) { S.quality = q; applyQuality(); chunkTimer = 0; } },
});

// ---------- loop ----------
let last = performance.now(), hudTimer = 0, frames = 0, fpsTimer = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = clamp((now - last) / 1000, 0, 0.05); // background tab / hitch clamp
  last = now;
  if (!S.ready || S.paused) { if (S.ready) renderer.render(scene, camera); return; }
  S.time += dt;
  if (S.mode === 'car') updateCar(dt); else updateFoot(dt);
  carGroup.position.set(S.car.x, 0, S.car.z);
  carGroup.rotation.y = S.car.heading;
  updateStreaming(dt);
  updateCamera(dt);

  frames++; fpsTimer += dt; hudTimer -= dt;
  if (fpsTimer >= 0.5) { S.fps = Math.round(frames / fpsTimer); frames = 0; fpsTimer = 0; }
  if (hudTimer <= 0) {
    hudTimer = 0.12;
    updatePrompt(); drawMinimap();
    $('stats').textContent = `${S.fps} fps · ${S.loaded.size}/${S.manifest?.chunks?.length ?? 0} chunks · ${S.quality}`;
    Object.assign(window.__game, {
      ready: true, mode: S.mode, fps: S.fps,
      player: { x: S.player.x, z: S.player.z, heading: S.player.heading, speed: S.player.speed },
      car: { ...S.car }, loadedChunks: [...S.loaded.keys()], bounds: S.bounds,
    });
  }
  renderer.render(scene, camera);
}
requestAnimationFrame(frame);
boot();
