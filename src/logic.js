// Pure game logic — no DOM, no Three.js. Unit-tested in tests/logic.test.js.
//
// Coordinate convention (whole game):
//   metres, x/z ground plane, y up.
//   heading 0 faces +Z, heading +PI/2 faces +X.
//   forward(h) = [sin(h), cos(h)] in (x, z). This matches Three.js
//   rotation.y = h for a model whose nose points along +Z.

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const dist2 = (ax, az, bx, bz) => (ax - bx) ** 2 + (az - bz) ** 2;

export function forward(h) { return [Math.sin(h), Math.cos(h)]; }

/** Shortest signed angle from a to b, in (-PI, PI]. */
export function angleDelta(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d <= -Math.PI) d += Math.PI * 2;
  return d;
}
export function lerpAngle(a, b, t) { return a + angleDelta(a, b) * clamp(t, 0, 1); }

/**
 * Joystick deflection. (dx, dy) = thumb offset from origin in px
 * (screen space: +y down). Returns unit-clamped vector + magnitude 0..1
 * with a small dead zone. Magnitude drives walk -> run (CONTROLS.md:
 * push further = run, no sprint button).
 */
export function joystickVector(dx, dy, radius = 60, dead = 0.12) {
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return { x: 0, y: 0, mag: 0 };
  const raw = clamp(len / radius, 0, 1);
  if (raw <= dead) return { x: 0, y: 0, mag: 0 };
  const mag = (raw - dead) / (1 - dead);
  return { x: (dx / len) * mag, y: (dy / len) * mag, mag };
}

/** On-foot speed (m/s) from joystick magnitude: walk, then run near full push. */
export function footSpeed(mag) {
  if (mag <= 0) return 0;
  const WALK = 2.2, RUN = 6.5;
  return mag < 0.65 ? lerp(0.6, WALK, mag / 0.65) : lerp(WALK, RUN, (mag - 0.65) / 0.35);
}

/**
 * Circle vs oriented box {x,z,w,d,ry}. ry is a Three.js Y rotation:
 * local +X maps to world (cos ry, -sin ry), local +Z to (sin ry, cos ry).
 * Returns null if clear, else {x,z,depth} = corrected centre + push depth.
 */
export function circleVsBox(px, pz, r, b) {
  const c = Math.cos(b.ry || 0), s = Math.sin(b.ry || 0);
  const dx = px - b.x, dz = pz - b.z;
  const lx = c * dx - s * dz, lz = s * dx + c * dz;      // world -> box local
  const hw = b.w / 2, hd = b.d / 2;
  const qx = clamp(lx, -hw, hw), qz = clamp(lz, -hd, hd);
  let ox = lx - qx, oz = lz - qz;
  const d2 = ox * ox + oz * oz;
  let nlx, nlz, depth;
  if (d2 > 1e-12) {
    const d = Math.sqrt(d2);
    if (d >= r) return null;
    depth = r - d;
    nlx = lx + (ox / d) * depth; nlz = lz + (oz / d) * depth;
  } else {
    // Centre inside the box: leave by the nearest face.
    const ex = hw - Math.abs(lx), ez = hd - Math.abs(lz);
    if (ex < ez) { depth = ex + r; nlx = (lx >= 0 ? 1 : -1) * (hw + r); nlz = lz; }
    else { depth = ez + r; nlx = lx; nlz = (lz >= 0 ? 1 : -1) * (hd + r); }
  }
  return { x: b.x + c * nlx + s * nlz, z: b.z - s * nlx + c * nlz, depth };
}

/**
 * Resolve a circle against nearby boxes only (cheap broad-phase by centre
 * distance). Two passes so corners between two buildings settle.
 * Returns {x, z, hit, maxDepth}.
 */
export function resolveCollisions(px, pz, r, boxes) {
  let x = px, z = pz, hit = false, maxDepth = 0;
  for (let pass = 0; pass < 2; pass++) {
    for (const b of boxes) {
      const reach = Math.max(b.w, b.d) / 2 + r + 2;
      if (Math.abs(b.x - x) > reach || Math.abs(b.z - z) > reach) continue;
      const res = circleVsBox(x, z, r, b);
      if (res) { x = res.x; z = res.z; hit = true; maxDepth = Math.max(maxDepth, res.depth); }
    }
  }
  return { x, z, hit, maxDepth };
}

/** Clamp a position into island bounds [minX,minZ,maxX,maxZ] plus margin. */
export function clampToBounds(x, z, bounds, margin = 15) {
  return {
    x: clamp(x, bounds[0] - margin, bounds[2] + margin),
    z: clamp(z, bounds[1] - margin, bounds[3] + margin),
  };
}

