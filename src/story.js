// Ryan's Legacy — Chapter 1 story mode.
// Pure state machine + combat/chase simulation (top, unit-tested in
// tests/story.test.js), then the Three.js/DOM runtime (createStory).
// Founder plot exactly (CHAPTER1_STORY.md 2026-12-12): morning call -> cafe
// coffee -> free roam -> men at the cafe -> fight -> police release Ryan ->
// free roam -> cigarette, police drop the men -> chase fails -> home, sleep
// -> next-day ambush -> mafia reveal (unseen) -> "before her, he will have
// to kill me" -> To be continued. No warehouse, no night defence.
import { clamp, resolveCollisions, lineSeconds, groundHeight } from './logic.js';
import { createHouseInterior, ROOM } from './interior.js';
import { SCENES, SPEAKERS } from './dialogue.js';

// Verified against public/map/manifest.json + colliders.json (2026-12-13):
// house/spawn/car/cafe are manifest points. cigarette [128,-24], drop road
// z=-19 and ambush [-148,196] are collider-clear at r=6; z=-19 is collider-
// clear at r=2 from x=0..140, so the chase runs west along the cafe road.
// chapter1_mission_points.json (old story) was deliberately not used.
export const LOC = {
  house: [-424.5, 251], spawn: [-415.68, 253.29], car: [-418.5, 257.5],
  cafe: [322, -29.8], cafeFront: [322, -23.5],
  cigarette: [128, -24], drop: [140, -19], ambush: [-148, 196],
};

export const STEPS = [
  { id: 'wake', type: 'dialogue', scene: 'wake_call', objective: 'Answer the phone', mood: 'sad', daylight: 'morning' },
  { id: 'drive_cafe', type: 'goto', at: 'cafe', radius: 12.5, objective: "Drive to Mira's Cafe", mood: 'roam', daylight: 'morning' },
  { id: 'coffee', type: 'dialogue', scene: 'cafe_coffee', objective: 'Talk to Mira', mood: 'sad' },
  { id: 'roam1', type: 'roam', seconds: 50, awayFrom: 'cafe', awayDist: 130, objective: 'Explore the city', mood: 'roam', daylight: 'day' },
  { id: 'call2', type: 'dialogue', scene: 'second_call', objective: 'Answer Mira', mood: 'tension' },
  { id: 'rush_cafe', type: 'goto', at: 'cafe', radius: 12.5, objective: "Get to Mira's Cafe — now", mood: 'tension' },
  { id: 'confrontation', type: 'dialogue', scene: 'cafe_confrontation', objective: "Protect Mira's Cafe", mood: 'tension' },
  { id: 'cafe_fight', type: 'fight', fight: 'cafe', objective: "Protect Mira's Cafe", mood: 'fight' },
  { id: 'after_fight', type: 'dialogue', scene: 'cafe_after_fight', objective: 'Stay calm', mood: 'tension' },
  { id: 'police', type: 'dialogue', scene: 'police', objective: 'Stay calm', mood: 'tension' },
  { id: 'roam2', type: 'roam', seconds: 35, awayFrom: 'cafe', awayDist: 100, objective: 'Explore the city', mood: 'roam', daylight: 'afternoon' },
  { id: 'call3', type: 'dialogue', scene: 'mira_call3', objective: 'Answer Mira', mood: 'sad' },
  { id: 'cig_go', type: 'goto', at: 'cigarette', radius: 9, objective: 'Take a moment', mood: 'roam', daylight: 'afternoon' },
  { id: 'cigarette', type: 'dialogue', scene: 'cigarette', objective: 'Take a moment', mood: 'tension' },
  { id: 'chase', type: 'chase', objective: 'Catch them!', mood: 'fight' },
  { id: 'escape', type: 'dialogue', scene: 'chase_escape', objective: 'Catch them!', mood: 'sad' },
  { id: 'go_home', type: 'goto', at: 'spawn', radius: 11, objective: 'Go home', mood: 'sad', daylight: 'dusk' },
  { id: 'sleep', type: 'dialogue', scene: 'sleep', objective: 'Sleep', mood: 'sad', daylight: 'night' },
  { id: 'morning', type: 'goto', at: 'ambush', radius: 13, objective: 'Head into the city', mood: 'roam', daylight: 'morning' },
  { id: 'ambush', type: 'dialogue', scene: 'ambush', objective: 'Survive', mood: 'tension' },
  { id: 'ambush_fight', type: 'fight', fight: 'ambush', objective: 'Survive', mood: 'fight' },
  { id: 'reveal', type: 'dialogue', scene: 'reveal', objective: 'Make him talk', mood: 'tension' },
  { id: 'final', type: 'dialogue', scene: 'final', objective: 'Leave', mood: 'sad' },
  { id: 'end', type: 'end', objective: '', mood: 'sad' },
];
const DONE_EVENT = { dialogue: 'dialogueDone', goto: 'arrived', roam: 'roamDone', fight: 'fightWon', chase: 'chaseDone' };

export function createMachine(startId = 'wake') {
  const i = Math.max(0, STEPS.findIndex((s) => s.id === startId));
  return { index: i, failed: false, finished: STEPS[i].type === 'end' };
}
export const currentStep = (m) => STEPS[m.index];
/** One event in, true if it changed anything. Wrong events are ignored, so
 *  a stray trigger can never skip or soft-lock the chapter. */
export function machineEvent(m, event) {
  const s = currentStep(m);
  if (!s || s.type === 'end') return false;
  if (s.type === 'fight' && event === 'fightLost') { m.failed = true; return true; }
  if (m.failed) { if (event === 'retry') { m.failed = false; return true; } return false; }
  if (event !== DONE_EVENT[s.type]) return false;
  m.index = Math.min(STEPS.length - 1, m.index + 1);
  m.finished = currentStep(m).type === 'end';
  return true;
}

