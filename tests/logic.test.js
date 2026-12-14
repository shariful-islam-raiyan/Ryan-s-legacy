import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  joystickVector, footSpeed, footStep, gaitCadence, punchCurve, hurtCurve,
  dampFactor, circleVsBox, resolveCollisions, clampToBounds,
  boundsDistance, selectChunks, carStep, CAR, forwardAxisOffset, angleDelta,
  groundHeight, groundGradient, slopeAlong,
} from '../src/logic.js';

const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

test('joystick: dead zone, direction, clamp, walk->run', () => {
  assert.equal(joystickVector(2, 2, 62).mag, 0);
  const up = joystickVector(0, -62, 62);
  assert.ok(near(up.mag, 1) && near(up.y, -1) && near(up.x, 0));
  assert.equal(joystickVector(500, 0, 62).mag, 1); // thumb past rim clamps
  const diag = joystickVector(62, -62, 62);
  assert.ok(near(Math.hypot(diag.x, diag.y), 1, 1e-9));
  assert.ok(footSpeed(0.4) < 2.2 && footSpeed(0.65) === 2.2 && footSpeed(1) === 6.5);
  assert.equal(footSpeed(0), 0);
});

test('collision: clear, face push-out, corner, centre-inside', () => {
  const b = { x: 0, z: 0, w: 10, d: 6, ry: 0 };
  assert.equal(circleVsBox(20, 0, 0.4, b), null);
  const face = circleVsBox(5.2, 0, 0.4, b);
  assert.ok(near(face.x, 5.4) && near(face.z, 0) && near(face.depth, 0.2));
  const inside = circleVsBox(4.5, 0, 0.4, b); // nearest face is +x
  assert.ok(near(inside.x, 5.4));
  const corner = circleVsBox(5.2, 3.2, 0.5, b);
  assert.ok(corner && near(Math.hypot(corner.x - 5, corner.z - 3), 0.5, 1e-9));
});

test('collision: rotated box pushes out along its own face', () => {
  const b = { x: 100, z: 50, w: 12, d: 4, ry: Math.PI / 2 }; // long side now along z
  // Local +x maps to world (0,-1): a point 6.2 m in -z is just off the end face.
  const r = circleVsBox(100, 50 - 6.2, 0.4, b);
  assert.ok(r && near(r.z, 50 - 6.4, 1e-9) && near(r.x, 100, 1e-9));
  assert.equal(circleVsBox(100 + 5, 50, 0.4, b), null); // 5 m east is clear of the 4 m depth
});

test('resolveCollisions only touches nearby boxes; bounds clamp', () => {
  const boxes = [{ x: 0, z: 0, w: 10, d: 10, ry: 0 }, { x: 400, z: 400, w: 10, d: 10, ry: 0 }];
  assert.deepEqual(resolveCollisions(50, 50, 0.4, boxes), { x: 50, z: 50, hit: false, maxDepth: 0 });
  assert.ok(resolveCollisions(5.1, 0, 0.4, boxes).hit);
  assert.deepEqual(clampToBounds(9999, -9999, [-470, -280, 470, 300], 15), { x: 485, z: -295 });
});

test('chunk selection: nearest first, hysteresis, no reload of loaded', () => {
  const chunks = [
    { id: 'here', bounds: [-50, -50, 50, 50] },
    { id: 'near', bounds: [100, -50, 200, 50] },
    { id: 'far', bounds: [400, -50, 500, 50] },
  ];
  assert.equal(boundsDistance(0, 0, chunks[0].bounds), 0);
  assert.equal(boundsDistance(0, 0, chunks[1].bounds), 100);
  let s = selectChunks(0, 0, chunks, new Set(), 170, 275);
  assert.deepEqual(s.toLoad, ['here', 'near']);
  assert.deepEqual(s.toUnload, []);
  // 'near' at 100 m: inside unload radius, so a loaded chunk stays (no thrash),
  // and a loaded far chunk (400 m) is dropped.
  s = selectChunks(0, 0, chunks, new Set(['here', 'near', 'far']), 170, 275);
  assert.deepEqual(s.toLoad, []);
  assert.deepEqual(s.toUnload, ['far']);
  // Between loadR and unloadR nothing changes either way.
  const mid = [{ id: 'm', bounds: [220, -10, 300, 10] }];
  assert.deepEqual(selectChunks(0, 0, mid, new Set(), 170, 275), { toLoad: [], toUnload: [] });
  assert.deepEqual(selectChunks(0, 0, mid, new Set(['m']), 170, 275), { toLoad: [], toUnload: [] });
});

