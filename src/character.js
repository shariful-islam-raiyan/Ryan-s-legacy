import * as THREE from 'three';

// TEMPORARY procedural stand-in for Ryan (~1.8 m), built from primitives so
// the first mobile test has zero character-asset dependency. A real rigged
// character replaces this file later; keep the same interface:
//   buildCharacter() -> { group, animate({speed, dt, hitT, dodgeT, time}) }
// hitT / dodgeT run 1 -> 0 over the action. Model faces +Z.

const mat = (c, r = 0.85) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: 0 });

function limb(w, len, d, material) {
  // Pivot at the top so rotation.x swings it like a joint. Capsules, not
  // boxes: same cost at this size, far less of a blocky mannequin silhouette.
  const g = new THREE.Group();
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(w / 2, Math.max(0.02, len - w), 4, 10), material);
  m.scale.z = d / w;
  m.position.y = -len / 2; m.castShadow = true;
  g.add(m);
  return g;
}

export function buildCharacter() {
  const skin = mat(0x9a6a4a, 0.7), shirt = mat(0x17506e), pants = mat(0x2a3442),
    hairM = mat(0x17120e, 0.95), shoe = mat(0xe8e4dc, 0.6), accent = mat(0xe8b64c, 0.6);
  const group = new THREE.Group();
  const body = new THREE.Group(); group.add(body);

  // Legs: thigh pivot at hip (0.92 m), shin pivot at knee.
  const legs = [];
  for (const side of [-1, 1]) {
    const thigh = limb(0.16, 0.46, 0.18, pants);
    thigh.position.set(0.11 * side, 0.92, 0);
    const shin = limb(0.13, 0.44, 0.15, pants);
    shin.position.y = -0.46;
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.08, 0.28), shoe);
    foot.position.set(0, -0.42, 0.06); foot.castShadow = true; // sole at y=0, not sunk 4 cm
    shin.add(foot); thigh.add(shin); body.add(thigh);
    legs.push({ thigh, shin });
  }

  // Torso: hips, tapered shirt (two boxes), gold stripe so he reads at distance.
  const hips = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.18, 0.22), pants);
  hips.position.y = 0.98; hips.castShadow = true; body.add(hips);
  const torso = new THREE.Group(); torso.position.y = 1.05; body.add(torso);
  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.5, 0.24), shirt);
  chest.position.y = 0.25; chest.castShadow = true; torso.add(chest);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.07, 0.25), accent);
  stripe.position.y = 0.38; torso.add(stripe);

  // Arms: shoulder pivot, sleeve + forearm + hand.
  const arms = [];
  for (const side of [-1, 1]) {
    const shoulder = new THREE.Group();
    shoulder.position.set(0.28 * side, 0.46, 0);
    const upper = limb(0.13, 0.32, 0.15, shirt); shoulder.add(upper);
    const fore = limb(0.11, 0.3, 0.12, skin); fore.position.y = -0.32;
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.12, 0.05), skin);
    hand.position.y = -0.35; hand.castShadow = true; fore.add(hand);
    upper.add(fore); torso.add(shoulder);
    arms.push({ shoulder, upper, fore, side });
  }

  // Head with hair cap and simple face shading (no texture, no likeness).
  const head = new THREE.Group(); head.position.y = 0.56; torso.add(head);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.1, 10), skin);
  neck.position.y = 0.0; head.add(neck);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.135, 18, 14), skin);
  skull.position.y = 0.16; skull.scale.set(0.92, 1.08, 0.98); skull.castShadow = true; head.add(skull);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.142, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.58), hairM);
  hair.position.set(0, 0.175, -0.012); hair.scale.set(0.95, 1.05, 1.0); head.add(hair);
  const beard = new THREE.Mesh(new THREE.SphereGeometry(0.128, 14, 10, 0, Math.PI * 2, Math.PI * 0.62, Math.PI * 0.34), hairM);
  beard.position.set(0, 0.15, 0.012); head.add(beard);

  let phase = 0, blend = 0;
  function animate({ speed = 0, dt = 0.016, hitT = 0, dodgeT = 0, time = 0 }) {
    const target = Math.min(1, Math.abs(speed) / 2.2);
    blend += (target - blend) * Math.min(1, dt * 10);
    const run = Math.max(0, Math.min(1, (Math.abs(speed) - 2.2) / 4.3));
    phase += dt * (4.6 + Math.abs(speed) * 1.55) * (blend > 0.02 ? 1 : 0);
    const swing = (0.55 + run * 0.45) * blend;
    const s = Math.sin(phase), c = Math.cos(phase);

    legs[0].thigh.rotation.x = s * swing;
    legs[1].thigh.rotation.x = -s * swing;
    // Knees only bend backwards, more when running.
    legs[0].shin.rotation.x = Math.max(0, -c) * (0.5 + run * 0.9) * blend + 0.05;
    legs[1].shin.rotation.x = Math.max(0, c) * (0.5 + run * 0.9) * blend + 0.05;

    for (let i = 0; i < 2; i++) {
      const a = arms[i], dir = i === 0 ? -1 : 1;
      a.shoulder.rotation.x = dir * s * swing * 0.8;
      a.shoulder.rotation.z = a.side * (0.09 + run * 0.05);
      a.fore.rotation.x = -(0.25 + run * 0.75 + Math.max(0, dir * c) * 0.3) * Math.max(blend, 0.25);
    }
    // Idle breathing + run lean + bounce.
    torso.rotation.x = run * 0.16 * blend + Math.sin(time * 1.6) * 0.012 * (1 - blend);
    torso.rotation.y = s * 0.08 * blend;
    head.rotation.x = -run * 0.08 * blend;
    body.position.y = Math.abs(c) * (0.025 + run * 0.05) * blend;

    if (hitT > 0) {
      // Simple right-hand swing only — there are no enemies in this test.
      const k = Math.sin((1 - hitT) * Math.PI);
      arms[1].shoulder.rotation.x = -1.5 * k;
      arms[1].fore.rotation.x = -0.2 * k;
      torso.rotation.y = -0.55 * k;
    }
    if (dodgeT > 0) {
      // Quick crouch-hop; the sideways move itself is applied by the game.
      const k = Math.sin((1 - dodgeT) * Math.PI);
      body.position.y += k * 0.22;
      torso.rotation.x += k * 0.35;
      legs[0].shin.rotation.x += k * 0.8; legs[1].shin.rotation.x += k * 0.5;
    }
  }
  // Primitives as authored stand 1.93 m to the hair -- too tall next to a
  // 1.34 m car and real doorways. 0.94 puts Ryan at ~1.82 m, feet still at 0.
  body.scale.setScalar(0.94);
  animate({});
  return { group, animate };
}

/** Plain code-built car, used ONLY if the manifest car GLB fails to load. */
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
  for (const [x, z] of [[-0.85, 1.45], [0.85, 1.45], [-0.85, -1.45], [0.85, -1.45]]) {
    const w = new THREE.Mesh(wheelG, wheelM);
    w.rotation.z = Math.PI / 2; w.position.set(x, 0.34, z); g.add(w);
  }
  const lightM = new THREE.MeshStandardMaterial({ color: 0xfff2c4, emissive: 0x665522 });
  for (const x of [-0.62, 0.62]) {
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.05), lightM);
    l.position.set(x, 0.66, 2.21); g.add(l);
  }
  return g; // nose = +Z
}
