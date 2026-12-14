// Ryan's Legacy — audio: original procedural music/SFX (tools/audio/) and
// generated voice for every Chapter 1 line in public/audio/voice-manifest.json,
// with device speechSynthesis as fallback for any line not in the manifest.
// Contract: initAudio(), playMusic(mood), stopMusic(), sfx(name),
//           speakLine({id,text,speaker}) -> Promise, setMuted(bool), isMuted()
// Safe in headless / no-audio environments: every entry point no-ops cleanly.

const BASE = ((import.meta.env && import.meta.env.BASE_URL) || './').replace(/\/?$/, '/');
const url = (p) => BASE + p.replace(/^\//, '');
const hasAudio = () => typeof Audio !== 'undefined';

const MOODS = { menu: .52, roam: .46, tension: .5, fight: .58, sad: .5 }; // mood -> music volume
const SFX = {
  phone_ring: .8, phone_buzz: .8, punch: .95, punch2: .95, punch_heavy: 1, whoosh: .7,
  hurt: .85, step: .45, step2: .45, engine_start: .85, engine_idle: .6, horn: .8,
  ui_tap: .6, ui_confirm: .7, sting: .9, door: .8, sea: .5, birds: .45, siren: .7,
  mission_complete: .8, lighter: .8,
};
// Names other code actually calls (story.js uses 'phone' and 'ui'), plus obvious synonyms.
const ALIAS = {
  phone: 'phone_ring', ring: 'phone_ring', ringtone: 'phone_ring', buzz: 'phone_buzz',
  vibrate: 'phone_buzz', ui: 'ui_tap', tap: 'ui_tap', click: 'ui_tap', select: 'ui_tap',
  confirm: 'ui_confirm', engine: 'engine_start', car: 'engine_start', car_start: 'engine_start',
  car_horn: 'horn', hit: 'punch', impact: 'punch', footstep: 'step', footsteps: 'step',
  swing: 'whoosh', grunt: 'hurt', mission: 'mission_complete', complete: 'mission_complete',
  success: 'mission_complete', dramatic: 'sting', cigarette: 'lighter', waves: 'sea',
  ocean: 'sea', ambience: 'sea',
};
const LOOPING = new Set(['sea', 'birds', 'engine_idle']);
const TTS = { // fallback voice character per speaker
  ryan: { pitch: .72, rate: .92, female: false }, mira: { pitch: 1.12, rate: 1.0, female: true },
  man1: { pitch: .62, rate: .95, female: false }, man2: { pitch: .8, rate: 1.02, female: false },
  officer: { pitch: .85, rate: .96, female: false }, narration: { pitch: .7, rate: .9, female: false },
};

let muted = false;
try { muted = globalThis.localStorage?.getItem('ryans-legacy-muted') === '1'; } catch { /* private mode */ }
let inited = false, unlocked = false;
let musicEl = null, moodNow = null, pendingMood = null, fadeTimer = null, ducked = false;
let voiceEl = null, voiceDone = null;         // current line + its promise resolver
let manifestP = null, manifest = null;
const loops = new Map();                      // looping ambience elements by name
let punchFlip = false, stepFlip = false, live = 0;

function el(src, { loop = false, volume = 1 } = {}) {
  const a = new Audio(url(src)); a.loop = loop; a.volume = volume; a.preload = 'auto'; return a;
}
function play(a) { try { const p = a.play(); if (p?.catch) p.catch(() => {}); return p; } catch { return null; } }
function stopEl(a) { try { a?.pause(); if (a) a.currentTime = 0; } catch { /* gone */ } }
const musicTarget = () => (muted ? 0 : (MOODS[moodNow] ?? .5) * (ducked ? .3 : 1));

function fadeMusic(to, ms = 1100, then) {
  clearInterval(fadeTimer);
  const a = musicEl; if (!a) { then?.(); return; }
  const from = a.volume, t0 = Date.now();
  fadeTimer = setInterval(() => {
    const k = Math.min(1, (Date.now() - t0) / ms);
    try { a.volume = Math.max(0, Math.min(1, from + (to - from) * k)); } catch { /* ignore */ }
    if (k >= 1) { clearInterval(fadeTimer); fadeTimer = null; then?.(); }
  }, 40);
}

export function initAudio() {
  if (inited) return;
  inited = true;
  loadManifest();
  // Menu music is often requested before any gesture and browsers refuse it.
  // Remember the mood and start it on the player's first touch/key instead.
  const onGesture = () => unlock();
  try {
    globalThis.addEventListener?.('pointerdown', onGesture);
    globalThis.addEventListener?.('touchstart', onGesture, { passive: true });
    globalThis.addEventListener?.('keydown', onGesture);
  } catch { /* headless */ }
  try { globalThis.speechSynthesis?.getVoices(); } catch { /* no TTS */ }
}
function unlock() {   // runs on every gesture: cheap, and recovers if a browser refused once
  unlocked = true;
  if (pendingMood) { const m = pendingMood; pendingMood = null; moodNow = null; playMusic(m); }
  else if (musicEl && musicEl.paused && !muted) play(musicEl);
}

export function playMusic(mood) {
  if (!hasAudio() || !MOODS[mood]) return;
  initAudio();
  if (mood === moodNow && musicEl && !musicEl.paused) return;
  const old = musicEl;
  moodNow = mood;
  musicEl = el(`audio/music/${mood}.ogg`, { loop: true, volume: 0 });
  const p = play(musicEl);
  if (p?.catch) p.catch(() => { if (moodNow === mood) pendingMood = mood; }); // autoplay refused
  if (old) { // crossfade the old track out under the new one
    const v = old.volume, t0 = Date.now();
    const iv = setInterval(() => {
      const k = Math.min(1, (Date.now() - t0) / 1100);
      try { old.volume = v * (1 - k); } catch { /* ignore */ }
      if (k >= 1) { clearInterval(iv); stopEl(old); }
    }, 40);
  }
  fadeMusic(musicTarget());
}
export function stopMusic() {
  pendingMood = null; moodNow = null;
  const a = musicEl; musicEl = null; clearInterval(fadeTimer);
  if (!a) return;
  const v = a.volume, t0 = Date.now();
  const iv = setInterval(() => {
    const k = Math.min(1, (Date.now() - t0) / 600);
    try { a.volume = v * (1 - k); } catch { /* ignore */ }
    if (k >= 1) { clearInterval(iv); stopEl(a); }
  }, 40);
}

export function sfx(name) {
  if (!hasAudio() || muted || !name) return;
  initAudio();
  let n = ALIAS[name] || name;
  if (n === 'punch') n = (punchFlip = !punchFlip) ? 'punch' : 'punch2'; // avoid machine-gun repeats
  if (n === 'step') n = (stepFlip = !stepFlip) ? 'step' : 'step2';
  if (!(n in SFX)) return;
  if (LOOPING.has(n)) { startAmbience(n); return; }
  if (live > 12) return;                       // bounded voices in a brawl
  const a = el(`audio/sfx/${n}.ogg`, { volume: SFX[n] });
  live++;
  let counted = true; const done = () => { if (counted) { counted = false; live = Math.max(0, live - 1); } };
  a.addEventListener?.('ended', done, { once: true });
  a.addEventListener?.('error', done, { once: true });
  setTimeout(done, 6000);
  play(a);
}
export function startAmbience(name = 'sea') {
  const n = ALIAS[name] || name;
  if (!hasAudio() || muted || !(n in SFX) || loops.has(n)) return;
  const a = el(`audio/sfx/${n}.ogg`, { loop: true, volume: SFX[n] });
  loops.set(n, a); play(a);
}
export function stopAmbience(name) {
  if (name) { const n = ALIAS[name] || name; stopEl(loops.get(n)); loops.delete(n); return; }
  for (const a of loops.values()) stopEl(a); loops.clear();
}

function loadManifest() {
  if (!manifestP) {
    manifestP = (async () => {
      try {
        const r = await Promise.race([
          fetch(url('audio/voice-manifest.json')),
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 2500)),
        ]);
        manifest = r.ok ? await r.json() : {};
      } catch { manifest = {}; }
      return manifest;
    })();
  }
  return manifestP;
}
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