const drive = (st, input, secs) => { for (let t = 0; t < secs; t += 1 / 60) st = carStep(st, input, 1 / 60); return st; };

test('car: accelerates forward, caps speed, drag stops it', () => {
  let s = drive({ x: 0, z: 0, heading: 0, speed: 0 }, { gas: 1 }, 3);
  assert.ok(s.z > 25 && near(s.x, 0, 1e-9) && s.speed > 15, JSON.stringify(s));
  s = drive(s, { gas: 1 }, 30);
  assert.ok(s.speed <= CAR.maxSpeed && s.speed > 30);
  const stopped = drive(s, {}, 30);
  assert.equal(stopped.speed, 0); // resistance never flips the sign
});

test('car: BRAKE brakes first, then reverses (one button)', () => {
  let s = drive({ x: 0, z: 0, heading: 0, speed: 20 }, { brake: 1 }, 0.5);
  assert.ok(s.speed > 0 && s.speed < 12);
  s = drive({ x: 0, z: 0, heading: 0, speed: 0 }, { brake: 1 }, 4);
  assert.ok(s.speed < -4 && s.speed >= -CAR.maxReverse && s.z < 0);
});

test('car: steering right goes to screen-right (-X when facing +Z), flips in reverse', () => {
  const r = drive({ x: 0, z: 0, heading: 0, speed: 12 }, { gas: 1, steer: 1 }, 1.2);
  assert.ok(r.heading < -0.3 && r.x < -2, JSON.stringify(r));
  const l = drive({ x: 0, z: 0, heading: 0, speed: 12 }, { gas: 1, steer: -1 }, 1.2);
  assert.ok(l.heading > 0.3 && l.x > 2);
  const rev = drive({ x: 0, z: 0, heading: 0, speed: -6 }, { brake: 1, steer: 1 }, 1);
  assert.ok(rev.heading > 0.1); // reversing with right lock swings the nose left
  const parked = carStep({ x: 0, z: 0, heading: 0, speed: 0 }, { steer: 1 }, 1 / 60);
  assert.equal(parked.heading, 0); // no turning on the spot
});

test('car: handbrake stops fast; dt is clamped; input not mutated', () => {
  const st = { x: 0, z: 0, heading: 0, speed: 25 };
  assert.ok(drive(st, { handbrake: true }, 2).speed === 0);
  assert.deepEqual(st, { x: 0, z: 0, heading: 0, speed: 25 });
  const hitch = carStep(st, { gas: 1 }, 5); // 5 s hitch counts as 50 ms
  assert.ok(hitch.z < 2);
});

test('angles and GLB forward axes', () => {
  assert.ok(near(angleDelta(3.0, -3.0), Math.PI * 2 - 6.0, 1e-9));
  assert.equal(forwardAxisOffset('+z'), 0);
  assert.equal(forwardAxisOffset(undefined), 0);
  assert.equal(forwardAxisOffset('-Z'), Math.PI);
  assert.equal(forwardAxisOffset('+x'), -Math.PI / 2);
  assert.equal(forwardAxisOffset('-x'), Math.PI / 2);
});

const walk = (st, dir, mag, secs) => { for (let t = 0; t < secs; t += 1 / 60) st = footStep(st, dir, mag, 1 / 60); return st; };