// ---------- pure combat (data-driven, per enemy-systems skill) ----------
export const FIGHTS = {
  // hp = clean hits to drop. Cafe: tutorial-fair. Ambush: Ryan starts hurt
  // (scripted first hit) but enemies are only a little tougher — not unfair.
  cafe: { playerHp: 100, enemyHp: 3, enemyDamage: 6, enemySpeed: 3.1, count: 4 },
  ambush: { playerHp: 72, enemyHp: 4, enemyDamage: 7, enemySpeed: 3.5, count: 4 },
};
export function createFight(kind, cx, cz) {
  const d = FIGHTS[kind];
  const offs = [[-3.2, -2.5], [3.2, -2.5], [-5.5, 1.5], [5.5, 1.5]];
  return {
    kind, playerHp: d.playerHp, maxHp: 100, time: 0,
    enemies: offs.slice(0, d.count).map(([ox, oz], i) => ({
      i, x: cx + ox, z: cz + oz, hp: d.enemyHp, maxHp: d.enemyHp,
      cool: 0.7 + i * 0.55, hitT: 0, attackT: 0, speed: 0, heading: 0,
    })),
  };
}
export const fightWon = (f) => f.enemies.every((e) => e.hp <= 0);
export const fightLost = (f) => f.playerHp <= 0;
/** Enemies approach, ring the player, telegraph (attackT) then strike.
 *  At most two strike in the same beat; dodging negates the hit. */
export function stepFight(f, dt, p) {
  const d = FIGHTS[f.kind]; f.time += dt; let damage = 0, strikers = 0;
  for (const e of f.enemies) {
    e.hitT = Math.max(0, e.hitT - dt / 0.35); e.speed = 0;
    if (e.hp <= 0) continue;
    const dx = p.x - e.x, dz = p.z - e.z, dist = Math.hypot(dx, dz) || 0.001;
    e.heading = Math.atan2(dx, dz);
    if (e.attackT > 0) { // committed swing
      e.attackT -= dt;
      if (e.attackT <= 0) { e.cool = 1.25 + (e.i % 3) * 0.35; if (dist < 2.1 && !p.dodging) damage += d.enemyDamage; }
      continue;
    }
    e.cool -= dt;
    if (dist > 1.55) { const v = Math.min(d.enemySpeed, (dist - 1.4) * 2); e.x += (dx / dist) * v * dt; e.z += (dz / dist) * v * dt; e.speed = v; }
    else if (e.cool <= 0 && strikers < 2) { e.attackT = 0.38; strikers++; }
  }
  // Bodies are solid: living enemies push apart instead of stacking into
  // one four-headed man, and none may stand inside Ryan.
  const alive = f.enemies.filter((e) => e.hp > 0);
  for (let i = 0; i < alive.length; i++) for (let j = i + 1; j < alive.length; j++) {
    const a = alive[i], b = alive[j];
    let dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
    if (d >= 0.85) continue;
    if (d < 1e-4) { dx = 1; dz = 0; d = 1; }
    const push = (0.85 - d) / 2;
    a.x -= (dx / d) * push; a.z -= (dz / d) * push;
    b.x += (dx / d) * push; b.z += (dz / d) * push;
  }
  for (const e of alive) {
    const dx = e.x - p.x, dz = e.z - p.z, d = Math.hypot(dx, dz);
    if (d < 0.78 && d > 1e-4) { e.x = p.x + (dx / d) * 0.78; e.z = p.z + (dz / d) * 0.78; }
  }
  f.playerHp = clamp(f.playerHp - damage, 0, f.maxHp);
  return damage;
}
/** Ryan's HIT: auto lock-on to nearest living enemy in reach (CONTROLS.md). */
export function playerHit(f, p, reach = 3.0) {
  let best = null, bd = reach;
  for (const e of f.enemies) { if (e.hp <= 0) continue; const d = Math.hypot(e.x - p.x, e.z - p.z); if (d < bd) { bd = d; best = e; } }
  if (!best) return null;
  best.hp -= 1; best.hitT = 1; best.attackT = 0; best.cool = Math.max(best.cool, 0.8);
  const dx = best.x - p.x, dz = best.z - p.z, d = Math.hypot(dx, dz) || 1;
  best.x += (dx / d) * 0.55; best.z += (dz / d) * 0.55; // knockback, no ragdoll claim
  return best;
}

// ---------- pure chase: scripted escape, impossible to soft-lock ----------
export function createChase() { return { x: LOC.drop[0], z: LOC.drop[1], t: 0, done: false, speed: 0 }; }
export function stepChase(c, dt, p) {
  if (c.done) return c;
  c.t += dt;
  const dist = Math.hypot(p.x - c.x, p.z - c.z);
  // Rubber-band: close = they floor it (feel close, never catch); far =
  // they ease off so the player rejoins the chase instead of losing it.
  c.speed = dist < 20 ? 17 : dist > 70 ? 4.5 : 10.5;
  if (c.t > 30) c.speed = 20; // final corner: gone, fairly, no fail screen
  c.x -= c.speed * dt; c.z = LOC.drop[1];
  if (c.t >= 38 || c.x <= 0) c.done = true; // timer ends it even if idle
  return c;
}

export const SAVE_KEY = 'ryans-legacy-ch1-v1';
export function parseSave(raw) {
  try { const j = JSON.parse(raw); return STEPS.some((s) => s.id === j?.step) ? j : null; } catch { return null; }
}

