import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STEPS, LOC, createMachine, currentStep, machineEvent, createFight,
  stepFight, playerHit, fightWon, fightLost, createChase, stepChase, parseSave } from '../src/story.js';
import { SCENES, ALL_LINES } from '../src/dialogue.js';

const DONE = { dialogue: 'dialogueDone', goto: 'arrived', roam: 'roamDone', fight: 'fightWon', chase: 'chaseDone' };

test('founder plot order, exactly, and every step completable in simulation', () => {
  assert.deepEqual(STEPS.map((s) => s.id), ['wake','drive_cafe','coffee','roam1','call2','rush_cafe',
    'confrontation','cafe_fight','after_fight','police','roam2','call3','cig_go','cigarette','chase',
    'escape','go_home','sleep','morning','ambush','ambush_fight','reveal','final','end']);
  const m = createMachine(); let guard = 0;
  while (!m.finished && guard++ < 100) assert.ok(machineEvent(m, DONE[currentStep(m).type]), currentStep(m).id);
  assert.equal(currentStep(m).id, 'end');
  // No warehouse / night defence / named mafia anywhere in dialogue.
  const all = ALL_LINES.map((l) => l.text).join(' ').toLowerCase();
  assert.ok(!all.includes('warehouse'));
  assert.ok(all.includes('before her... he will have to kill me'));
  assert.ok(all.includes('he was being kind'));
});

test('wrong events never skip; fight fail -> retry -> win; no soft-lock', () => {
  const m = createMachine();
  assert.equal(machineEvent(m, 'arrived'), false); assert.equal(currentStep(m).id, 'wake');
  const f = createMachine('cafe_fight');
  assert.ok(machineEvent(f, 'fightLost')); assert.equal(machineEvent(f, 'fightWon'), false);
  assert.ok(machineEvent(f, 'retry')); assert.ok(machineEvent(f, 'fightWon'));
  assert.equal(currentStep(f).id, 'after_fight');
  for (const s of STEPS.filter((x) => x.type === 'roam')) assert.ok(s.seconds > 0 && s.seconds <= 60, 'roam always times out');
  for (const s of STEPS.filter((x) => x.type === 'goto')) { assert.ok(LOC[s.at]); assert.ok(s.radius >= 9); }
});

test('dialogue: stable unique ids, every scene referenced exists', () => {
  const ids = ALL_LINES.map((l) => l.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const l of ALL_LINES) { assert.ok(l.id.startsWith('ch1_')); assert.ok(l.text.length > 2); }
  for (const s of STEPS.filter((x) => x.type === 'dialogue')) assert.ok(SCENES[s.scene]?.lines.length, s.id);
});

function simulateFight(kind, dodge = false) {
  const f = createFight(kind, 0, 0); const p = { x: 0, z: 4, dodging: dodge };
  let t = 0, cool = 0;
  while (!fightWon(f) && !fightLost(f) && t < 180) {
    const dt = 1 / 30; t += dt; cool -= dt;
    stepFight(f, dt, p);
    // Player walks to nearest living enemy and hits on cooldown, like play.
    const e = f.enemies.filter((x) => x.hp > 0).sort((a, b) =>
      Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0];
    if (e) { const d = Math.hypot(e.x - p.x, e.z - p.z);
      if (d > 1.6) { p.x += ((e.x - p.x) / d) * 4.5 * dt; p.z += ((e.z - p.z) / d) * 4.5 * dt; }
      else if (cool <= 0) { playerHit(f, p); cool = 0.45; } }
  }
  return { f, t };
}
test('both fights winnable by an ordinary simulated player; dodge negates', () => {
  for (const kind of ['cafe', 'ambush']) {
    const { f, t } = simulateFight(kind);
    assert.ok(fightWon(f), `${kind}: hp=${f.playerHp} t=${t}`);
    assert.ok(t < 90, `${kind} took ${t}s`);
    assert.ok(f.playerHp > 0);
  }
  const f = createFight('cafe', 0, 0);
  for (let t = 0; t < 20; t += 1 / 30) stepFight(f, 1 / 30, { x: 0, z: 0, dodging: true });
  assert.equal(f.playerHp, 100, 'dodging takes no damage');
  const idle = createFight('cafe', 0, 0);
  for (let t = 0; t < 120 && !fightLost(idle); t += 1 / 30) stepFight(idle, 1 / 30, { x: 0, z: 0, dodging: false });
  assert.ok(fightLost(idle), 'standing still can lose (retry exists)');
});

test('chase always escapes: idle, on foot, or in a fast car — never soft-locks', () => {
  for (const mode of ['idle', 'foot', 'car']) {
    const c = createChase(); const p = { x: LOC.cigarette[0], z: LOC.cigarette[1] };
    let t = 0;
    while (!c.done && t < 120) { const dt = 1 / 30; t += dt; stepChase(c, dt, p);
      const v = mode === 'idle' ? 0 : mode === 'foot' ? 6.5 : 30;
      const d = Math.hypot(c.x - p.x, c.z - p.z) || 1;
      p.x += ((c.x - p.x) / d) * v * dt; p.z += ((c.z - p.z) / d) * v * dt; }
    assert.ok(c.done && t <= 38.1, `${mode} t=${t}`);
  }
});

test('save parsing tolerates junk', () => {
  assert.equal(parseSave('nope'), null); assert.equal(parseSave('{"step":"x"}'), null);
  assert.equal(parseSave('{"step":"police"}').step, 'police');
});