test('foot: acceleration ramps, stopping plants, no instant speed', () => {
  let s = footStep({ vx: 0, vz: 0, heading: 0 }, [0, 1], 1, 1 / 60);
  assert.ok(s.speed > 0.3 && s.speed < 1.2, JSON.stringify(s)); // first frame is a step-off, not 6.5
  s = walk(s, [0, 1], 1, 1.5);
  assert.ok(s.speed > 6.2 && s.speed <= 6.5, JSON.stringify(s));
  const stop = walk(s, [0, 0], 0, 0.6);
  assert.ok(stop.speed < 0.05, JSON.stringify(stop));
  assert.equal(walk(stop, [0, 0], 0, 0.5).speed, 0); // settles to exact rest
  const w = walk({ vx: 0, vz: 0, heading: 0 }, [0, 1], 0.65, 1.5);
  assert.ok(w.speed > 2.0 && w.speed <= 2.2); // walk magnitude still walks
});

test('foot: turn rate is capped and slower at run speed; 180 bleeds speed', () => {
  const slow = footStep({ vx: 0, vz: 2, heading: 0 }, [1, 0], 0.65, 1 / 60);
  const fast = footStep({ vx: 0, vz: 6.5, heading: 0 }, [1, 0], 1, 1 / 60);
  assert.ok(Math.abs(slow.turn) > Math.abs(fast.turn), `${slow.turn} vs ${fast.turn}`);
  assert.ok(Math.abs(fast.turn) <= 5.2 + 1e-9 && Math.abs(slow.turn) <= 10.5 + 1e-9);
  // Running north, wish south: velocity arcs through a plant, never snaps.
  let s = { vx: 0, vz: 6.5, heading: 0 };
  let minSpeed = 99;
  for (let t = 0; t < 1.2; t += 1 / 60) { s = footStep(s, [0, -1], 1, 1 / 60); minSpeed = Math.min(minSpeed, s.speed); }
  assert.ok(minSpeed < 2.5, `min ${minSpeed}`);          // slowed to turn
  assert.ok(s.vz < -4, JSON.stringify(s));               // then runs south
  assert.ok(Math.abs(Math.abs(angleDelta(0, s.heading)) - Math.PI) < 0.2);
});

test('gait cadence: stride lengthens walk -> run', () => {
  assert.equal(gaitCadence(0), 0);
  const walkStride = 2.2 / gaitCadence(2.2), runStride = 6.5 / gaitCadence(6.5);
  assert.ok(walkStride > 0.9 && walkStride < 1.3, `${walkStride}`);
  assert.ok(runStride > 1.6 && runStride < 2.2, `${runStride}`);
  assert.ok(gaitCadence(6.5) > gaitCadence(2.2));
});

test('punch/hurt curves: coil, snap, hold, recover; flinch snaps first', () => {
  assert.deepEqual(punchCurve(0), { wind: 0, k: 0 });
  assert.ok(punchCurve(0.2).wind > 0.9 && punchCurve(0.2).k === 0);
  assert.ok(punchCurve(0.4).k > 0.9);                    // nearly full extension fast
  assert.equal(punchCurve(0.5).k, 1);                    // hold
  assert.ok(punchCurve(0.8).k > 0.3 && punchCurve(0.8).k < 0.8);
  assert.equal(punchCurve(1).k, 0);
  assert.equal(hurtCurve(0), 0);
  assert.ok(hurtCurve(0.16) > 0.99);                     // snap
  assert.ok(hurtCurve(0.6) > 0.3 && hurtCurve(0.6) < 0.75);
  assert.equal(hurtCurve(1), 0);
});

test('dampFactor is frame-rate independent', () => {
  const apply = (dt, secs) => { let v = 0; for (let t = 0; t < secs; t += dt) v += (1 - v) * dampFactor(4, dt); return v; };
  assert.ok(near(apply(1 / 30, 1), apply(1 / 120, 1), 0.01));
  assert.ok(apply(1 / 60, 1) > 0.97);
});

