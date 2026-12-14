// Ryan's house interior — a small original room set built in code, staged
// far above the real house (same x/z, so map chunks stay streamed in and
// leaving is instant; enclosed walls + ceiling mean the sky never shows).
// The founder's phone playtest found Ryan "sleeping on the road"; waking
// and sleeping now visibly happen in this bed, in this room.
// Local frame: floor centre (0,0,0), bed along the west wall head at -z,
// window on the north wall (-z), door east (+x), kitchen counter south.
export const ROOM = {
  y: 60, // world floor height of the set
  // Local spots story staging uses. Sleep: character origin is his feet and
  // the sleep pose lays him toward local -Z of his heading, so heading 0
  // with feet at bedFeet puts his head on the pillow at -z.
  bedFeet: [-2.35, 0.62, 0.55],   // x, y (mattress top), z
  bedSit: [-1.55, 0.12, -0.35],   // sitting on the bed edge (sit pose drops hips)
  stand: [-0.7, 0, -0.4],
  window: [0.6, 0, -1.7],
  door: [2.6, 0, 0.6],
};

export function createHouseInterior(THREE, cx, cz) {
  const g = new THREE.Group();
  g.position.set(cx, ROOM.y, cz);
  const M = (c, r = 0.92) => new THREE.MeshStandardMaterial({ color: c, roughness: r });
  const box = (w, h, d, c, x, y, z, r) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), M(c, r));
    m.position.set(x, y, z); m.receiveShadow = true; g.add(m); return m;
  };
  // Canvas textures: wood planks, plaster, bedding — one small canvas each,
  // no files, so the room does not read as flat-colour boxes up close.
  const canvasTex = (w, h, draw, rx = 1, ry = 1) => {
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    draw(cv.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return t;
  };
  const rnd = (i) => { const v = Math.sin(i * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
  const wood = canvasTex(256, 256, (c) => {
    c.fillStyle = '#6d4a2f'; c.fillRect(0, 0, 256, 256);
    for (let p = 0; p < 6; p++) {
      const y = p * 43, l = 0.88 + rnd(p) * 0.28;
      c.fillStyle = `rgb(${118 * l | 0},${80 * l | 0},${50 * l | 0})`; c.fillRect(0, y, 256, 41);
      c.strokeStyle = 'rgba(46,28,14,.85)'; c.beginPath(); c.moveTo(0, y + 42); c.lineTo(256, y + 42); c.stroke();
      c.strokeStyle = 'rgba(60,38,18,.35)';
      for (let i = 0; i < 9; i++) { const gy = y + 4 + rnd(p * 20 + i) * 34;
        c.beginPath(); c.moveTo(0, gy);
        c.bezierCurveTo(80, gy + rnd(i + p) * 4 - 2, 170, gy - 3, 256, gy + 2); c.stroke(); }
      c.fillStyle = 'rgba(46,28,14,.7)'; c.fillRect(rnd(p + 9) * 220, y, 2, 42);
    }
  }, 3, 3);
  const plaster = canvasTex(256, 256, (c) => {
    c.fillStyle = '#cfc3ae'; c.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2600; i++) {
      c.fillStyle = `rgba(${120 + rnd(i) * 90 | 0},${105 + rnd(i + 5) * 75 | 0},${82 + rnd(i + 9) * 55 | 0},.16)`;
      c.fillRect(rnd(i * 3) * 256, rnd(i * 7) * 256, 2.5, 2.5);
    }
    const grad = c.createLinearGradient(0, 190, 0, 256);
    grad.addColorStop(0, 'rgba(90,72,50,0)'); grad.addColorStop(1, 'rgba(90,72,50,.28)');
    c.fillStyle = grad; c.fillRect(0, 190, 256, 66);
  }, 2, 1);
  const blanketTex = canvasTex(256, 256, (c) => {
    c.fillStyle = '#31566b'; c.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 8; i++) {
      c.fillStyle = i % 2 ? '#3a6478' : '#2a4c60'; c.fillRect(0, i * 32, 256, 16);
      c.fillStyle = 'rgba(232,182,76,.55)'; c.fillRect(0, i * 32 + 15, 256, 2);
    }
    for (let i = 0; i < 1600; i++) { c.fillStyle = 'rgba(255,255,255,.05)';
      c.fillRect(rnd(i * 3) * 256, rnd(i * 11) * 256, 2, 1); }
  });
  const rugTex = canvasTex(256, 256, (c) => {
    c.fillStyle = '#6e3b32'; c.fillRect(0, 0, 256, 256);
    c.strokeStyle = '#c9a35c'; c.lineWidth = 5; c.strokeRect(14, 14, 228, 228);
    c.strokeStyle = 'rgba(201,163,92,.6)'; c.lineWidth = 2; c.strokeRect(30, 30, 196, 196);
    c.fillStyle = 'rgba(201,163,92,.75)';
    for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) {
      c.save(); c.translate(48 + x * 54, 48 + y * 54); c.rotate(Math.PI / 4);
      c.fillRect(-9, -9, 18, 18); c.restore();
    }
  });

  const W = 7.4, D = 5.6, H = 2.9;
  const floor = new THREE.Mesh(new THREE.BoxGeometry(W, 0.1, D),
    new THREE.MeshStandardMaterial({ map: wood, roughness: 0.8 }));
  floor.position.y = -0.05; floor.receiveShadow = true; g.add(floor);
  const wallMat = new THREE.MeshStandardMaterial({ map: plaster, roughness: 0.96 });
  const wall = (w, d, x, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, H, d), wallMat);
    m.position.set(x, H / 2, z); m.receiveShadow = true; g.add(m); };
  wall(W, 0.15, 0, -D / 2); wall(W, 0.15, 0, D / 2);
  wall(0.15, D, -W / 2, 0); wall(0.15, D, W / 2, 0);
  box(W, 0.12, D, 0xb9ac94, 0, H + 0.06, 0); // ceiling
  // Exposed beams + skirting: the house is timber outside, timber inside.
  for (const x of [-2.6, -0.9, 0.9, 2.6]) box(0.16, 0.18, D, 0x4c3420, x, H - 0.09, 0);
  box(W, 0.14, 0.05, 0x4c3420, 0, 0.07, -D / 2 + 0.1);
  box(0.05, 0.14, D, 0x4c3420, -W / 2 + 0.1, 0.07, 0);
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 2.3),
    new THREE.MeshStandardMaterial({ map: rugTex, roughness: 1 }));
  rug.rotation.x = -Math.PI / 2; rug.position.set(0.2, 0.012, 0.1); g.add(rug);

  // Window on the north wall: frame, mullions, emissive morning/sea view
  // painted on a canvas (daylight dimming is done by story via userData).
  const viewTex = canvasTex(256, 192, (c) => {
    const sky = c.createLinearGradient(0, 0, 0, 120);
    sky.addColorStop(0, '#7fb2d8'); sky.addColorStop(0.75, '#cfe3e8'); sky.addColorStop(1, '#f2ddae');
    c.fillStyle = sky; c.fillRect(0, 0, 256, 122);
    c.fillStyle = 'rgba(255,230,170,.95)'; c.beginPath(); c.arc(196, 52, 17, 0, 7); c.fill();
    const sea = c.createLinearGradient(0, 118, 0, 192);
    sea.addColorStop(0, '#3d7d96'); sea.addColorStop(1, '#1d4e68');
    c.fillStyle = sea; c.fillRect(0, 118, 256, 74);
    c.strokeStyle = 'rgba(255,255,255,.5)';
    for (let i = 0; i < 46; i++) { const y = 124 + rnd(i) * 62, x = rnd(i * 7) * 240;
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + 8 + rnd(i * 3) * 16, y); c.stroke(); }
    c.fillStyle = '#2d4a34'; // jungle shoulder in front of the sea
    c.beginPath(); c.moveTo(0, 192); c.lineTo(0, 148);
    for (let x = 0; x <= 120; x += 12) c.lineTo(x, 140 + rnd(x) * 16);
    c.lineTo(150, 192); c.closePath(); c.fill();
  });
  const viewMat = new THREE.MeshBasicMaterial({ map: viewTex });
  const view = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.35), viewMat);
  view.position.set(0.7, 1.72, -D / 2 + 0.085); g.add(view);
  box(2.08, 0.09, 0.1, 0x4c3420, 0.7, 2.44, -D / 2 + 0.12);
  box(2.14, 0.07, 0.18, 0x5a4028, 0.7, 1.0, -D / 2 + 0.15); // sill
  box(0.09, 1.5, 0.1, 0x4c3420, -0.3, 1.72, -D / 2 + 0.12);
  box(0.09, 1.5, 0.1, 0x4c3420, 1.7, 1.72, -D / 2 + 0.12);
  box(0.055, 1.35, 0.06, 0x4c3420, 0.7, 1.72, -D / 2 + 0.11);
  box(1.9, 0.055, 0.06, 0x4c3420, 0.7, 1.72, -D / 2 + 0.11);
  // Curtains, half open.
  for (const [x, w] of [[-0.48, 0.42], [1.88, 0.42]]) {
    const cu = box(w, 1.72, 0.07, 0x8a5a44, x, 1.78, -D / 2 + 0.2, 1);
    cu.material = cu.material.clone(); cu.material.color.setHex(0x96664c);
  }
  box(2.9, 0.045, 0.045, 0x3a2a1a, 0.7, 2.68, -D / 2 + 0.2);

  // Bed: timber frame, headboard, mattress, blanket folded back, pillow.
  const bx = ROOM.bedFeet[0];
  box(1.5, 0.26, 2.25, 0x4c3420, bx, 0.2, -0.35);
  box(1.5, 1.05, 0.1, 0x543a24, bx, 0.62, -1.5);
  for (const x of [-0.62, -0.21, 0.21, 0.62]) box(0.09, 0.8, 0.05, 0x63462c, bx + x, 0.72, -1.44);
  box(1.5, 0.55, 0.09, 0x543a24, bx, 0.34, 0.8);
  for (const [dx, dz] of [[-0.68, -1.4], [0.68, -1.4], [-0.68, 0.72], [0.68, 0.72]])
    box(0.11, 0.24, 0.11, 0x3a2816, bx + dx, 0.12, dz);
  box(1.4, 0.22, 2.12, 0xe4dccb, bx, 0.44, -0.35, 1); // mattress, top 0.55
  const blanket = new THREE.Mesh(new THREE.BoxGeometry(1.46, 0.09, 1.5),
    new THREE.MeshStandardMaterial({ map: blanketTex, roughness: 1 }));
  blanket.position.set(bx + 0.03, 0.575, 0.02); blanket.rotation.y = 0.02; g.add(blanket);
  box(1.46, 0.07, 0.34, 0xd8cdb4, bx + 0.03, 0.6, -0.78, 1); // folded sheet
  const pillow = box(0.86, 0.16, 0.5, 0xf0e9da, bx, 0.62, -1.18, 1);
  pillow.rotation.x = -0.1;

  // Bedside table: lamp (lit at night), phone, glass, book.
  box(0.55, 0.06, 0.42, 0x543a24, -3.3, 0.56, -1.95);
  box(0.5, 0.5, 0.38, 0x4c3420, -3.3, 0.28, -1.95);
  const lampShade = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 0.2, 14, 1, true),
    new THREE.MeshStandardMaterial({ color: 0xf2d8a8, roughness: 0.9, side: THREE.DoubleSide,
      emissive: 0xffc98a, emissiveIntensity: 0.25 }));
  lampShade.position.set(-3.42, 0.92, -2.02); g.add(lampShade);
  box(0.035, 0.3, 0.035, 0x2c2c30, -3.42, 0.73, -2.02, 0.4);
  box(0.09, 0.018, 0.18, 0x14181e, -3.14, 0.6, -1.86, 0.3); // the phone
  box(0.2, 0.035, 0.15, 0x5d2f28, -3.2, 0.61, -2.08);
  const lamp = new THREE.PointLight(0xffc98a, 0, 7, 1.6);
  lamp.position.set(-3.3, 1.05, -1.9); g.add(lamp);
  const windowLight = new THREE.PointLight(0xffe3b8, 9, 10, 1.5);
  windowLight.position.set(0.7, 2.0, -2.0); g.add(windowLight);
  const fill = new THREE.PointLight(0xd8e4ee, 4.5, 11, 1.4);
  fill.position.set(0.5, 2.55, 0.8); g.add(fill);

  // Wardrobe, shelf with books, small table + chair, kitchen counter, door.
  box(1.25, 2.15, 0.55, 0x543a24, -2.9, 1.08, D / 2 - 0.36);
  box(0.03, 1.9, 0.03, 0x2e1f12, -2.9, 1.05, D / 2 - 0.66);
  for (const dx of [-0.09, 0.09]) box(0.035, 0.22, 0.05, 0xc9a35c, -2.9 + dx, 1.05, D / 2 - 0.68, 0.35);
  box(1.3, 0.05, 0.3, 0x543a24, 2.4, 1.85, -D / 2 + 0.24);
  const bookCols = [0x6e3b32, 0x31566b, 0xc9a35c, 0x3d5a3a, 0x54426e, 0x8a5a44, 0x2a4c60];
  bookCols.forEach((c, i) => box(0.055, 0.3 + rnd(i) * 0.07, 0.2, c, 1.95 + i * 0.075, 2.04, -D / 2 + 0.24));
  box(0.95, 0.06, 0.75, 0x63462c, 1.7, 0.74, 1.35);
  for (const [dx, dz] of [[-0.4, -0.3], [0.4, -0.3], [-0.4, 0.3], [0.4, 0.3]])
    box(0.07, 0.72, 0.07, 0x4c3420, 1.7 + dx, 0.36, 1.35 + dz);
  box(0.42, 0.05, 0.42, 0x543a24, 1.7, 0.46, 2.15);
  box(0.42, 0.55, 0.05, 0x543a24, 1.7, 0.76, 2.36);
  for (const [dx, dz] of [[-0.17, -0.17], [0.17, -0.17], [-0.17, 0.17], [0.17, 0.17]])
    box(0.05, 0.46, 0.05, 0x4c3420, 1.7 + dx, 0.23, 2.15 + dz);
  const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.042, 0.1, 12), M(0xd8e2e6, 0.4));
  mug.position.set(1.5, 0.82, 1.2); g.add(mug);
  box(2.2, 0.9, 0.62, 0x7d8a8c, 2.2, 0.45, D / 2 - 0.4, 0.6); // kitchen counter
  box(2.26, 0.05, 0.68, 0x3c4147, 2.2, 0.93, D / 2 - 0.4, 0.35);
  box(0.62, 1.55, 0.6, 0xc7d0d2, 3.25, 0.78, 1.55, 0.35); // fridge
  box(0.04, 0.5, 0.04, 0x6a7478, 2.95, 1.05, 1.3, 0.3);
  // Door on the east wall with frame + handle (he leaves through this side).
  box(0.1, 2.18, 1.06, 0x3a2816, W / 2 - 0.06, 1.09, 0.6);
  box(0.07, 2.05, 0.92, 0x63462c, W / 2 - 0.1, 1.03, 0.6);
  box(0.04, 0.78, 0.66, 0x543a24, W / 2 - 0.15, 1.5, 0.6);
  box(0.04, 0.68, 0.66, 0x543a24, W / 2 - 0.15, 0.55, 0.6);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), M(0xc9a35c, 0.3));
  knob.position.set(W / 2 - 0.2, 1.02, 0.22); g.add(knob);
  // One framed print (his own coast), a wall clock, boots by the door.
  box(0.86, 0.64, 0.05, 0x3a2816, -0.9, 1.85, D / 2 - 0.12);
  const print = new THREE.Mesh(new THREE.PlaneGeometry(0.74, 0.52),
    new THREE.MeshStandardMaterial({ map: viewTex, roughness: 0.9 }));
  print.position.set(-0.9, 1.85, D / 2 - 0.155); print.rotation.y = Math.PI; g.add(print);
  const clock = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.04, 24), M(0xe8e0cc, 0.7));
  clock.rotation.x = Math.PI / 2; clock.position.set(2.5, 2.25, -D / 2 + 0.13); g.add(clock);
  for (const dz of [-0.09, 0.09]) { box(0.3, 0.12, 0.12, 0x33241a, 3.3, 0.06, -0.15 + dz);
    box(0.13, 0.24, 0.12, 0x3d2b1f, 3.42, 0.16, -0.15 + dz); }

  g.visible = false;
  /** mood: 'morning' | 'dusk' | 'night' — window view + lamp follow it. */
  g.userData.setMood = (mood) => {
    const night = mood === 'night', dusk = mood === 'dusk';
    viewMat.color.setHex(night ? 0x24344c : dusk ? 0xc98a6a : 0xffffff);
    lamp.intensity = night ? 7 : dusk ? 5 : 0;
    lampShade.material.emissiveIntensity = night || dusk ? 1.1 : 0.18;
    windowLight.intensity = night ? 0.7 : dusk ? 3.5 : 9;
    windowLight.color.setHex(dusk ? 0xffb37a : 0xffe3b8);
    fill.intensity = night ? 1.4 : 4.5;
  };
  return g;
}