export function stopVoice() {
  try { globalThis.speechSynthesis?.cancel(); } catch { /* no TTS */ }
  stopEl(voiceEl); voiceEl = null;
  const d = voiceDone; voiceDone = null; d?.();
}

export async function speakLine({ id, text, speaker } = {}) {
  stopVoice();                                  // tapping ahead never overlaps two lines
  if (muted || (!text && !id)) return;
  initAudio();
  ducked = true; fadeMusic(musicTarget(), 220);
  try {
    const man = await loadManifest();
    let file = id && man?.[id]?.file;
    if (!file && text && man) {                 // ids renumbered? exact words still find the take
      const hit = Object.values(man).find((v) => norm(v.text) === norm(text) && (!speaker || v.speaker === speaker))
        || Object.values(man).find((v) => norm(v.text) === norm(text));
      file = hit?.file;
    }
    if (!file && id && !Object.keys(man || {}).length) file = `audio/voice/${id}.mp3`; // manifest unreachable
    if (file && hasAudio() && await playVoiceFile(file, text)) return;
    await speakTTS(text, speaker);
  } catch { /* audio must never break the story */ } finally {
    ducked = false; fadeMusic(musicTarget(), 450);
  }
}

function playVoiceFile(file, text) {
  return new Promise((resolve) => {
    const a = el(file, { volume: 1 }); voiceEl = a;
    let settled = false;
    const finish = (ok) => {
      if (settled) return; settled = true; clearTimeout(timer);
      if (voiceEl === a) { voiceEl = null; voiceDone = null; }
      resolve(ok);
    };
    voiceDone = () => finish(true);             // interrupted by the next line: done, no TTS echo
    const secs = Math.min(35, Math.max(5, String(text || '').length / 8 + 5));
    const timer = setTimeout(() => finish(true), secs * 1000);   // never hangs
    a.addEventListener?.('ended', () => finish(true), { once: true });
    a.addEventListener?.('error', () => finish(false), { once: true });
    const p = play(a);
    if (p?.catch) p.catch(() => finish(false));
  });
}

