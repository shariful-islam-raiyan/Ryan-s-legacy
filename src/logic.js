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

/** Frame-rate-independent exponential smoothing factor for rate k (1/s). */
export function dampFactor(k, dt) { return 1 - Math.exp(-k * clamp(dt, 0, 0.05)); }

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
 * One on-foot movement step with real acceleration instead of instant speed.
 * State {vx, vz, heading}; dir is a unit [x, z] wish direction (or [0,0]),
 * mag the joystick magnitude. Velocity chases the wish velocity as a VECTOR,
 * so starting ramps up (~0.5 s to full run), stopping plants in ~0.3 s, and
 * changing direction arcs through the old momentum instead of snapping.
 * Wish speed is cut when the wish direction fights the current heading
 * (a running 180 turn slows, plants, then goes), and heading turn rate is
 * capped, slower at run speed than at a walk. Returns the new state plus
 * speed (m/s) and turn (signed rad/s, + = turning left) for lean animation.
 * Pure: does not mutate.
 */
export function footStep(st, dir, mag, dt) {
  dt = clamp(dt, 0, 0.05);
  let { vx = 0, vz = 0, heading = 0 } = st;
  const curSpeed = Math.hypot(vx, vz);
  let wishSpeed = footSpeed(mag);
  let turn = 0;
  if (mag > 0 && (dir[0] || dir[1])) {
    const target = Math.atan2(dir[0], dir[1]);
    const delta = angleDelta(heading, target);
    // Facing away from where you want to go: bleed speed while turning.
    wishSpeed *= 0.30 + 0.70 * clamp((Math.cos(delta) + 0.25) / 1.25, 0, 1);
    const maxRate = lerp(10.5, 5.2, clamp(curSpeed / 6.5, 0, 1)); // rad/s
    const step = clamp(delta, -maxRate * dt, maxRate * dt);
    heading += step;
    turn = dt > 0 ? step / dt : 0;
  }
  const wx = dir[0] * wishSpeed, wz = dir[1] * wishSpeed;
  // Accelerate a touch slower than we brake: weight going, grip stopping.
  const k = wishSpeed <= 0 ? 10 : wishSpeed > curSpeed ? 4.6 : 8.5;
  const f = dampFactor(k, dt);
  vx += (wx - vx) * f; vz += (wz - vz) * f;
  if (wishSpeed <= 0 && Math.hypot(vx, vz) < 0.04) { vx = 0; vz = 0; }
  return { vx, vz, heading, speed: Math.hypot(vx, vz), turn };
}

/** Steps per second at a ground speed: cadence grows slower than speed, so
 *  stride length (speed / cadence) lengthens from walk to run like a human. */
export function gaitCadence(speed) {
  const s = Math.abs(speed);
  return s <= 0 ? 0 : clamp(1.5 + s * 0.29, 1.6, 3.45);
}

/**
 * Punch timing curve over u = 0..1 of the action. wind = coil amount during
 * the short wind-up, k = strike extension: fast snap out, brief hold at full
 * extension, slower recover. Pure so the timing is unit-testable.
 */
export function punchCurve(u) {
  u = clamp(u, 0, 1);
  if (u < 0.22) return { wind: Math.sin((u / 0.22) * Math.PI / 2), k: 0 };
  if (u < 0.45) { const t = (u - 0.22) / 0.23; return { wind: 0, k: 1 - (1 - t) ** 3 }; }
  if (u < 0.58) return { wind: 0, k: 1 };
  const t = (u - 0.58) / 0.42;
  return { wind: 0, k: 1 - t * t * (3 - 2 * t) };
}