/** Distance from a point to an axis-aligned bounds rect (0 when inside). */
export function boundsDistance(x, z, b) {
  const dx = Math.max(b[0] - x, 0, x - b[2]);
  const dz = Math.max(b[1] - z, 0, z - b[3]);
  return Math.hypot(dx, dz);
}

/**
 * Chunk streaming decision with hysteresis.
 * chunks: [{id, bounds}], loadedIds: Set/array of currently loaded ids.
 * Load when bounds distance <= loadR; unload only beyond unloadR (> loadR)
 * so standing on a border does not thrash. `toLoad` is nearest-first so the
 * caller can cap concurrent loads and still get the important chunk first.
 */
export function selectChunks(x, z, chunks, loadedIds, loadR = 170, unloadR = 275) {
  const loaded = loadedIds instanceof Set ? loadedIds : new Set(loadedIds);
  const toLoad = [], toUnload = [];
  for (const ch of chunks) {
    const d = ch.bounds ? boundsDistance(x, z, ch.bounds)
      : Math.hypot(x - ch.center[0], z - ch.center[1]);
    if (!loaded.has(ch.id) && d <= loadR) toLoad.push({ id: ch.id, d });
    else if (loaded.has(ch.id) && d > unloadR) toUnload.push(ch.id);
  }
  toLoad.sort((a, b) => a.d - b.d);
  return { toLoad: toLoad.map((t) => t.id), toUnload };
}

export const CAR = { maxSpeed: 38, maxReverse: 10, accel: 13, brake: 22, reverseAccel: 8, drag: 0.35, rolling: 1.2, handbrake: 16 };

/**
 * One arcade car physics step. State {x,z,heading,speed} (speed signed m/s),
 * input {gas 0..1, brake 0..1, steer -1..1 (+1 = right), handbrake bool}.
 * BRAKE first brakes, then reverses once (nearly) stopped — one button,
 * per CONTROLS.md. Steering is speed-sensitive and flips in reverse.
 * Pure: returns a new state, does not mutate.
 */
export function carStep(st, input, dt) {
  dt = clamp(dt, 0, 0.05);
  let { x, z, heading, speed } = st;
  const gas = clamp(input.gas || 0, 0, 1), brake = clamp(input.brake || 0, 0, 1);
  const steer = clamp(input.steer || 0, -1, 1);

  if (gas > 0) speed += CAR.accel * gas * (1 - Math.max(0, speed) / (CAR.maxSpeed * 1.15)) * dt;
  if (brake > 0) {
    if (speed > 0.4) speed -= CAR.brake * brake * dt;
    else speed -= CAR.reverseAccel * brake * dt;
  }
  if (input.handbrake) {
    const dec = CAR.handbrake * dt;
    speed = Math.abs(speed) <= dec ? 0 : speed - Math.sign(speed) * dec;
  }
  // Drag + rolling resistance; never let resistance flip the sign.
  if (!gas && !brake) {
    const dec = (CAR.rolling + Math.abs(speed) * CAR.drag) * dt;
    speed = Math.abs(speed) <= dec ? 0 : speed - Math.sign(speed) * dec;
  } else {
    speed -= speed * CAR.drag * 0.35 * dt;
  }
  speed = clamp(speed, -CAR.maxReverse, CAR.maxSpeed);

  if (Math.abs(speed) > 0.05 && steer !== 0) {
    // Full lock is useful in a car park, dangerous at 130 km/h.
    const authority = lerp(1.15, 0.42, clamp(Math.abs(speed) / CAR.maxSpeed, 0, 1));
    const grip = input.handbrake ? 1.35 : 1;
    // Three.js is right-handed: facing +Z, screen-right is -X, so turning
    // right DECREASES a rotation.y-style heading.
    heading -= steer * authority * grip * Math.sign(speed) * clamp(Math.abs(speed) / 6, 0, 1) * dt;
  }
  const [fx, fz] = forward(heading);
  x += fx * speed * dt; z += fz * speed * dt;
  return { x, z, heading, speed };
}

/**
 * Rotation.y offset to add to a heading for a GLB whose nose points along
 * `axis` ("+z" | "-z" | "+x" | "-x", loose spellings tolerated).
 * Unknown/missing -> 0 (assume +Z; integrator should eyeball the car once).
 */
export function forwardAxisOffset(axis) {
  const a = String(axis || '').toLowerCase().replace(/[\s_]/g, '');
  if (!a) return 0;
  if (a.includes('-x') || a.includes('x-') || a.includes('minusx') || a === 'negx') return Math.PI / 2;
  if (a.includes('-z') || a.includes('z-') || a === 'negz' || a.includes('minusz')) return Math.PI;
  if (a.includes('+x') || a.includes('x+') || a === 'x' || a.includes('posx')) return -Math.PI / 2;
  return 0; // +z / z / anything else
}