// =====================================================================
// Runtime. ctx is supplied by main.js (scene, state, character module...)
// so this file's pure half stays importable in Node tests.
// =====================================================================
export function createStory(ctx) {
  const { THREE, scene, S, params } = ctx;
  const el = (tag, id, cls, html) => { const e = document.createElement(tag); if (id) e.id = id; if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

  // ---- DOM (created here; index.html stays the test-build shell) ----
  const menu = el('div', 'story-menu', 'hidden');
  menu.innerHTML = `<div class="panel"><p class="menu-kicker">Chapter 1</p><h1>Ryan's Legacy</h1>
    <p class="sub">A quiet man's ordinary morning, slowly turning dangerous.</p>
    <button id="menu-story">Story — Chapter 1</button>
    <button id="menu-continue" class="hidden">Continue</button>
    <button id="menu-roam">Free Roam</button>
    <p class="keys">Left thumb move · ACTION / HIT / DODGE change by place<br>Keyboard: WASD · Shift run · J action · K hit · L dodge</p></div>`;
  const dlg = el('div', 'dialogue', 'hidden');
  // No tap-to-continue, no skip button (founder playtest 2026-12-14):
  // scenes start by walking up and play themselves, timed to the voice.
  dlg.innerHTML = `<div id="dlg-phone" class="hidden">📞 Mira</div><div id="dlg-speaker"></div>
    <div id="dlg-text"></div>`;
  const objective = el('div', 'objective', 'hidden');
  const health = el('div', 'health', 'hidden', '<span>RYAN</span><div id="health-bar"><div id="health-fill"></div></div>');
  const overlay = el('div', 'story-overlay', 'hidden'); // fail / end / fade card
  const fade = el('div', 'story-fade', 'hidden');
  const bars = el('div', 'letterbox', 'hidden', '<div></div><div></div>');
  document.body.append(menu, dlg, objective, health, overlay, fade, bars);
  const $ = (id) => document.getElementById(id);

  // ---- audio, defensive: glob bundles it when present, {} when not ----
  let audio = null, pendingMood = null, pendingLine = null, pendingSfx = null;
  const music = (mood) => { if (!audio) { if (mood) pendingMood = mood; return; }
    try { audio.initAudio?.(); if (mood) audio.playMusic?.(mood); } catch {} };
  const sfx = (n) => { if (!audio) { pendingSfx = n; return; } try { audio.sfx?.(n); } catch {} };
  const speak = (line) => {
    if (!audio) return new Promise((res) => { pendingLine = { line, res }; });
    try { return Promise.resolve(audio.speakLine?.(line)).catch(() => {}); }
    catch { return Promise.resolve(); }
  };
  try {
    const mods = import.meta.glob('./audio.js');
    const load = Object.values(mods)[0];
    // The module loads async, but boot may request menu music / the first
    // voice line immediately (integration QA caught both being dropped).
    // Replay only the latest pending mood/line/sfx once it arrives.
    if (load) load().then((m) => { audio = m;
      try { if (localStorage.getItem('rl-muted') === '1') m.setMuted?.(true); } catch {}
      if (pendingMood) music(pendingMood);
      if (pendingSfx) sfx(pendingSfx);
      if (pendingLine) { const pl = pendingLine; pendingLine = null; speak(pl.line).then(pl.res); }
      pendingMood = pendingLine = pendingSfx = null;
    }).catch(() => {});
  } catch { /* no audio yet — game must still run */ }

  // ---- 3D objective marker: gold ring + light beam, one draw each ----
  const marker3d = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.09, 8, 40),
    new THREE.MeshBasicMaterial({ color: 0xe8b64c, transparent: true, opacity: 0.95 }));
  ring.rotation.x = Math.PI / 2; ring.position.y = 0.25;
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.9, 26, 12, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xffd97a, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }));
  beam.position.y = 13;
  marker3d.add(ring, beam); marker3d.visible = false; scene.add(marker3d);

  const api = {
    active: false, menuOpen: false, controlsLocked: false, cam: null,
    pose: undefined, marker: null, objectiveText: '', machine: null,
    fight: null, chase: null, debug: {},
  };
  let npcs = new Map(), cars = new Map(), stepT = 0, dialogue = null, hitCool = 0, started = false;

  function makeNPC(kind) {
    try { if (ctx.character.buildNPC) return ctx.character.buildNPC(kind); } catch (e) { console.warn('[story] buildNPC failed, stand-in', kind, e); }
    const c = ctx.character.buildCharacter(); // honest stand-in, same shape
    const tint = { mira: 0x8a3b4d, police: 0x1d2c4a, gang1: 0x333333, gang2: 0x4a3421, gang3: 0x27351f }[kind];
    if (tint) c.group.traverse((o) => { if (o.isMesh && o.material?.color?.getHex() === 0x17506e) { o.material = o.material.clone(); o.material.color.setHex(tint); } });
    return c;
  }
  function spawnNPC(key, kind, x, z, heading = 0, pose = 'idle') {
    removeNPC(key);
    const obj = makeNPC(kind); obj.group.position.set(x, groundHeight(x, z), z); obj.group.rotation.y = heading;
    scene.add(obj.group);
    const n = { key, kind, obj, x, z, heading, pose, speed: 0, hitT: 0 };
    npcs.set(key, n); return n;
  }
  function removeNPC(key) { const n = npcs.get(key); if (n) { n.obj.group.removeFromParent(); npcs.delete(key); } }
  const clearNPCs = () => [...npcs.keys()].forEach(removeNPC);
  function spawnCar(key, x, z, heading, colour, police = false) {
    removeCar(key);
    const g = ctx.character.buildFallbackCar();
    g.traverse((o) => { if (o.isMesh && o.material?.color?.getHex() === 0x24455f) { o.material = o.material.clone(); o.material.color.setHex(colour); } });
    if (police) { // light bar: readable at phone size, two small boxes
      for (const [ox, c] of [[-0.4, 0x2255ff], [0.4, 0xff3322]]) {
        const b = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.14, 0.3),
          new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.7 }));
        b.position.set(ox, 1.38, -0.15); g.add(b);
      }
    }
    g.position.set(x, 0, z); g.rotation.y = heading; scene.add(g);
    cars.set(key, g); return g;
  }
  function removeCar(key) { const g = cars.get(key); if (g) { g.removeFromParent(); cars.delete(key); } }
  const clearCars = () => [...cars.keys()].forEach(removeCar);

  const face = (x, z, tx, tz) => Math.atan2(tx - x, tz - z);
  function placePlayer(x, z, heading, { car = null } = {}) {
    if (S.mode === 'car') ctx.exitCar();
    const p = ctx.resolveSolidAt ? ctx.resolveSolidAt(x, z, 0.38) : resolveCollisions(x, z, 0.38, S.colliders);
    Object.assign(S.player, { x: p.x, z: p.z, heading, speed: 0 });
    S.camYaw = heading;
    if (car) { ctx.ownCar?.(); Object.assign(S.car, { x: car[0], z: car[1], heading: car[2] ?? S.car.heading, speed: 0 }); }
    ctx.resetCamera();
  }
  // Staged-scene camera: sit off the subject's shoulder, look at the pair.
  function frameScene(x, z, tx, tz, dist = 6.5, h = 2.4) {
    const a = face(tx, tz, x, z);
    api.cam = { x: x + Math.sin(a + 0.55) * dist, z: z + Math.cos(a + 0.55) * dist, y: h,
      lx: (x + tx) / 2, lz: (z + tz) / 2, ly: 1.1 };
  }

  function save() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify({ step: currentStep(api.machine).id, at: Date.now() })); } catch {}
  }
  const readSave = () => { try { return parseSave(localStorage.getItem(SAVE_KEY)); } catch { return null; } };

  // ---- dialogue: scenes play themselves (founder playtest 2026-12-14).
  // A line stays for its reading time AND until its voice take ends, then
  // the next line comes on its own. No tap, no skip prompt. Timed in game
  // dt, so pausing the game pauses the scene instead of it running away
  // behind the pause card. Phone calls during free roam do NOT lock the
  // controls: Ryan answers and keeps walking/driving, like a real call.
  const DLG_SCALE = clamp(parseFloat(params.get('dlgScale')) || 1, 0.02, 1); // QA only
  function showDialogue(sceneId, onDone, opts = {}) {
    const sc = SCENES[sceneId]; if (!sc) return onDone();
    const lock = opts.lock ?? !sc.phone;
    dialogue = { sc, sceneId, i: 0, onDone, lock, onLine: opts.onLine, t: 0, need: 1, voiceDone: false, token: 0 };
    api.controlsLocked = lock;
    dlg.classList.remove('hidden'); dlg.classList.toggle('phone', !!sc.phone);
    $('dlg-phone').classList.toggle('hidden', !sc.phone);
    bars.classList.toggle('hidden', !lock);
    document.body.classList.toggle('in-scene', lock);
    if (sc.phone) sfx('phone');
    music(sc.mood); renderLine();
  }
  function renderLine() {
    const line = dialogue.sc.lines[dialogue.i];
    $('dlg-speaker').textContent = SPEAKERS[line.speaker] || '';
    $('dlg-speaker').className = line.speaker;
    $('dlg-text').textContent = line.text;
    $('dlg-text').className = line.speaker === 'narration' ? 'narration' : '';
    // Living conversation: speaker gestures (seeded by this exact line,
    // energy from its punctuation), everyone else listens — nods, tilts,
    // weight shifts. Special poses (sleep/smoke/hurt/sit) still win.
    const seed = [...line.id].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) % 997;
    const energy = clamp(.68 + (line.text.match(/!/g) || []).length * .22
      + (line.text.includes('?') ? .12 : 0) + Math.min(.22, line.text.length / 420), .55, 1.3);
    dialogue.talkSeed = seed; dialogue.talkEnergy = energy;
    const special = ['sleep', 'smoke', 'hurt', 'sit', 'down'];
    if (line.pose && special.includes(line.pose) && (line.speaker === 'ryan' || line.speaker === 'narration')) api.pose = line.pose;
    else if (dialogue.sc.phone) api.pose = api.pose === 'sleep' ? 'sleep' : 'phone';
    else if (line.speaker === 'ryan') api.pose = 'talk';
    else if (dialogue.lock) api.pose = ['sleep', 'smoke'].includes(api.pose) ? api.pose : 'listen';
    const npc = { mira: 'mira', man1: 'gang0', man2: 'gang1', officer: 'police0' }[line.speaker];
    for (const n of npcs.values()) {
      if (['down', 'hurt', 'fight'].includes(n.pose)) continue;
      n.pose = n.key === npc ? 'talk' : 'listen';
      n.talkSeed = seed + n.key.length * 37 + (n.key.charCodeAt(0) || 0);
      n.talkEnergy = energy;
      // Face the speaker (or Ryan) so heads and bodies address each other.
      const sp = npc && npcs.has(npc) && n.key !== npc ? npcs.get(npc) : S.player;
      n.heading = face(n.x, n.z, sp.x, sp.z);
    }
    if (npc && npcs.has(npc) && special.includes(line.pose) && line.pose !== 'sleep')
      npcs.get(npc).pose = line.pose;
    dialogue.onLine?.(dialogue.i, line);
    dialogue.t = 0;
    dialogue.need = lineSeconds(line.text) * DLG_SCALE + (dialogue.i === 0 ? 0.35 * DLG_SCALE : 0);
    const token = ++dialogue.token;
    dialogue.voiceDone = DLG_SCALE < 1; // accelerated QA does not wait on takes
    speak({ id: line.id, text: line.text, speaker: line.speaker })
      .then(() => { if (dialogue && dialogue.token === token) dialogue.voiceDone = true; });
  }
  function advanceDialogue() {
    if (!dialogue) return false;
    dialogue.i++;
    if (dialogue.i < dialogue.sc.lines.length) { renderLine(); return true; }
    const done = dialogue.onDone; dialogue = null; pendingLine = null;
    dlg.classList.add('hidden'); bars.classList.add('hidden');
    document.body.classList.remove('in-scene');
    api.controlsLocked = false; api.pose = undefined; api.cam = null;
    done(); return true;
  }
  function tickDialogue(dt) {
    if (!dialogue) return;
    dialogue.t += dt;
    // Voice normally ends the line; the reading floor stops a one-word take
    // flashing past, and the hard cap means a stuck audio file can never
    // soft-lock the chapter.
    if (dialogue.t >= dialogue.need && (dialogue.voiceDone || dialogue.t >= dialogue.need + 10))
      advanceDialogue();
  }
  // Persisted subtitle size (pause menu); dialogue is always subtitled.
  let bigSubs = false; try { bigSubs = localStorage.getItem('rl-subs') === 'large'; } catch {}
  dlg.classList.toggle('large', bigSubs);
  api.toggleSubs = () => { bigSubs = !bigSubs; dlg.classList.toggle('large', bigSubs);
    try { localStorage.setItem('rl-subs', bigSubs ? 'large' : 'normal'); } catch {} return bigSubs; };
  let muted = false; try { muted = localStorage.getItem('rl-muted') === '1'; } catch {}
  api.toggleMute = () => { muted = !muted; try { audio?.setMuted?.(muted); localStorage.setItem('rl-muted', muted ? '1' : '0'); } catch {} return muted; };
  api.settings = () => ({ muted, bigSubs });

  function setObjective(text, marker = null) {
    api.objectiveText = text || ''; api.marker = marker;
    objective.textContent = text || '';
    objective.classList.toggle('hidden', !text);
    marker3d.visible = !!marker;
    if (marker) marker3d.position.set(marker[0], 0, marker[1]);
  }
  function showCard(html, buttons) {
    overlay.innerHTML = `<div class="panel">${html}</div>`;
    overlay.classList.remove('hidden'); api.controlsLocked = true;
    for (const [id, fn] of buttons) $(id)?.addEventListener('click', () => { overlay.classList.add('hidden'); api.controlsLocked = false; fn(); });
  }
  function fadeThrough(mid, keepLocked = false) {
    fade.classList.remove('hidden'); fade.style.opacity = '1'; api.controlsLocked = true;
    const k = DLG_SCALE < 1 ? 0.15 : 1;
    setTimeout(() => { mid(); fade.style.opacity = '0';
      setTimeout(() => { fade.classList.add('hidden'); if (!keepLocked) api.controlsLocked = false; }, 650 * k); }, 700 * k);
  }


  // ---- Ryan's house interior (src/interior.js) ----
  let interior = null;
  function showInterior(mood) {
    if (!interior) { interior = createHouseInterior(THREE, LOC.house[0], LOC.house[1]); scene.add(interior); }
    interior.visible = true; interior.userData.setMood(mood);
    return interior;
  }
  // spot = ROOM local [x, y, z]; cam/look are room-local too.
  function placeInterior(spot, heading, cam, look) {
    if (S.mode === 'car') ctx.exitCar();
    S.sceneY = ROOM.y + spot[1];
    Object.assign(S.player, { x: LOC.house[0] + spot[0], z: LOC.house[1] + spot[2], heading, speed: 0 });
    S.camYaw = heading;
    api.cam = { x: LOC.house[0] + cam[0], y: ROOM.y + cam[1], z: LOC.house[1] + cam[2],
      lx: LOC.house[0] + look[0], ly: ROOM.y + look[1], lz: LOC.house[1] + look[2] };
  }
  function leaveInterior() {
    S.sceneY = null; if (interior) interior.visible = false; api.cam = null; api.pose = undefined;
    placePlayer(LOC.spawn[0], LOC.spawn[1], face(...LOC.spawn, ...LOC.car));
  }
  const BED_CAM = [[0.35, 1.6, 1.5], [-2.25, 0.68, -0.5]];
  const ROOM_CAM = [[2.3, 1.95, 2.15], [-0.9, 1.05, -0.9]];

  const gangKinds = ['gang1', 'gang2', 'gang3', 'gang2'];
  function stageCafeCast(withGang) {
    spawnNPC('mira', 'mira', LOC.cafe[0], LOC.cafe[1] + 1.2, 0, 'idle');
    if (withGang) [[-3.2, 4.5], [3.2, 4.5], [-5.5, 7], [5.5, 7]].forEach(([ox, oz], i) =>
      spawnNPC(`gang${i}`, gangKinds[i], LOC.cafe[0] + ox, LOC.cafe[1] + oz, Math.PI, 'idle'));
  }

  // ---- step entry: staging lives here, progression in the machine ----
  function enterStep() {
    const s = currentStep(api.machine); stepT = 0; api.fight = null; api.chase = null;
    health.classList.add('hidden'); save();
    if (s.daylight) ctx.setDaylight(s.daylight);
    music(s.mood);
    api.debug.step = s.id;
    const go = (ev) => { if (machineEvent(api.machine, ev)) enterStep(); };

    if (s.type === 'end') {
      setObjective(''); clearNPCs(); clearCars(); sfx('sting');
      showCard(`<p class="menu-kicker">Chapter 1</p><h1 class="end-title">To be<br>continued</h1>
        <p class="sub">"Before her... he will have to kill me."</p>
        <button id="end-roam">Free Roam</button><button id="end-menu">Main Menu</button>`,
        [['end-roam', () => stopStory()], ['end-menu', () => { stopStory(); openMenu(); }]]);
      return;
    }
    if (s.type === 'goto') { setObjective(s.objective, LOC[s.at]); if (s.id === 'rush_cafe') stageCafeCast(true); return; }
    if (s.type === 'roam') { setObjective(s.objective); ctx.toast('Free roam', 2.2); return; }
    if (s.type === 'chase') {
      api.chase = createChase(); setObjective(s.objective, [api.chase.x, api.chase.z]);
      spawnCar('gangcar', api.chase.x, api.chase.z, -Math.PI / 2, 0x15181c);
      ['gang0', 'gang1', 'gang2', 'gang3'].forEach(removeNPC); removeNPC('police0'); removeCar('policecar');
      return;
    }
    if (s.type === 'fight') {
      const c = s.fight === 'cafe' ? LOC.cafeFront : LOC.ambush;
      api.fight = createFight(s.fight, c[0], c[1] + (s.fight === 'cafe' ? 2 : 0));
      api.fight.enemies.forEach((e, i) => { const n = spawnNPC(`gang${i}`, gangKinds[i], e.x, e.z, Math.PI, 'fight'); n.enemy = e; });
      health.classList.remove('hidden'); updateHealth();
      setObjective(s.objective); sfx('sting'); return;
    }
    // dialogue steps, staged
    setObjective(s.objective);
    let dlgOpts = {};
    if (s.id === 'wake') {
      // Inside his house, in bed — not on the road (founder playtest).
      clearNPCs(); clearCars(); showInterior('morning');
      placeInterior(ROOM.bedFeet, 0, ...BED_CAM); ctx.resetCamera();
      dlgOpts = { lock: true, onLine: (i) => {
        if (i === 0) { placeInterior(ROOM.bedFeet, 0, ...BED_CAM); api.pose = 'sleep'; }
        else if (i <= 2) { placeInterior(ROOM.bedSit, Math.PI / 2, ...BED_CAM); api.pose = 'sit'; }
        else { placeInterior(ROOM.window, Math.PI + 0.35, ...ROOM_CAM); api.pose = 'phone'; }
      } };
    }
    if (s.id === 'coffee') {
      placePlayer(LOC.cafeFront[0] - 0.8, -26.2, Math.PI);
      stageCafeCast(false); npcs.get('mira').pose = 'talk';
      frameScene(S.player.x, S.player.z, LOC.cafe[0], LOC.cafe[1], 3.3, 1.9);
    }
    if (s.id === 'confrontation') {
      placePlayer(LOC.cafeFront[0], LOC.cafeFront[1] + 3.5, Math.PI);
      stageCafeCast(true); frameScene(S.player.x, S.player.z, LOC.cafe[0], LOC.cafe[1] + 3, 6.8, 2.7);
    }
    if (s.id === 'after_fight' || s.id === 'police') {
      if (!npcs.has('mira')) { placePlayer(LOC.cafeFront[0], LOC.cafeFront[1] + 3, Math.PI); stageCafeCast(true);
        ['gang0','gang1','gang2','gang3'].forEach((k) => { const n = npcs.get(k); if (n) n.pose = 'down'; }); }
    }
    if (s.id === 'after_fight') { frameScene(S.player.x, S.player.z, LOC.cafe[0], LOC.cafe[1], 5.2, 2.3); }
    if (s.id === 'police') {
      ['gang0', 'gang1', 'gang2', 'gang3'].forEach((k) => { const n = npcs.get(k); if (n) n.pose = 'down'; });
      spawnCar('policecar', LOC.cafe[0] + 9, -19, Math.PI / 2, 0xe8ecf0, true);
      spawnNPC('police0', 'police', S.player.x + 2.2, S.player.z - 1, face(S.player.x + 2.2, S.player.z - 1, S.player.x, S.player.z), 'talk');
      spawnNPC('police1', 'police', LOC.cafe[0] + 6.5, -20.5, Math.PI, 'idle');
      frameScene(S.player.x, S.player.z, S.player.x + 2.2, S.player.z - 1, 5.2, 2.3);
    }
    if (s.id === 'cigarette') {
      placePlayer(LOC.cigarette[0], LOC.cigarette[1], face(...LOC.cigarette, ...LOC.drop));
      clearNPCs(); clearCars();
      spawnCar('policecar', LOC.drop[0] + 4, -19, Math.PI / 2, 0xe8ecf0, true);
      spawnCar('gangcar', LOC.drop[0] - 5, -19, -Math.PI / 2, 0x15181c);
      spawnNPC('police0', 'police', LOC.drop[0] + 1.5, -21, -Math.PI / 2, 'talk');
      [[-1, -21.5], [-3, -20.5], [0.5, -17], [-2.5, -16.5]].forEach(([ox, z], i) =>
        spawnNPC(`gang${i}`, gangKinds[i], LOC.drop[0] + ox, z, Math.PI / 2, 'idle'));
      frameScene(S.player.x, S.player.z, ...LOC.drop, 5, 2.2);
    }
    if (s.id === 'escape') { clearCars(); }
    if (s.id === 'sleep') {
      clearNPCs(); clearCars();
      if (S.mode === 'car') ctx.exitCar();
      ctx.ownCar?.();
      Object.assign(S.car, { x: LOC.car[0], z: LOC.car[1], speed: 0 });
      showInterior('dusk');
      placeInterior(ROOM.stand, Math.PI / 2 - 0.5, ...ROOM_CAM); ctx.resetCamera();
      dlgOpts = { lock: true, onLine: (i) => {
        if (i === 0) { placeInterior(ROOM.stand, Math.PI / 2 - 0.5, ...ROOM_CAM); api.pose = 'listen'; }
        else if (i === 1) { placeInterior(ROOM.bedSit, Math.PI / 2, ...BED_CAM); api.pose = 'sit'; }
        else { showInterior('night'); placeInterior(ROOM.bedFeet, 0, ...BED_CAM); api.pose = 'sleep'; }
      } };
    }
    if (s.id === 'ambush') {
      placePlayer(LOC.ambush[0], LOC.ambush[1] + 4, Math.PI, { car: [LOC.ambush[0] + 8, LOC.ambush[1] + 7, -0.6] });
      spawnCar('gangcar', LOC.ambush[0] - 7, LOC.ambush[1] - 3, 0.7, 0x15181c);
      [[-3.2, -2.5], [3.2, -2.5], [-5.5, 1.5], [5.5, 1.5]].forEach(([ox, oz], i) =>
        spawnNPC(`gang${i}`, gangKinds[i], LOC.ambush[0] + ox, LOC.ambush[1] + oz, 0, 'idle'));
      frameScene(S.player.x, S.player.z, LOC.ambush[0], LOC.ambush[1] - 2, 6.8, 2.7);
    }
    if (s.id === 'reveal' || s.id === 'final') {
      if (!npcs.has('gang0')) { // Continue landed here: restage the ambush cast
        placePlayer(LOC.ambush[0], LOC.ambush[1] + 3, Math.PI);
        [[-1.5, -1], [2.5, 0.5], [-4, 1.5], [4.5, 2]].forEach(([ox, oz], i) =>
          spawnNPC(`gang${i}`, gangKinds[i], LOC.ambush[0] + ox, LOC.ambush[1] + oz, 0, i === 0 ? 'hurt' : 'down'));
      }
      const n = npcs.get('gang0'); if (n) n.pose = 'hurt';
      frameScene(S.player.x, S.player.z, n?.x ?? LOC.ambush[0], n?.z ?? LOC.ambush[1], 4.4, 2.0);
    }
    showDialogue(s.scene, () => {
      if (s.id === 'police') { clearNPCs(); clearCars(); }
      if (s.id === 'wake') return fadeThrough(() => { leaveInterior(); go('dialogueDone'); });
      if (s.id === 'sleep') return fadeThrough(() => {
        // Morning in the same room first (standing, dressed, no phone call),
        // then out of the door into the day. Never a teleport from the road.
        ctx.setDaylight('morning'); showInterior('morning');
        placeInterior(ROOM.stand, Math.PI / 2 - 0.4, ...ROOM_CAM); api.pose = 'idle';
        api.controlsLocked = true;
        setTimeout(() => fadeThrough(() => { leaveInterior(); go('dialogueDone'); }),
          DLG_SCALE < 1 ? 350 : 2100);
      }, true);
      go('dialogueDone');
    }, dlgOpts);
  }

  function updateHealth() { if (api.fight) $('health-fill').style.width = `${clamp(api.fight.playerHp, 0, 100)}%`; }

  function failFight() {
    machineEvent(api.machine, 'fightLost'); sfx('sting');
    showCard(`<h1 class="end-title">Ryan is down</h1><p class="sub">Mira is still counting on him.</p>
      <button id="retry">Retry</button>`, [['retry', () => {
        machineEvent(api.machine, 'retry');
        const s = currentStep(api.machine);
        const c = s.fight === 'cafe' ? [LOC.cafeFront[0], LOC.cafeFront[1] + 3.5] : [LOC.ambush[0], LOC.ambush[1] + 4];
        placePlayer(c[0], c[1], Math.PI); enterStep();
      }]]);
  }

  function startStory(stepId) {
    api.active = true; api.menuOpen = false; menu.classList.add('hidden');
    dialogue = null; dlg.classList.add('hidden'); overlay.classList.add('hidden');
    api.controlsLocked = false; api.cam = null; api.pose = undefined;
    api.machine = createMachine(stepId);
    clearNPCs(); clearCars();
    // Continuing mid-chapter: put Ryan somewhere sane for that step.
    const s = currentStep(api.machine);
    if (stepId && stepId !== 'wake') {
      const near = { drive_cafe: LOC.spawn, roam1: LOC.cafeFront, rush_cafe: LOC.cigarette, roam2: LOC.cafeFront,
        cig_go: LOC.cafeFront, go_home: LOC.cigarette, morning: LOC.spawn,
        call2: LOC.cafeFront, call3: LOC.cafeFront, escape: LOC.cigarette, confrontation: LOC.cafeFront }[s.id];
      if (s.type === 'fight') placePlayer(...(s.fight === 'cafe' ? [LOC.cafeFront[0], LOC.cafeFront[1] + 3.5] : [LOC.ambush[0], LOC.ambush[1] + 4]), Math.PI);
      else if (near) placePlayer(near[0], near[1], S.player.heading, s.id === 'morning' || s.id === 'drive_cafe' ? { car: [LOC.car[0], LOC.car[1], S.car.heading] } : {});
      if (s.id === 'cafe_fight') stageCafeCast(false);
    }
    music('roam'); enterStep();
  }
  function stopStory() {
    api.active = false; api.machine = null; api.fight = null; api.chase = null;
    dialogue = null; dlg.classList.add('hidden'); health.classList.add('hidden');
    clearNPCs(); clearCars(); setObjective(''); api.cam = null; api.pose = undefined;
    if (S.sceneY != null) leaveInterior();
    api.controlsLocked = false; ctx.setDaylight('day'); music('roam');
  }
  function openMenu() {
    api.menuOpen = true; menu.classList.remove('hidden');
    const sv = readSave();
    const c = $('menu-continue');
    c.classList.toggle('hidden', !sv || sv.step === 'wake');
    if (sv) c.textContent = `Continue — ${STEPS.find((s) => s.id === sv.step)?.objective || 'Chapter 1'}`;
    music('menu');
  }
  $('menu-story').addEventListener('click', () => { sfx('ui'); try { localStorage.removeItem(SAVE_KEY); } catch {} startStory('wake'); });
  $('menu-continue').addEventListener('click', () => { sfx('ui'); startStory(readSave()?.step || 'wake'); });
  $('menu-roam').addEventListener('click', () => { sfx('ui'); api.menuOpen = false; menu.classList.add('hidden'); music('roam'); ctx.toast("Free roam", 2.2); });

  api.onHit = () => {
    if (dialogue) return;
    if (!api.active || !api.fight || hitCool > 0 || S.mode !== 'foot') return;
    hitCool = 0.34;
    const e = playerHit(api.fight, S.player);
    if (e) {
      sfx('punch');
      S.player.heading = face(S.player.x, S.player.z, e.x, e.z); // lock-on
      const n = npcs.get(`gang${e.i}`); if (n) { n.hitT = 1; if (e.hp <= 0) n.pose = 'down'; }
      if (fightWon(api.fight)) { const f = api.fight; api.fight = null; health.classList.add('hidden'); if (machineEvent(api.machine, 'fightWon')) enterStep(); void f; }
    }
  };
  api.onAction = () => false; // dialogue is automatic; ACTION never skips a line
  api.sfx = sfx;
  api.inScene = () => !!dialogue;
  api.talkFor = () => dialogue ? { seed: dialogue.talkSeed ?? 3,
    energy: dialogue.talkEnergy ?? .85, lineT: dialogue.t } : null;
  api.dialogueState = () => dialogue ? { scene: dialogue.sceneId, i: dialogue.i,
    text: dialogue.sc.lines[dialogue.i]?.text, lock: dialogue.lock } : null;
  // Story people and story cars are solid for Ryan and for driving.
  api.solidCircles = () => [...npcs.values()].map((n) => ({ x: n.x, z: n.z, r: n.pose === 'down' ? 0.3 : 0.34 }));
  api.solidBoxes = () => [...cars.values()].map((g) => ({ x: g.position.x, z: g.position.z, w: 1.9, d: 4.5, ry: g.rotation.y }));
  api.startStory = startStory; api.stopStory = stopStory; api.openMenu = openMenu;
  api.advanceDialogue = advanceDialogue;

  api.boot = () => {
    if (started) return; started = true;
    const dbg = params.get('story');
    // Discreet QA hooks: ?story=menu|cafe|fight|objective|chase|end|<stepId>
    const map = { cafe: 'coffee', fight: 'cafe_fight', objective: 'drive_cafe', chase: 'cigarette', end: 'end', ambush: 'ambush_fight' };
    if (dbg === 'menu') return openMenu();
    if (dbg && dbg !== 'off') return startStory(map[dbg] || dbg);
    if (dbg === 'off' || params.get('spawn') || params.get('auto')) return; // old QA captures
    openMenu();
  };

  api.update = (dt) => {
    tickDialogue(dt);
    hitCool = Math.max(0, hitCool - dt);
    // NPCs: few, flat loop, no allocation beyond the animate arg contract.
    for (const n of npcs.values()) {
      if (n.enemy && api.fight) { n.x = n.enemy.x; n.z = n.enemy.z; n.heading = n.enemy.heading; n.speed = n.enemy.speed; n.hitT = n.enemy.hitT; n.strikeT = n.enemy.attackT > 0 ? n.enemy.attackT / 0.38 : 0; if (n.enemy.hp <= 0) n.pose = 'down'; else if (n.enemy.attackT > 0) n.pose = 'fight'; }
      n.obj.group.position.set(n.x, groundHeight(n.x, n.z), n.z); n.obj.group.rotation.y = n.heading;
      if (Math.hypot(n.x - S.player.x, n.z - S.player.z) < 90)
        try { n.obj.animate({ speed: n.speed || 0, dt, hitT: n.hitT || 0, strikeT: n.strikeT || 0, dodgeT: 0, time: S.time, pose: n.pose, talk: (n.pose === 'talk' || n.pose === 'listen')
          ? { seed: n.talkSeed ?? 5, energy: n.talkEnergy ?? .85, lineT: dialogue ? dialogue.t : S.time } : null }); } catch {}
    }
    if (marker3d.visible) { const k = 1 + Math.sin(S.time * 3.2) * 0.08; ring.scale.set(k, k, 1); }
    if (api.active && api.marker && api.objectiveText && (api._objT = (api._objT || 0) - dt) <= 0) {
      api._objT = 0.2; const pp = S.mode === 'car' ? S.car : S.player;
      const dx = api.marker[0] - pp.x, dz = api.marker[1] - pp.z;
      let a = Math.atan2(dx, dz) - S.camYaw; while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI;
      // Heading decreases turning right (logic.js), so screen angle is -a.
      const arrows = ['↑','↗','→','↘','↓','↙','←','↖'];
      const arrow = arrows[Math.round(((((-a) % (2*Math.PI)) + 2*Math.PI) % (2*Math.PI)) / (Math.PI/4)) % 8];
      objective.textContent = `${api.objectiveText}  ${arrow} ${Math.round(Math.hypot(dx, dz))} m`;
    }
    if (!api.active || !api.machine || dialogue || api.controlsLocked) return;
    const s = currentStep(api.machine); stepT += dt;
    const p = S.mode === 'car' ? S.car : S.player;
    if (s.type === 'goto') {
      const [tx, tz] = LOC[s.at];
      if (Math.hypot(p.x - tx, p.z - tz) <= s.radius && machineEvent(api.machine, 'arrived')) enterStep();
    } else if (s.type === 'roam') {
      const [ax, az] = LOC[s.awayFrom];
      // Timer ALWAYS ends free roam (distance just ends it sooner): no soft-lock.
      if ((stepT >= s.seconds * (DLG_SCALE < 1 ? 0.06 : 1) || (stepT > 12 && Math.hypot(p.x - ax, p.z - az) > s.awayDist)) && machineEvent(api.machine, 'roamDone')) enterStep();
    } else if (s.type === 'fight' && api.fight) {
      if (S.mode === 'car') ctx.exitCar(); // fists, not bumpers
      const dmg = stepFight(api.fight, dt, { x: S.player.x, z: S.player.z, dodging: S.dodgeT > 0.25 });
      for (const e of api.fight.enemies) { const c = ctx.resolveSolidAt ? ctx.resolveSolidAt(e.x, e.z, 0.38, { skipPeople: true }) : resolveCollisions(e.x, e.z, 0.38, S.colliders); e.x = c.x; e.z = c.z; }
      if (dmg) { sfx('punch'); S.hurtT = 1; updateHealth(); } // Ryan flinches (main decays hurtT)
      if (fightLost(api.fight)) { api.fight = null; failFight(); }
    } else if (s.type === 'chase' && api.chase) {
      stepChase(api.chase, dt * (DLG_SCALE < 1 ? 6 : 1), p);
      const g = cars.get('gangcar');
      if (g) { g.position.set(api.chase.x, 0, api.chase.z);
        g.userData.spinWheels?.(api.chase.speed, 0, dt); }
      api.marker = [api.chase.x, api.chase.z]; marker3d.position.set(api.chase.x, 0, api.chase.z);
      if (api.chase.done && machineEvent(api.machine, 'chaseDone')) enterStep();
    }
  };
  return api;
}