test('car: steering and throttle ramp; steering self-centres faster', () => {
  let s = carStep({ x: 0, z: 0, heading: 0, speed: 20 }, { gas: 1, steer: 1 }, 1 / 60);
  assert.ok(s.steer > 0 && s.steer < 0.2, JSON.stringify(s));   // no instant full lock
  assert.ok(s.throttle > 0 && s.throttle < 0.2);
  s = drive(s, { gas: 1, steer: 1 }, 1);
  assert.ok(s.steer > 0.9 && s.throttle > 0.99);
  const released = drive(s, { gas: 1 }, 0.35);
  assert.ok(Math.abs(released.steer) < 0.08, JSON.stringify(released));
  // Applying lock at speed is slower than at parking speed.
  const slow = carStep({ x: 0, z: 0, heading: 0, speed: 3 }, { steer: 1 }, 1 / 60);
  const fast = carStep({ x: 0, z: 0, heading: 0, speed: 36 }, { steer: 1 }, 1 / 60);
  assert.ok(slow.steer > fast.steer * 1.8, `${slow.steer} vs ${fast.steer}`);
});

test('car: body pitches under braking, squats under power, rolls out of corners', () => {
  const braking = drive({ x: 0, z: 0, heading: 0, speed: 24 }, { brake: 1 }, 0.45);
  assert.ok(braking.pitch > 0.012, JSON.stringify(braking));    // nose down
  assert.ok(braking.bodyY < -0.003);
  const launch = drive({ x: 0, z: 0, heading: 0, speed: 0 }, { gas: 1 }, 0.45);
  assert.ok(launch.pitch < -0.008, JSON.stringify(launch));     // squat
  const right = drive({ x: 0, z: 0, heading: 0, speed: 18 }, { gas: 1, steer: 1 }, 0.8);
  assert.ok(right.roll < -0.01, JSON.stringify(right));         // leans left/out
  const left = drive({ x: 0, z: 0, heading: 0, speed: 18 }, { gas: 1, steer: -1 }, 0.8);
  assert.ok(left.roll > 0.01);
  const settled = drive(braking, {}, 3);
  assert.ok(Math.abs(settled.pitch) < 0.01 && Math.abs(settled.roll) < 0.01);
});

test('terrain: flat island, hill top/rim, uphill slope sign', () => {
  assert.equal(groundHeight(322, -30), 0);            // cafe: flat
  assert.equal(groundHeight(-415, 253), 0);           // spawn: flat
  assert.ok(near(groundHeight(-330, -165), 12.9, 0.01)); // hill top
  assert.equal(groundHeight(-330 + 90, -165), 0);     // past the rim
  const mid = groundHeight(-330 + 40, -165);
  assert.ok(mid > 8 && mid < 12.9, `mid-slope ${mid}`);
  // Walking east up the west flank is uphill; east down the east flank is not.
  assert.ok(slopeAlong(-330 - 55, -165, 1, 0) > 0.05);
  assert.ok(slopeAlong(-330 + 55, -165, 1, 0) < -0.05);
  const [gx, gz] = groundGradient(-330 - 82, -165);   // rim gradient capped
  assert.ok(Math.hypot(gx, gz) <= 0.85 + 1e-9);
});

test('car: uphill slope bleeds speed, downhill adds it', () => {
  const flat = drive({ x: 0, z: 0, heading: 0, speed: 15 }, { gas: 1 }, 1);
  const up = drive({ x: 0, z: 0, heading: 0, speed: 15 }, { gas: 1, slope: 0.25 }, 1);
  const down = drive({ x: 0, z: 0, heading: 0, speed: 15 }, { gas: 1, slope: -0.25 }, 1);
  assert.ok(up.speed < flat.speed - 0.8, `${up.speed} vs ${flat.speed}`);
  assert.ok(down.speed > flat.speed + 0.8, `${down.speed} vs ${flat.speed}`);
});