/** Hurt-flinch curve over u = 0..1: near-instant snap, long settle. */
export function hurtCurve(u) {
  u = clamp(u, 0, 1);
  if (u < 0.16) { const t = u / 0.16; return 1 - (1 - t) ** 3; }
  const t = (u - 0.16) / 0.84;
  return 1 - t * t * (3 - 2 * t);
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

/**
 * Terrain height (m). The island is flat y=0 except the NW jungle hill: a
 * visual ellipsoid in chunk 01, centre (-330,-165), radii 83.6 x 60.8 m,
 * sphere centre y=-0.4 with y-radius 13.3 (top 12.9) -- measured in
 * tools/map-fix/REPORT.md, and the trees are grounded on that surface.
 * Before this the player/car stayed at y=0 and walked INTO the hill mesh.
 * Exact ellipsoid surface, clamped to the flat island at its rim.
 */
export function groundHeight(x, z) {
  const q = ((x + 330) / 83.6) ** 2 + ((z + 165) / 60.8) ** 2;
  if (q >= 1) return 0;
  return Math.max(0, -0.4 + 13.3 * Math.sqrt(1 - q));
}
/** Terrain gradient [dh/dx, dh/dz], magnitude capped (rim is near-vertical
 *  in the ellipsoid maths; the cap is for speed/lean effects, not height). */
export function groundGradient(x, z) {
  const e = 1.2;
  let gx = (groundHeight(x + e, z) - groundHeight(x - e, z)) / (2 * e);
  let gz = (groundHeight(x, z + e) - groundHeight(x, z - e)) / (2 * e);
  const m = Math.hypot(gx, gz);
  if (m > 0.85) { gx *= 0.85 / m; gz *= 0.85 / m; }
  return [gx, gz];
}
/** Slope along a unit direction: + = uphill in that direction. */
export function slopeAlong(x, z, dx, dz) {
  const [gx, gz] = groundGradient(x, z);
  return gx * dx + gz * dz;
}

export const CAR = { maxSpeed: 38, maxReverse: 10, accel: 13, brake: 22, reverseAccel: 8, drag: 0.35, rolling: 1.2, handbrake: 16 };

/**
 * One arcade car physics step. State {x,z,heading,speed} (speed signed m/s),
 * input {gas 0..1, brake 0..1, steer -1..1 (+1 = right), handbrake bool}.
 * BRAKE first brakes, then reverses once (nearly) stopped — one button,
 * per CONTROLS.md. Steering is speed-sensitive and flips in reverse.
 * The state also carries smoothed controls and body motion so the car feels
 * weighted instead of binary: steer/throttle/brakeIn ramp (steering returns
 * to centre faster than it applies lock, and applies slower at speed),
 * pitch dives under braking and squats under power, roll leans out of a
 * corner, bodyY dips on its suspension — all lightly sprung so they settle
 * with a hint of overshoot. Extra fields default to 0, so an old
 * {x,z,heading,speed} state still works. Pure: returns a new state.
 */
export function carStep(st, input, dt) {
  dt = clamp(dt, 0, 0.05);
  let { x, z, heading, speed } = st;
  const prevSpeed = speed;
  const gasIn = clamp(input.gas || 0, 0, 1), brakeIn0 = clamp(input.brake || 0, 0, 1);
  const steerIn = clamp(input.steer || 0, -1, 1);
  const speedK = clamp(Math.abs(speed) / CAR.maxSpeed, 0, 1);

  // Smoothed controls: pedals ramp in ~0.15 s (no launch jerk), steering
  // winds on slower the faster you go and self-centres briskly on release.
  let throttle = st.throttle || 0, brakeIn = st.brakeIn || 0, steer = st.steer || 0;
  throttle += (gasIn - throttle) * dampFactor(gasIn > throttle ? 7 : 11, dt);
  brakeIn += (brakeIn0 - brakeIn) * dampFactor(brakeIn0 > brakeIn ? 13 : 11, dt);
  if (Math.abs(throttle) < 0.01 && !gasIn) throttle = 0;
  if (Math.abs(brakeIn) < 0.01 && !brakeIn0) brakeIn = 0;
  const steerRate = steerIn === 0 ? 8.5 : lerp(10, 4.2, speedK);
  steer += (steerIn - steer) * dampFactor(steerRate, dt);
  if (Math.abs(steer) < 0.005 && !steerIn) steer = 0;
  const gas = throttle, brake = brakeIn;

  if (gas > 0) speed += CAR.accel * gas * (1 - Math.max(0, speed) / (CAR.maxSpeed * 1.15)) * dt;
  // Gravity on a slope (input.slope = rise/run along the nose, + uphill):
  // a hill genuinely slows the climb and helps the descent, capped so the
  // steep jungle rim cannot fling the car backwards at parking speed.
  const slope = clamp(input.slope || 0, -0.6, 0.6);
  if (slope) speed -= 9.8 * slope * 0.62 * dt;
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

  let headingRate = 0;
  if (Math.abs(speed) > 0.05 && steer !== 0) {
    // Full lock is useful in a car park, dangerous at 130 km/h.
    const authority = lerp(1.15, 0.42, clamp(Math.abs(speed) / CAR.maxSpeed, 0, 1));
    const grip = input.handbrake ? 1.35 : 1;
    // Three.js is right-handed: facing +Z, screen-right is -X, so turning
    // right DECREASES a rotation.y-style heading.
    headingRate = -steer * authority * grip * Math.sign(speed) * clamp(Math.abs(speed) / 6, 0, 1);
    heading += headingRate * dt;
  }
  const [fx, fz] = forward(heading);
  x += fx * speed * dt; z += fz * speed * dt;

  // Body motion (visual only; the caller applies pitch/roll/bodyY).
  // accel is smoothed so a collision speed-scrub reads as a dive, not a snap.
  let accel = st.accel || 0;
  const rawAccel = dt > 0 ? (speed - prevSpeed) / dt : 0;
  accel += (clamp(rawAccel, -26, 16) - accel) * dampFactor(6, dt);
  const spring = (pos, vel, target, stiff, dampK) => {
    vel += ((target - pos) * stiff - vel * dampK) * dt;
    return [pos + vel * dt, vel];
  };
  // +pitch = nose down (braking dive); -pitch = squat under power.
  const pitchT = clamp(-accel * 0.0022, -0.026, 0.034);
  // Roll out of the corner: lateral accel = headingRate * speed.
  const rollT = clamp(headingRate * speed * 0.0026, -0.038, 0.038);
  const bodyYT = -0.012 * clamp(Math.abs(accel) / 18, 0, 1)
    - 0.008 * clamp(Math.abs(rollT) / 0.038, 0, 1);
  const [pitch, pitchV] = spring(st.pitch || 0, st.pitchV || 0, pitchT, 55, 9);
  const [roll, rollV] = spring(st.roll || 0, st.rollV || 0, rollT, 45, 8);
  const [bodyY, bodyYV] = spring(st.bodyY || 0, st.bodyYV || 0, bodyYT, 60, 10);
  return { x, z, heading, speed, steer, throttle, brakeIn, accel,
    pitch, pitchV, roll, rollV, bodyY, bodyYV };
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

/**
 * Spatial hash for static world colliders (building boxes + tree/prop
 * circles). The island has thousands of trees; scanning them all every
 * frame would cost more than the rest of the simulation on a phone.
 * Boxes are inserted into every cell their footprint can touch, circles
 * into their own cell (query radius covers the rest). Rebuilt only when a
 * map chunk streams in or out, never per frame.
 */
export function buildColliderIndex(boxes = [], circles = [], cell = 16) {
  const cells = new Map();
  const key = (cx, cz) => cx * 4096 + cz;
  const put = (cx, cz, kind, item) => {
    const k = key(cx, cz);
    let c = cells.get(k);
    if (!c) { c = { boxes: [], circles: [] }; cells.set(k, c); }
    c[kind].push(item);
  };
  for (const b of boxes) {
    const reach = Math.hypot(b.w, b.d) / 2;
    for (let cx = Math.floor((b.x - reach) / cell); cx <= Math.floor((b.x + reach) / cell); cx++)
      for (let cz = Math.floor((b.z - reach) / cell); cz <= Math.floor((b.z + reach) / cell); cz++)
        put(cx, cz, 'boxes', b);
  }
  for (const c of circles) put(Math.floor(c.x / cell), Math.floor(c.z / cell), 'circles', c);
  return { cells, cell, boxCount: boxes.length, circleCount: circles.length };
}

/** Colliders that could touch a circle at (x, z) r. Fresh small arrays;
 *  callers run this a handful of times per frame, not per collider. */
export function queryColliders(index, x, z, r = 1) {
  if (!index) return { boxes: [], circles: [] };
  const { cells, cell } = index;
  const boxes = [], circles = [], seen = new Set();
  const pad = r + 1.2; // widest tree/prop circle radius we register
  for (let cx = Math.floor((x - pad) / cell); cx <= Math.floor((x + pad) / cell); cx++)
    for (let cz = Math.floor((z - pad) / cell); cz <= Math.floor((z + pad) / cell); cz++) {
      const c = cells.get(cx * 4096 + cz);
      if (!c) continue;
      for (const b of c.boxes) if (!seen.has(b)) { seen.add(b); boxes.push(b); }
      for (const o of c.circles) circles.push(o);
    }
  return { boxes, circles };
}

/** Circle vs static circles (tree trunks, poles, people): push out along
 *  the centre line so the player slides around a trunk instead of sticking. */
export function resolveCircles(px, pz, r, circles) {
  let x = px, z = pz, hit = false, maxDepth = 0;
  for (let pass = 0; pass < 2; pass++) {
    for (const c of circles) {
      const dx = x - c.x, dz = z - c.z, rr = r + c.r;
      const d2 = dx * dx + dz * dz;
      if (d2 >= rr * rr) continue;
      const d = Math.sqrt(d2);
      if (d < 1e-5) { x = c.x + rr; hit = true; maxDepth = Math.max(maxDepth, rr); continue; }
      maxDepth = Math.max(maxDepth, rr - d);
      x = c.x + (dx / d) * rr; z = c.z + (dz / d) * rr; hit = true;
    }
  }
  return { x, z, hit, maxDepth };
}

/**
 * One circle against everything solid: oriented boxes (buildings, cars)
 * and circles (trunks, poles, people). Alternates so a trunk beside a wall
 * settles instead of ping-ponging. This is THE collision entry point the
 * game uses for Ryan, cars, enemies and the camera.
 */
export function resolveSolid(px, pz, r, boxes = [], circles = []) {
  let x = px, z = pz, hit = false, maxDepth = 0;
  for (let i = 0; i < 2; i++) {
    const a = resolveCollisions(x, z, r, boxes);
    const b = resolveCircles(a.x, a.z, r, circles);
    x = b.x; z = b.z;
    hit = hit || a.hit || b.hit;
    maxDepth = Math.max(maxDepth, a.maxDepth, b.maxDepth);
    if (!a.hit && !b.hit) break;
  }
  return { x, z, hit, maxDepth };
}

/** How long a dialogue line stays up with no voice to follow (muted, or a
 *  missing file): comfortable reading speed, never a flash, never a slog. */
export function lineSeconds(text) {
  return clamp(0.9 + String(text || '').length / 15, 1.5, 7.5);
}

/** Point in any of the island's land triangles ([x,z] triples, read from
 *  the base map mesh at load). The sea is not walkable or drivable. */
export function isLand(x, z, tris) {
  if (!tris?.length) return true;
  for (const [a, b, c] of tris) {
    const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (!d) continue;
    const u = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (z - c[1])) / d;
    const v = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (z - c[1])) / d;
    if (u >= -0.001 && v >= -0.001 && u + v <= 1.001) return true;
  }
  return false;
}
