import test from 'node:test';
import assert from 'node:assert/strict';
import { buildColliderIndex, queryColliders, resolveSolid, resolveCircles,
  lineSeconds, carStep, forward } from '../src/logic.js';
import { createFight, stepFight } from '../src/story.js';

test('spatial hash: only nearby colliders, big buildings found from any side', () => {
  const boxes = [{ x: 0, z: 0, w: 40, d: 30, ry: 0 }, { x: 500, z: 500, w: 10, d: 10, ry: 0 }];
  const circles = Array.from({ length: 4000 }, (_, i) => ({ x: (i % 80) * 12 - 480, z: ((i / 80) | 0) * 12 - 300, r: 0.38 }));
  const idx = buildColliderIndex(boxes, circles);
  const q = queryColliders(idx, 21, 0, 3);
  assert.equal(q.boxes.length, 1);
  assert.ok(q.circles.length < 40, `query stayed local (${q.circles.length})`);
  assert.equal(queryColliders(idx, 500, 500, 3).boxes.length, 1);
});

test('tree trunk blocks walking: Ryan slides around, never through', () => {
  const tree = { x: 0, z: 0, r: 0.38 };
  let x = -4, z = 0.12;
  for (let i = 0; i < 600; i++) { // run straight at the trunk for 10 s
    const q = resolveSolid(x + 6.5 / 60, z, 0.38, [], [tree]);
    x = q.x; z = q.z;
    assert.ok(Math.hypot(x, z) >= 0.75, `inside trunk at ${x},${z}`);
  }
  const c = resolveCircles(0, 0, 0.38, [tree]); // dead centre still escapes
  assert.ok(Math.hypot(c.x, c.z) >= 0.75);
});

test('parked car box blocks walking and driving, any heading', () => {
  for (const ry of [0, 0.7, 1.3, -2.1]) {
    const car = { x: 10, z: 5, w: 1.9, d: 4.6, ry };
    const q = resolveSolid(10, 5, 0.38, [car], []);
    assert.ok(q.hit && Math.hypot(q.x - 10, q.z - 5) > 1.2, `heading ${ry}`);
  }
  // Drive at a tree at speed with the game's substep rule: no tunnelling.
  let car = { x: -30, z: 0, heading: Math.PI / 2, speed: 34 };
  const tree = { x: 0, z: 0, r: 0.38 };
  for (let f = 0; f < 240; f++) {
    const dt = 1 / 30; // slow phone frame
    const steps = Math.max(1, Math.ceil(Math.abs(car.speed) * dt / 0.55));
    for (let i = 0; i < steps; i++) {
      car = { ...car, ...carStep(car, { gas: 1 }, dt / steps) };
      const [fx, fz] = forward(car.heading);
      let hit = false;
      for (const off of [1.35, -1.35, 0]) {
        const cx = car.x + fx * off, cz = car.z + fz * off;
        const r = resolveSolid(cx, cz, off === 0 ? 1.0 : 0.92, [], [tree]);
        if (r.hit) { car.x += r.x - cx; car.z += r.z - cz; hit = true; }
      }
      if (hit) { car.speed *= 0.18; break; }
    }
    assert.ok(car.x < 0.4, `car tunnelled through tree: x=${car.x}`);
  }
});

test('dialogue line timing: readable floor, capped, grows with text', () => {
  assert.ok(lineSeconds('Yes.') >= 1.5);
  assert.ok(lineSeconds('x'.repeat(90)) > lineSeconds('x'.repeat(30)));
  assert.ok(lineSeconds('x'.repeat(600)) <= 7.5);
});

test('fight bodies are solid: enemies never stack or stand inside Ryan', () => {
  const f = createFight('cafe', 0, 0);
  const p = { x: 0, z: 3, dodging: false };
  for (let i = 0; i < 900; i++) stepFight(f, 1 / 60, p);
  const alive = f.enemies.filter((e) => e.hp > 0);
  for (let i = 0; i < alive.length; i++) {
    assert.ok(Math.hypot(alive[i].x - p.x, alive[i].z - p.z) >= 0.7);
    for (let j = i + 1; j < alive.length; j++)
      assert.ok(Math.hypot(alive[i].x - alive[j].x, alive[i].z - alive[j].z) >= 0.6,
        'enemies stacked');
  }
});

import { isLand } from '../src/logic.js';
test('shoreline: island triangles are land, sea is not', () => {
  const tris = [[[0,0],[100,0],[0,100]], [[100,0],[100,100],[0,100]]];
  assert.ok(isLand(50, 50, tris));
  assert.ok(!isLand(-20, 50, tris));
  assert.ok(!isLand(50, 140, tris));
  assert.ok(isLand(0, 0, [])); // no data never soft-locks movement
});
