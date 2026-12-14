// Ambient open-world life: a few pedestrians and passing cars on routes
// checked clear of the building colliders (cafe road z=-19 is collider-
// clear x=190..380 and x=0..140; x=252 is clear z=-60..35). Deliberately
// small and culled — the phone budget goes to the city, not a crowd sim.
// Traffic brakes for Ryan, pedestrians step aside, and everyone near a
// staged story scene gets out of the shot.
import { groundHeight, forward, clamp } from './logic.js';

const PED_ROUTES = [
  { a: [232, -25.8], b: [348, -25.8] },
  { a: [348, -24.6], b: [238, -24.6] },
  { a: [252, -58], b: [252, 32] },
  { a: [255, 30], b: [255, -55] },
  { a: [20, -25.5], b: [132, -25.5] },
  { a: [300, -25.8], b: [212, -25.8] },
];
const CAR_ROUTES = [
  { z: -17.0, from: 192, to: 378, speed: 8.5 },
  { z: -20.6, from: 378, to: 192, speed: 7.6 },
  { z: -17.0, from: 8, to: 138, speed: 7.2 },
  { z: -20.6, from: 138, to: 8, speed: 8.8 },
];
const TINTS = [0xb8c4cc, 0x8c2f26, 0x2c4a6e, 0xc7cdd2];

export function createAmbient(ctx) {
  const { THREE, scene, S, character, cloneCar } = ctx;
  const kinds = ['gang1', 'mira', 'gang2', 'gang3', 'gang2', 'mira'];
  const peds = PED_ROUTES.map((r, i) => {
    const obj = character.buildNPC(kinds[i]);
    scene.add(obj.group);
    return { ...r, obj, t: (i * 0.37 + 0.12) % 1, dir: 1, speed: 1.25 + (i % 3) * 0.22,
      x: r.a[0], z: r.a[1], heading: 0, aside: 0, visible: true };
  });
  const cars = CAR_ROUTES.map((r, i) => {
    const group = cloneCar(TINTS[i]);
    scene.add(group);
    const heading = r.to > r.from ? Math.PI / 2 : -Math.PI / 2;
    return { ...r, group, x: r.from + (r.to - r.from) * ((i * 0.31 + 0.2) % 1),
      z: r.z, heading, v: r.speed, visible: true };
  });

  const api = { peds, cars };
  api.solidCircles = () => peds.filter((p) => p.visible).map((p) => ({ x: p.x, z: p.z, r: 0.32 }));
  api.solidBoxes = () => cars.filter((c) => c.visible)
    .map((c) => ({ x: c.x, z: c.z, w: 1.9, d: 4.6, ry: c.heading }));

  api.update = (dt, story) => {
    const p = S.mode === 'car' ? S.car : S.player;
    const step = story?.debug?.step;
    const sceneLocked = !!story?.controlsLocked || !!story?.fight || !!story?.chase;
    for (const ped of peds) {
      const len = Math.hypot(ped.b[0] - ped.a[0], ped.b[1] - ped.a[1]);
      ped.t += ped.dir * (ped.speed * dt) / len;
      if (ped.t > 1) { ped.t = 1; ped.dir = -1; }
      if (ped.t < 0) { ped.t = 0; ped.dir = 1; }
      const bx = ped.a[0] + (ped.b[0] - ped.a[0]) * ped.t;
      const bz = ped.a[1] + (ped.b[1] - ped.a[1]) * ped.t;
      ped.heading = Math.atan2((ped.b[0] - ped.a[0]) * ped.dir, (ped.b[1] - ped.a[1]) * ped.dir);
      // Step aside from a moving car instead of being driven through.
      const dCar = S.mode === 'car' ? Math.hypot(S.car.x - bx, S.car.z - bz) : 99;
      ped.aside += (((dCar < 8 && Math.abs(S.car.speed) > 2) ? 2.4 : 0) - ped.aside) * Math.min(1, dt * 3);
      const [fx, fz] = forward(ped.heading);
      ped.x = bx - fz * ped.aside; ped.z = bz + fx * ped.aside;
      const d = Math.hypot(ped.x - p.x, ped.z - p.z);
      ped.visible = d < 100 && !(sceneLocked && d < 30) && S.sceneY == null;
      ped.obj.group.visible = ped.visible;
      if (!ped.visible) continue;
      ped.obj.group.position.set(ped.x, groundHeight(ped.x, ped.z), ped.z);
      ped.obj.group.rotation.set(0, ped.heading, 0);
      try { ped.obj.animate({ speed: ped.speed, dt, time: S.time }); } catch { /* rig still loading */ }
    }
    for (const c of cars) {
      const dir = Math.sign(c.to - c.from);
      // Brake for Ryan (or his car) in the lane ahead; never plough through.
      const ahead = (p.x - c.x) * dir;
      const inLane = Math.abs(p.z - c.z) < 2.6;
      const want = (inLane && ahead > 0 && ahead < 13) ? 0 : c.speed;
      c.v += clamp(want - c.v, -14 * dt, 4.5 * dt);
      c.x += dir * c.v * dt;
      if ((dir > 0 && c.x >= c.to) || (dir < 0 && c.x <= c.to)) {
        // Recycle only when the far end is out of the player's sight.
        if (Math.hypot(c.from - p.x, c.z - p.z) > 55) { c.x = c.from; c.v = c.speed; }
        else c.v = 0;
      }
      const d = Math.hypot(c.x - p.x, c.z - p.z);
      // The scripted chase owns this road; ambient traffic would be driven
      // through by the chase car, so it sits that scene out.
      c.visible = d < 170 && step !== 'chase' && step !== 'cigarette' && S.sceneY == null
        && !(sceneLocked && d < 26);
      c.group.visible = c.visible;
      if (!c.visible) continue;
      c.group.position.set(c.x, groundHeight(c.x, c.z), c.z);
      c.group.rotation.set(0, c.heading, 0);
      for (const ch of c.group.children) ch.userData?.spinWheels?.(c.v, 0, dt);
    }
  };
  return api;
}