function pickVoice(female) {
  let vs = [];
  try { vs = globalThis.speechSynthesis?.getVoices() || []; } catch { return null; }
  const en = vs.filter((v) => /^en/i.test(v.lang || ''));
  const pool = en.length ? en : vs;
  const fem = /female|woman|zira|samantha|karen|moira|fiona|tessa|veena|aria|jenny|google uk english female|en[-_]us.*female/i;
  const mal = /male|man|david|daniel|alex|fred|george|ravi|guy|christopher|google uk english male/i;
  return pool.find((v) => (female ? fem : mal).test(v.name))
    || pool.find((v) => /google|natural|neural|premium|enhanced/i.test(v.name))
    || pool[0] || null;
}
function speakTTS(text, speaker) {
  return new Promise((resolve) => {
    const synth = globalThis.speechSynthesis;
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined' || !text) { resolve(); return; }
    const c = TTS[speaker] || TTS.narration;
    const u = new SpeechSynthesisUtterance(String(text).replace(/["“”]/g, ''));
    u.pitch = c.pitch; u.rate = c.rate; u.lang = 'en-US'; u.volume = 1;
    const v = pickVoice(c.female); if (v) u.voice = v;
    let settled = false;
    const finish = () => { if (!settled) { settled = true; clearTimeout(timer); voiceDone = null; resolve(); } };
    voiceDone = finish;
    const timer = setTimeout(finish, Math.min(35000, Math.max(4000, String(text).length * 130 + 3000)));
    u.onend = finish; u.onerror = finish;
    try { synth.speak(u); } catch { finish(); }
  });
}

export function setMuted(bool) {
  muted = !!bool;
  try { globalThis.localStorage?.setItem('ryans-legacy-muted', muted ? '1' : '0'); } catch { /* ignore */ }
  if (muted) { stopVoice(); for (const a of loops.values()) { try { a.pause(); } catch { /* ignore */ } } }
  else { for (const a of loops.values()) play(a); if (musicEl?.paused && moodNow) play(musicEl); }
  fadeMusic(musicTarget(), 250);
}
export function isMuted() { return muted; }
export default { initAudio, playMusic, stopMusic, sfx, speakLine, setMuted, isMuted, startAmbience, stopAmbience, stopVoice };
