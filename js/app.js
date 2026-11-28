// Downbeat: app state, pattern editor, scheduler, recording, pads, saving and export.
import * as T from './theory.js';
import { DRUMS, KITS, MELODIC, playDrum, playNote, playClick, buildBus, makeStrip, setStrip, encodeWav } from './audio.js';
import { STYLES, uid, newTrack } from './presets.js';

const { TPU } = T;
const $ = (id) => document.getElementById(id);
const LETTERS = ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';'];

// ---------- storage ----------
function store(key, value) { try { localStorage.setItem(key, value); } catch { /* storage unavailable */ } }
function fetchStored(key) { try { return localStorage.getItem(key); } catch { return null; } }

// A song has tracks (instruments and mix), sections (each with its own notes and length)
// and an arrangement (the order sections play in, with repeats, key shifts and mutes).
// track.notes is a live view of that track's notes in the section being edited.
function attachTrack(t) {
  delete t.notes;
  Object.defineProperty(t, 'notes', {
    configurable: true,
    enumerable: false,
    get() { const sec = curSec(); return (sec.notes[this.id] ||= {}); },
    set(v) { curSec().notes[this.id] = v; },
  });
  return t;
}

function normalize(s) {
  const out = {
    version: 2,
    name: s.name || 'Untitled',
    tempo: s.tempo || 100,
    swing: s.swing || 0,
    swingUnit: s.swingUnit || 'sixteenth',
    timeSig: T.TIME_SIGS[s.timeSig] ? s.timeSig : '4/4',
    root: s.root ?? 0,
    scale: T.SCALES[s.scale] ? s.scale : 'major',
    kit: KITS[s.kit] ? s.kit : 'punchy',
    metronome: !!s.metronome,
    countIn: s.countIn ?? true,
  };
  out.grouping = Array.isArray(s.grouping) ? s.grouping : T.TIME_SIGS[out.timeSig].groupings[0];
  out.tracks = (s.tracks || []).map((t) => ({
    id: t.id || uid(), kind: t.kind || 'drum', instrument: t.instrument || 'kick', name: t.name || 'Track',
    res: t.res || 4, length: t.length || null, volume: t.volume ?? 0.8, pan: t.pan ?? 0, reverb: t.reverb ?? 0.12,
    mute: !!t.mute, solo: !!t.solo, octave: t.octave ?? 3, style: t.style || 'block', arpRes: t.arpRes || 2,
    sevenths: !!t.sevenths,
  }));
  if (Array.isArray(s.sections) && s.sections.length) {
    out.sections = s.sections.map((x) => ({ id: x.id || uid(), name: x.name || 'Section', bars: x.bars || 4, notes: x.notes || {} }));
    out.arrangement = (s.arrangement || [])
      .filter((e) => out.sections.some((x) => x.id === e.section))
      .map((e) => ({ id: e.id || uid(), section: e.section, repeats: e.repeats || 1, transpose: e.transpose || 0, mute: e.mute || [] }));
  } else {
    // Older single-pattern songs become one section.
    const sec = { id: uid(), name: 'Main', bars: s.bars || 2, notes: {} };
    (s.tracks || []).forEach((t, i) => { sec.notes[out.tracks[i].id] = t.notes || {}; });
    out.sections = [sec];
    out.arrangement = [{ id: uid(), section: sec.id, repeats: 1, transpose: 0, mute: [] }];
  }
  out.current = out.sections.some((x) => x.id === s.current) ? s.current : out.sections[0].id;
  out.tracks.forEach(attachTrack);
  return out;
}

function initialSong() {
  const raw = fetchStored('downbeat.current');
  if (raw) {
    try { const o = JSON.parse(raw); if (o && Array.isArray(o.tracks)) return normalize(o); } catch { /* ignore */ }
  }
  return normalize(STYLES.theme.make());
}

// ---------- state ----------
const secById = (id) => song.sections.find((x) => x.id === id);
const curSec = () => secById(song.current) || song.sections[0];
let song = initialSong();
const view = { startBar: 0 };
// View: how many bars the grid builds, and whether it shows all tracks or just the selected one.
// Phones default to one track and one bar so VoiceOver has little to swipe through.
const touchFirst = window.matchMedia && matchMedia('(pointer: coarse)').matches;
Object.assign(view, { bars: touchFirst ? 1 : 8, tracks: touchFirst ? 'one' : 'all' });
try { Object.assign(view, JSON.parse(localStorage.getItem('downbeat.view') || '{}')); } catch { /* ignore */ }
const saveView = () => { try { localStorage.setItem('downbeat.view', JSON.stringify({ bars: view.bars, tracks: view.tracks })); } catch { /* ignore */ } };
let selEntry = 0;
const undoStack = [];
const redoStack = [];
const cursor = { ti: 0, step: 0 };
let prevFocus = null;
const entryOct = {};
const lastDeg = {};
let clipboard = null;
let audio = null;
const recMarks = new WeakMap();
const play = { on: false, tick: 0, nextTime: 0, timer: 0, queue: [], history: [], recording: false, mode: 'section', tl: null, startTick: 0, endTime: 0, lastTick: 0, nowSeg: null };
let saveTimer = 0;

// ---------- speech ----------
const announcer = $('announcer');
let lastSaid = '';
function say(text) {
  if (!text) return;
  if (text === lastSaid) text += ' ';
  lastSaid = text;
  announcer.textContent = text;
}

// ---------- audio ----------
function ensureAudio() {
  if (!audio) {
    const AC = window.AudioContext || window.webkitAudioContext;
    const ac = new AC({ latencyHint: 'interactive' });
    // iPhone: keep sound on even when the ring/silent switch is set to silent.
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* unsupported */ }
    audio = { ac, bus: buildBus(ac), strips: new Map() };
  }
  if (audio.ac.state !== 'running') audio.ac.resume().catch(() => {});
  return audio;
}

// iPhone and iPad only allow sound after a tap or key press. On the first one anywhere,
// start the audio engine and play a moment of silence so later sounds are allowed.
let unlocked = false;
let mediaEl = null;
function unlockAudio() {
  if (unlocked) return;
  const a = ensureAudio();
  try {
    const src = a.ac.createBufferSource();
    src.buffer = a.ac.createBuffer(1, 1, a.ac.sampleRate);
    src.connect(a.ac.destination);
    src.start(0);
  } catch { /* ignore */ }
  // Older iPhones without the audio session setting: a silent media element moves
  // sound to the media channel so the silent switch does not mute it.
  if (!mediaEl && !navigator.audioSession && /iPhone|iPad|iPod/.test(navigator.userAgent)) {
    try {
      const el = mediaEl = new Audio('data:audio/wav;base64,UklGRmQGAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YUAGAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
      el.loop = true;
      el.play().catch(() => {});
    } catch { /* ignore */ }
  }
  unlocked = true; // Play and note previews still ask the browser to resume sound when needed.
}
for (const ev of ['touchend', 'click', 'keydown']) document.addEventListener(ev, unlockAudio, { capture: true, passive: true });

// Explains silence: no notes in what is about to play, or every track with notes muted.
function silenceReason(mode, fromTick) {
  const solo = song.tracks.some((t) => t.solo);
  const audible = (t, entry) => !t.mute && (!solo || t.solo) && !(entry && entry.mute.includes(t.id));
  const has = (sec, t) => Object.keys(sec.notes[t.id] || {}).length > 0;
  if (mode === 'song') {
    const segs = buildTimeline().segs.filter((sg) => sg.end > fromTick);
    if (!segs.length) return 'The song order is empty';
    if (!segs.some((sg) => song.tracks.some((t) => has(sg.sec, t)))) return 'The sections in the song order have no notes yet';
    if (!segs.some((sg) => song.tracks.some((t) => has(sg.sec, t) && audible(t, sg.entry)))) return 'Every track with notes is muted, or another track is on solo';
    const first = segs.find((sg) => song.tracks.some((t) => has(sg.sec, t) && audible(t, sg.entry)));
    if (first !== segs[0]) return `The song starts with empty sections; sound begins at ${first.sec.name}`;
    return '';
  }
  const sec = curSec();
  if (!song.tracks.some((t) => has(sec, t))) return `${sec.name} has no notes yet. To hear another section, set Play to Whole song or switch sections`;
  if (!song.tracks.some((t) => has(sec, t) && audible(t))) return 'Every track with notes is muted, or another track is on solo';
  return '';
}
function liveCtx() {
  return {
    ac: audio.ac,
    out: (t) => {
      let s = audio.strips.get(t.id);
      if (!s) { s = makeStrip(audio.ac, audio.bus); audio.strips.set(t.id, s); }
      setStrip(s, t);
      return s.input;
    },
  };
}

// ---------- timing helpers ----------
const sigInfo = () => T.sig(song);
const unitDur = () => (60 / song.tempo) * (4 / sigInfo().unit);
const tickDur = () => unitDur() / TPU;
const stT = (t) => TPU / t.res;
const stepsPerBar = (t) => sigInfo().beats * t.res;
const stepsIn = (t, sec) => t.length || sec.bars * stepsPerBar(t);
const steps = (t) => stepsIn(t, curSec());
const sectionTicks = (sec) => sec.bars * T.barTicks(song);

// The song timeline: every arrangement entry and repeat, laid end to end in ticks.
function buildTimeline() {
  const segs = [];
  let start = 0;
  for (const entry of song.arrangement) {
    const sec = secById(entry.section);
    if (!sec) continue;
    for (let r = 0; r < entry.repeats; r++) {
      segs.push({ start, end: start + sectionTicks(sec), sec, entry, rep: r });
      start += sectionTicks(sec);
    }
  }
  return { segs, total: start };
}
function segmentAt(tl, tick) {
  let lo = 0, hi = tl.segs.length - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    const sg = tl.segs[m];
    if (tick < sg.start) hi = m - 1;
    else if (tick >= sg.end) lo = m + 1;
    else return sg;
  }
  return null;
}
function songLengthText(tl = buildTimeline()) {
  const bars = Math.round(tl.total / T.barTicks(song));
  const secs = Math.round(tl.total * tickDur());
  const m = Math.floor(secs / 60), sx = secs % 60;
  const time = m ? `${m} ${m === 1 ? 'minute' : 'minutes'} ${sx} ${sx === 1 ? 'second' : 'seconds'}` : `${sx} seconds`;
  return { bars, time, short: `${bars} bars, ${m}:${String(sx).padStart(2, '0')}` };
}
const stepDur = (t) => stT(t) * tickDur();
const scaleLen = () => T.SCALES[song.scale].steps.length;

function covering(t, s) {
  if (t.kind === 'drum') return null;
  for (let i = s - 1; i >= Math.max(0, s - 256); i--) {
    const n = t.notes[i];
    if (n) return i + n.len > s ? n : null;
  }
  return null;
}

function swingOffset(t, step) {
  if (!song.swing || t.res % 3 === 0) return 0;
  const within = (step * stT(t)) % TPU;
  const eighth = song.swingUnit === 'eighth';
  const pair = (eighth ? TPU : TPU / 2) * tickDur();
  const off = eighth ? within === 6 : within === 3 || within === 9;
  return off ? ((song.swing / 100) * pair) / 4 : 0;
}

// ---------- playing sounds ----------
function trigger(ctx, t, note, time, tr = 0) {
  const sd = stepDur(t);
  const out = ctx.out(t);
  if (t.kind === 'drum') return playDrum(ctx.ac, out, t.instrument, time, note.vel, KITS[song.kit]);
  if (t.kind === 'melody') {
    return playNote(ctx.ac, out, t.instrument, T.degreeToMidi(song, note.deg, t.octave) + tr, time, note.len * sd * 0.92, note.vel);
  }
  const ms = T.chordMidis(song, note.deg, t.octave, t.sevenths).map((m) => m + tr);
  const dur = note.len * sd;
  const v = note.vel * 0.75;
  switch (t.style) {
    case 'strum':
      ms.forEach((m, i) => playNote(ctx.ac, out, t.instrument, m, time + i * 0.018, Math.max(0.05, dur * 0.92 - i * 0.018), v));
      break;
    case 'stab':
      ms.forEach((m) => playNote(ctx.ac, out, t.instrument, m, time, Math.min(dur, sd * 0.5), v));
      break;
    case 'arpUp':
    case 'arpDown':
    case 'arpUpDown': {
      let seq = [...ms, ms[0] + 12];
      if (t.style === 'arpDown') seq.reverse();
      if (t.style === 'arpUpDown') seq = [...seq, ...seq.slice(1, -1).reverse()];
      const a = unitDur() / t.arpRes;
      for (let k = 0; k * a < dur - 0.001; k++) playNote(ctx.ac, out, t.instrument, seq[k % seq.length], time + k * a, a * 0.9, v);
      break;
    }
    default:
      ms.forEach((m) => playNote(ctx.ac, out, t.instrument, m, time, dur * 0.95, v));
  }
}

function audition(t, note) {
  ensureAudio();
  trigger(liveCtx(), t, note, audio.ac.currentTime + 0.005);
}

// src: { mode: 'section' } loops the section being edited; { mode: 'song', tl } follows the arrangement.
function scheduleTick(ctx, tick, time, live, src, startTick = 0) {
  const bt = T.barTicks(song);
  const counting = live && tick < startTick;
  if (live && tick % TPU === 0 && (song.metronome || counting)) {
    const within = ((tick % bt) + bt) % bt;
    const level = within === 0 ? 2 : T.groupIndexOf(song, within / TPU) > 0 ? 1 : 0;
    playClick(ctx.ac, audio.bus.click, time, level);
  }
  if (counting || tick < 0) return;
  let sec, local, entry = null;
  if (src.mode === 'song') {
    const sg = segmentAt(src.tl, tick);
    if (!sg) return;
    sec = sg.sec; local = tick - sg.start; entry = sg.entry;
  } else { sec = curSec(); local = tick; }
  const solo = song.tracks.some((t) => t.solo);
  for (const t of song.tracks) {
    const st = stT(t);
    if (local % st) continue;
    const step = (local / st) % stepsIn(t, sec);
    if (t.mute || (solo && !t.solo) || (entry && entry.mute.includes(t.id))) continue;
    const note = sec.notes[t.id]?.[step];
    if (!note) continue;
    if (live && recMarks.has(note)) {
      const mark = recMarks.get(note);
      recMarks.delete(note);
      if (Math.abs(time - mark) < 0.03) continue; // already heard when it was played in
    }
    trigger(ctx, t, note, time + swingOffset(t, step), entry ? entry.transpose : 0);
  }
}

function schedulerLoop() {
  if (!play.on) return;
  const ctx = liveCtx();
  while (play.nextTime < audio.ac.currentTime + 0.12) {
    if (play.mode === 'song' && play.tick >= play.tl.total) {
      if (!play.endTime) play.endTime = play.nextTime;
      break;
    }
    scheduleTick(ctx, play.tick, play.nextTime, true, play.mode === 'song' ? { mode: 'song', tl: play.tl } : { mode: 'section' }, play.startTick);
    const e = { tick: play.tick, time: play.nextTime };
    play.queue.push(e);
    play.history.push(e);
    if (play.history.length > 600) play.history.shift();
    play.nextTime += tickDur();
    play.tick++;
  }
}

function startPlayback(mode = $('playmode').value, fromTick = 0) {
  ensureAudio();
  if (play.on) return;
  play.on = true;
  play.mode = mode;
  play.tl = buildTimeline();
  play.endTime = 0;
  play.lastTick = fromTick;
  play.startTick = fromTick;
  play.tick = play.recording && song.countIn ? fromTick - T.barTicks(song) : fromTick;
  play.queue = [];
  play.history = [];
  updateTransport();
  const why = silenceReason(mode, fromTick);
  if (why) say(why);
  const begin = () => {
    if (!play.on) return;
    play.nextTime = audio.ac.currentTime + 0.06;
    play.timer = setInterval(schedulerLoop, 25);
    schedulerLoop();
    requestAnimationFrame(drawPlayhead);
  };
  if (audio.ac.state === 'running') begin();
  else {
    // Wait for the browser to allow sound before starting the clock.
    const timeout = setTimeout(() => {
      if (audio.ac.state !== 'running' && play.on) {
        play.on = false;
        updateTransport();
        say('The browser is blocking sound. Press Play again, and check that this tab is not muted.');
      }
    }, 1500);
    audio.ac.resume().then(() => { clearTimeout(timeout); begin(); }).catch(() => {});
  }
}
function stopPlayback() {
  if (!play.on) return;
  play.on = false;
  clearInterval(play.timer);
  for (const el of headCells.values()) el?.classList.remove('head');
  headCells.clear();
  $('now-playing').textContent = '';
  updateTransport();
}
function togglePlay(mode) {
  if (play.on) { stopPlayback(); say('Stopped'); return; }
  startPlayback(mode);
  if (play.recording && song.countIn) say('Count in');
}
function playFromEntry(i) {
  stopPlayback();
  const tl = buildTimeline();
  const sg = tl.segs.find((x) => x.entry === song.arrangement[i]);
  if (!sg) return;
  startPlayback('song', sg.start);
  if (play.recording && song.countIn) say('Count in');
}

// ---------- playhead ----------
const headCells = new Map();
function clearHeads() {
  for (const el of headCells.values()) el?.classList.remove('head');
  headCells.clear();
}
function drawPlayhead() {
  if (!play.on) return;
  const now = audio.ac.currentTime;
  if (play.endTime && now > play.endTime + 0.2) { stopPlayback(); say('End of song'); return; }
  let cur = null;
  while (play.queue.length && play.queue[0].time <= now) cur = play.queue.shift();
  if (cur && cur.tick >= play.startTick) {
    play.lastTick = cur.tick;
    let local = cur.tick;
    if (play.mode === 'song') {
      const sg = segmentAt(play.tl, cur.tick);
      local = sg && sg.sec.id === song.current ? cur.tick - sg.start : null;
      if (sg && play.nowSeg !== sg) {
        play.nowSeg = sg;
        $('now-playing').textContent = `Now playing: ${sg.sec.name}`;
      }
    }
    if (local === null) clearHeads();
    else {
      song.tracks.forEach((t, ti) => {
        const el = cellEl(ti, Math.floor(local / stT(t)) % steps(t));
        const prev = headCells.get(ti);
        if (prev !== el) { prev?.classList.remove('head'); el?.classList.add('head'); headCells.set(ti, el); }
      });
    }
  }
  requestAnimationFrame(drawPlayhead);
}

// ---------- editing, undo, save ----------
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => store('downbeat.current', JSON.stringify(song)), 300);
}
function snapshot() {
  undoStack.push(JSON.stringify(song));
  if (undoStack.length > 200) undoStack.shift();
  redoStack.length = 0;
}
// fn edits the song. ti: repaint only that row; 'all': full re-render; null: nothing.
function edit(fn, ti = 'all') {
  snapshot();
  fn();
  if (play.on && play.mode === 'song') play.tl = buildTimeline();
  scheduleSave();
  if (ti === 'all') renderAll();
  else if (ti === 'list') renderArrangement(false);
  else if (ti !== null) paintRow(ti);
}
function restore(json) {
  song = normalize(JSON.parse(json));
  scheduleSave();
  renderAll();
}
function doUndo() {
  if (!undoStack.length) return say('Nothing to undo');
  redoStack.push(JSON.stringify(song));
  restore(undoStack.pop());
  say('Undone');
}
function doRedo() {
  if (!redoStack.length) return say('Nothing to redo');
  undoStack.push(JSON.stringify(song));
  restore(redoStack.pop());
  say('Redone');
}

// ---------- speech text ----------
function noteSpeech(t, note) {
  if (t.kind === 'melody') return T.midiSpeech(T.degreeToMidi(song, note.deg, t.octave));
  return `chord ${note.deg + 1}, ${T.chordName(song, note.deg, t.sevenths)}`;
}
function stateSpeech(t, s) {
  const note = t.notes[s];
  if (note) {
    if (t.kind === 'drum') return note.vel >= 0.95 ? 'accent' : note.vel < 0.6 ? 'soft' : 'on';
    let txt = noteSpeech(t, note);
    if (note.len > 1) txt += `, ${note.len} steps`;
    if (note.vel >= 0.95) txt += ', accent';
    return txt;
  }
  return covering(t, s) ? 'held' : '';
}
function fullLabel(t, s) {
  const pos = T.stepPosition(song, t.res, s);
  return `${t.name}, bar ${pos.bar + 1}, ${T.posSpeech(song, t.res, pos, true)}, ${stateSpeech(t, s) || 'empty'}`;
}
function contextLabel(ti, s, moveKind) {
  const t = song.tracks[ti];
  const pos = T.stepPosition(song, t.res, s);
  const p = prevFocus;
  const parts = [];
  const trackChanged = !p || p.ti !== ti;
  if (trackChanged) parts.push(t.name);
  if (trackChanged || p.bar !== pos.bar) parts.push(`bar ${pos.bar + 1}`);
  const sameBeat = !trackChanged && p.bar === pos.bar && p.beat === pos.beat && moveKind === 'step';
  parts.push(T.posSpeech(song, t.res, pos, !sameBeat));
  const st = stateSpeech(t, s);
  if (st) parts.push(st);
  return parts.join(', ');
}

// ---------- grid ----------
const grid = $('grid');
// Only a window of bars is built at a time, so long sections stay fast.
function cellEl(ti, s) {
  const row = grid.children[ti];
  if (!row) return null;
  return row.children[1].children[s - +row.dataset.from] || null;
}
function windowRange(t) {
  if (view.tracks === 'one' && t !== song.tracks[cursor.ti]) return [0, 0];
  const n = steps(t);
  if (t.length) return [0, n];
  const spb = stepsPerBar(t);
  return [view.startBar * spb, Math.min(n, (view.startBar + view.bars) * spb)];
}
function fitWindow() {
  const sec = curSec();
  const t = song.tracks[cursor.ti];
  if (t && !t.length) {
    const bar = Math.floor(cursor.step / stepsPerBar(t));
    if (bar < view.startBar || bar >= view.startBar + view.bars) view.startBar = Math.floor(bar / view.bars) * view.bars;
  }
  if (view.startBar >= sec.bars) view.startBar = Math.max(0, Math.floor((sec.bars - 1) / view.bars) * view.bars);
}
function renderWindowInfo() {
  const sec = curSec();
  const end = Math.min(sec.bars, view.startBar + view.bars);
  $('window-bar').hidden = sec.bars <= view.bars;
  const t = song.tracks[cursor.ti];
  $('section-heading').textContent = `${sec.name}, ${barsWord(sec.bars)}` + (view.tracks === 'one' && t ? `. ${t.name}` : '');
  $('win-info').textContent = `${sec.name}: bars ${view.startBar + 1} to ${end} of ${sec.bars}`;
}
function clampCursor() {
  if (!song.tracks.length) { cursor.ti = 0; cursor.step = 0; return; }
  cursor.ti = Math.min(Math.max(0, cursor.ti), song.tracks.length - 1);
  cursor.step = Math.min(Math.max(0, cursor.step), steps(song.tracks[cursor.ti]) - 1);
}
function renderGrid(refocus = true) {
  const hadFocus = refocus && grid.contains(document.activeElement);
  clampCursor();
  fitWindow();
  renderWindowInfo();
  grid.innerHTML = '';
  headCells.clear();
  song.tracks.forEach((t, ti) => {
    const row = document.createElement('div');
    row.className = 'row';
    row.setAttribute('role', 'row');
    row.dataset.kind = t.kind;
    if (view.tracks === 'one' && ti !== cursor.ti) row.hidden = true;
    const name = document.createElement('div');
    name.className = 'track-name';
    name.setAttribute('aria-hidden', 'true');
    row.append(name);
    const cells = document.createElement('div');
    cells.className = 'cells';
    const [from, to] = windowRange(t);
    row.dataset.from = from;
    for (let s = from; s < to; s++) {
      const c = document.createElement('div');
      c.setAttribute('role', 'gridcell');
      c.className = 'cell';
      c.dataset.ti = ti;
      c.dataset.s = s;
      c.tabIndex = -1;
      const vis = document.createElement('span');
      vis.setAttribute('aria-hidden', 'true');
      c.append(vis);
      cells.append(c);
    }
    row.append(cells);
    grid.append(row);
    paintRow(ti);
  });
  clampCursor();
  const el = cellEl(cursor.ti, cursor.step);
  if (el) {
    el.tabIndex = 0;
    if (hadFocus) {
      el.setAttribute('aria-label', stateSpeech(song.tracks[cursor.ti], cursor.step) || 'empty');
      el.focus();
    }
  }
}
function paintRow(ti) {
  const t = song.tracks[ti];
  const row = grid.children[ti];
  if (!t || !row) return;
  row.classList.toggle('muted', t.mute);
  row.classList.toggle('solo', t.solo);
  row.children[0].textContent = t.name + (t.mute ? ' · muted' : '') + (t.solo ? ' · solo' : '');
  const cells = row.children[1].children;
  const from = +row.dataset.from;
  for (let i = 0; i < cells.length; i++) paintCell(t, from + i, cells[i]);
  if (ti === cursor.ti) updateStepStatus();
}
function paintCell(t, s, c) {
  const pos = T.stepPosition(song, t.res, s);
  let cls = 'cell';
  if (pos.sub === 0) cls += ' beat';
  if (pos.sub === 0 && pos.beat === 0) cls += ' bar';
  if (pos.sub === 0 && T.groupIndexOf(song, pos.beat) > 0) cls += ' group';
  const note = t.notes[s];
  let text = '';
  if (note) {
    cls += ' on';
    if (note.vel >= 0.95) cls += ' accent';
    else if (note.vel < 0.6) cls += ' soft';
    if (t.kind === 'melody') text = T.midiDisplay(T.degreeToMidi(song, note.deg, t.octave));
    if (t.kind === 'chords') text = T.chordName(song, note.deg, t.sevenths, true);
  } else if (covering(t, s)) cls += ' held';
  if (c.classList.contains('head')) cls += ' head';
  if (song.tracks[cursor.ti] === t && cursor.step === s) cls += ' sel';
  c.className = cls;
  c.firstChild.textContent = text;
  if (document.activeElement !== c) c.setAttribute('aria-label', fullLabel(t, s));
}

function focusCell(ti, s, moveKind = 'jump', prefix = '') {
  const trackChanged = ti !== cursor.ti;
  let el = cellEl(ti, s);
  if (!el) {
    // Outside the built window: rebuild around the new position, then focus it.
    cursor.ti = ti;
    cursor.step = s;
    renderGrid(false);
    el = cellEl(ti, s);
    if (!el) return;
  }
  const old = cellEl(cursor.ti, cursor.step);
  if (old && old !== el) old.tabIndex = -1;
  cursor.ti = ti;
  cursor.step = s;
  el.tabIndex = 0;
  let label = contextLabel(ti, s, moveKind);
  if (prefix) label = `${prefix}. ${label}`;
  el.setAttribute('aria-label', label);
  const pos = T.stepPosition(song, song.tracks[ti].res, s);
  prevFocus = { ti, bar: pos.bar, beat: pos.beat };
  if (document.activeElement === el) say(label);
  else el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  onCursorChange(trackChanged);
}

grid.addEventListener('focusin', (e) => {
  const c = e.target.closest('.cell');
  if (!c) return;
  const ti = +c.dataset.ti, s = +c.dataset.s;
  const changed = ti !== cursor.ti;
  const old = cellEl(cursor.ti, cursor.step);
  if (old && old !== c) old.tabIndex = -1;
  cursor.ti = ti; cursor.step = s; c.tabIndex = 0;
  const pos = T.stepPosition(song, song.tracks[ti].res, s);
  prevFocus = { ti, bar: pos.bar, beat: pos.beat };
  onCursorChange(changed);
});
grid.addEventListener('focusout', (e) => {
  const c = e.target.closest('.cell');
  if (!c) return;
  const t = song.tracks[+c.dataset.ti];
  if (t) c.setAttribute('aria-label', fullLabel(t, +c.dataset.s));
});
grid.addEventListener('click', (e) => {
  const c = e.target.closest('.cell');
  if (!c) return;
  const ti = +c.dataset.ti, s = +c.dataset.s;
  if (document.activeElement !== c) c.focus({ preventScroll: true });
  const t = song.tracks[ti];
  // Tapping an existing note or chord selects it for the step editor instead of removing it.
  if (t.kind !== 'drum' && t.notes[s]) { audition(t, t.notes[s]); say(stateSpeech(t, s)); return; }
  toggleStep(ti, s, false);
});

// Big beats: quarter notes in x/4, group starts in x/8.
function bigBeatTicks() {
  const si = sigInfo();
  if (si.unit === 4) return Array.from({ length: si.beats }, (_, i) => i * TPU);
  const out = [];
  let acc = 0;
  for (const g of song.grouping) { out.push(acc * TPU); acc += g; }
  return out;
}
function jumpBeat(t, s, dir) {
  const bt = T.barTicks(song);
  const tick = s * stT(t);
  const starts = [];
  const bars = Math.ceil((steps(t) * stT(t)) / bt) + 1;
  for (let b = 0; b < bars; b++) for (const x of bigBeatTicks()) starts.push(b * bt + x);
  const target = dir > 0 ? starts.find((x) => x > tick) : [...starts].reverse().find((x) => x < tick);
  if (target === undefined) return -1;
  return Math.round(target / stT(t));
}

function moveTo(ti, s, kind) {
  const t = song.tracks[ti];
  if (s < 0) return say('Start of pattern');
  if (s >= steps(t)) return say('End of pattern');
  focusCell(ti, s, kind);
}
function moveTrack(dir) {
  const ti = cursor.ti + dir;
  if (ti < 0) return say('First track');
  if (ti >= song.tracks.length) return say('Last track');
  const tick = cursor.step * stT(song.tracks[cursor.ti]);
  const nt = song.tracks[ti];
  focusCell(ti, Math.min(Math.floor(tick / stT(nt)), steps(nt) - 1), 'jump');
}

function defaultLen(t, s) {
  if (t.kind !== 'chords') return 1;
  const spb = stepsPerBar(t);
  let end = Math.min((Math.floor(s / spb) + 1) * spb, steps(t));
  for (let i = s + 1; i < end; i++) if (t.notes[i]) { end = i; break; }
  return Math.max(1, end - s);
}

function toggleStep(ti, s, accent) {
  const t = song.tracks[ti];
  if (!t) return;
  const existing = t.notes[s];
  edit(() => {
    if (existing && !accent) delete t.notes[s];
    else if (existing && accent) existing.vel = existing.vel >= 0.95 ? 0.8 : 1;
    else if (t.kind === 'drum') t.notes[s] = { vel: accent ? 1 : 0.78 };
    else t.notes[s] = { deg: lastDeg[t.id] ?? 0, len: defaultLen(t, s), vel: accent ? 1 : 0.8 };
  }, ti);
  const n = t.notes[s];
  if (n) { audition(t, n); say(stateSpeech(t, s)); }
  else say(covering(t, s) ? 'off, held' : 'off');
}

function clearStep() {
  const t = song.tracks[cursor.ti];
  if (!t.notes[cursor.step]) return say('Already empty');
  edit(() => delete t.notes[cursor.step], cursor.ti);
  say('Cleared');
}

function writeDegree(idx, accent) {
  const ti = cursor.ti, s = cursor.step;
  const t = song.tracks[ti];
  if (t.kind === 'drum') return drumPad(idx, accent);
  const deg = t.kind === 'melody' ? idx + (entryOct[t.id] || 0) * scaleLen() : idx % 7;
  const vel = accent ? 1 : 0.8;
  lastDeg[t.id] = deg;
  if (play.on && play.recording) {
    const note = { deg, len: 1, vel };
    audition(t, t.kind === 'chords' ? { ...note, len: stepsPerBar(t) } : note);
    recordHit(ti, note);
    return;
  }
  const existing = t.notes[s];
  edit(() => { t.notes[s] = { deg, len: existing?.len || defaultLen(t, s), vel }; }, ti);
  const note = t.notes[s];
  audition(t, note);
  const advance = t.kind === 'melody' ? 1 : note.len;
  const spoken = noteSpeech(t, note);
  if (s + advance < steps(t)) focusCell(ti, s + advance, t.kind === 'melody' ? 'step' : 'jump', spoken);
  else say(spoken);
}

function shiftPitch(dir, octave) {
  const t = song.tracks[cursor.ti];
  const n = t.notes[cursor.step];
  if (t.kind === 'drum' || !n) return say(t.kind === 'drum' ? 'Drums have no pitch' : 'No note here');
  const amount = octave ? (t.kind === 'melody' ? scaleLen() : 7) * dir : dir;
  edit(() => { n.deg += amount; }, cursor.ti);
  lastDeg[t.id] = n.deg;
  audition(t, n);
  say(noteSpeech(t, n));
}

function changeLength(dir) {
  const t = song.tracks[cursor.ti];
  const n = t.notes[cursor.step];
  if (t.kind === 'drum') return say('Drum hits have no length');
  if (!n) return say('No note here');
  const max = steps(t) - cursor.step;
  const len = Math.min(max, Math.max(1, n.len + dir));
  if (len === n.len) return say(dir > 0 ? 'Longest' : 'Shortest');
  edit(() => { n.len = len; }, cursor.ti);
  say(`${len} ${len === 1 ? 'step' : 'steps'}`);
}

// ---------- recording ----------
function recordHit(ti, data) {
  const t = song.tracks[ti];
  const ac = audio.ac;
  const now = ac.currentTime - (ac.outputLatency || 0) - (ac.baseLatency || 0);
  const h = play.history;
  let e = null;
  for (let i = h.length - 1; i >= 0; i--) if (h[i].time <= now) { e = h[i]; break; }
  if (!e) return;
  const tickF = e.tick + (now - e.time) / tickDur();
  if (tickF < play.startTick - stT(t) / 2) return; // still counting in
  const roundedTick = Math.round(Math.max(play.startTick, tickF) / stT(t)) * stT(t);
  let sec = curSec(), local = roundedTick;
  if (play.mode === 'song') {
    const sg = segmentAt(play.tl, roundedTick) || segmentAt(play.tl, roundedTick - 1);
    if (!sg) return;
    sec = sg.sec;
    local = roundedTick - sg.start;
    if (local >= sectionTicks(sec)) local -= stT(t);
  }
  const s = (local / stT(t)) % stepsIn(t, sec);
  const stepTime = e.time + (roundedTick - e.tick) * tickDur();
  snapshot();
  const notes = (sec.notes[t.id] ||= {});
  const existing = notes[s];
  notes[s] = t.kind === 'drum'
    ? { vel: data.vel }
    : { deg: data.deg, len: existing?.len || 1, vel: data.vel };
  recMarks.set(notes[s], stepTime);
  scheduleSave();
  if (sec === curSec()) paintRow(ti);
}

function drumPad(idx, accent) {
  const drums = song.tracks.map((t, ti) => [t, ti]).filter(([t]) => t.kind === 'drum');
  const pick = drums[idx];
  if (!pick) return;
  const [t, ti] = pick;
  const note = { vel: accent ? 1 : 0.8 };
  audition(t, note);
  if (play.on && play.recording) recordHit(ti, note);
}

function toggleRecord() {
  play.recording = !play.recording;
  updateTransport();
  if (play.recording) say(play.on ? 'Recording' : 'Record armed. Press Space to start.');
  else say('Record off');
}

// ---------- reading and previews ----------
function readBar() {
  const t = song.tracks[cursor.ti];
  const spb = stepsPerBar(t);
  const start = Math.floor(cursor.step / spb) * spb;
  const items = [];
  for (let i = start; i < Math.min(start + spb, steps(t)); i++) {
    const n = t.notes[i];
    if (!n) continue;
    let txt = T.posShort(t.res, T.stepPosition(song, t.res, i));
    if (t.kind !== 'drum') txt += ' ' + noteSpeech(t, n);
    if (n.vel >= 0.95) txt += ' accent';
    else if (t.kind === 'drum' && n.vel < 0.6) txt += ' soft';
    items.push(txt);
  }
  say(`${t.name}, bar ${Math.floor(start / spb) + 1}: ${items.length ? items.join('; ') : 'empty'}`);
}

function previewBar() {
  if (play.on) return say('Stop playback first');
  ensureAudio();
  const t = song.tracks[cursor.ti];
  const spb = stepsPerBar(t);
  const start = Math.floor(cursor.step / spb) * spb;
  const ctx = liveCtx();
  const t0 = audio.ac.currentTime + 0.05;
  for (let i = start; i < Math.min(start + spb, steps(t)); i++) {
    const n = t.notes[i];
    if (n) trigger(ctx, t, n, t0 + (i - start) * stepDur(t) + swingOffset(t, i));
  }
}

function statusText() {
  const si = sigInfo();
  let ts = `${si.beats} ${si.unit} time`;
  if (si.unit === 8 && T.TIME_SIGS[song.timeSig].groupings.length > 1) ts += `, grouped ${song.grouping.join(' ')}`;
  const sec = curSec();
  const len = songLengthText();
  let state = play.on ? (play.mode === 'song' ? 'Playing song' : 'Looping section') : 'Stopped';
  if (play.on && play.mode === 'song') {
    const sg = segmentAt(play.tl, Math.max(0, play.lastTick));
    if (sg) state += `, ${sg.sec.name}, song bar ${Math.floor(play.lastTick / T.barTicks(song)) + 1} of ${len.bars}`;
  }
  const parts = [
    state,
    play.recording ? 'recording' : '',
    `${song.tempo} BPM`,
    ts,
    `${T.NOTE_SPEECH[song.root]} ${T.SCALES[song.scale].name.toLowerCase()}`,
    `editing ${sec.name}, ${sec.bars} ${sec.bars === 1 ? 'bar' : 'bars'}`,
    `song ${len.bars} bars, ${len.time}`,
    song.swing ? `swing ${song.swing} percent` : '',
    song.metronome ? 'metronome on' : '',
  ];
  return parts.filter(Boolean).join(', ');
}
function trackInfo() {
  const t = song.tracks[cursor.ti];
  const inst = t.kind === 'drum' ? DRUMS[t.instrument] : MELODIC[t.instrument].name;
  const kind = { drum: 'drum track', melody: 'melody track', chords: 'chord track' }[t.kind];
  const res = T.resolutionsFor(sigInfo().unit).find((r) => r.res === t.res)?.name.toLowerCase();
  const len = t.length ? `loops every ${t.length} steps` : 'loops with the section';
  const parts = [`${t.name}: ${inst}, ${kind}`, res, len, `volume ${Math.round(t.volume * 100)} percent`, t.mute ? 'muted' : '', t.solo ? 'solo' : ''];
  if (t.kind === 'melody') parts.push(`entry octave ${t.octave + (entryOct[t.id] || 0)}`);
  return parts.filter(Boolean).join(', ');
}

function copyBar() {
  const t = song.tracks[cursor.ti];
  const spb = stepsPerBar(t);
  const start = Math.floor(cursor.step / spb) * spb;
  const notes = [];
  for (let i = start; i < start + spb; i++) if (t.notes[i]) notes.push([(i - start) * stT(t), { ...t.notes[i] }, stT(t)]);
  clipboard = { kind: t.kind, notes };
  say(`Copied bar ${start / spb + 1}, ${notes.length} ${notes.length === 1 ? 'note' : 'notes'}`);
}
function pasteBar() {
  const t = song.tracks[cursor.ti];
  if (!clipboard) return say('Nothing copied');
  if ((clipboard.kind === 'drum') !== (t.kind === 'drum')) return say('Can only paste drums into drum tracks');
  const spb = stepsPerBar(t);
  const start = Math.floor(cursor.step / spb) * spb;
  edit(() => {
    for (let i = start; i < start + spb; i++) delete t.notes[i];
    for (const [relTick, n, srcSt] of clipboard.notes) {
      const s = start + Math.round(relTick / stT(t));
      if (s < start + spb && s < steps(t)) {
        const copy = { ...n };
        if (copy.len) copy.len = Math.max(1, Math.round((copy.len * srcSt) / stT(t)));
        t.notes[s] = copy;
      }
    }
  }, cursor.ti);
  say(`Pasted into bar ${start / spb + 1}`);
}

// ---------- keyboard ----------
grid.addEventListener('keydown', (e) => {
  const t = song.tracks[cursor.ti];
  if (!t || e.altKey) return;
  const k = e.key;
  const lower = k.length === 1 ? k.toLowerCase() : k;
  const ctrl = e.ctrlKey || e.metaKey;
  const s = cursor.step;
  let handled = true;

  if (ctrl && lower === 'z' && !e.shiftKey) doUndo();
  else if (ctrl && (lower === 'y' || (lower === 'z' && e.shiftKey))) doRedo();
  else if (ctrl && lower === 'c') copyBar();
  else if (ctrl && lower === 'v') pasteBar();
  else if (k === 'ArrowRight') moveTo(cursor.ti, ctrl ? jumpBeat(t, s, 1) : s + 1, ctrl ? 'jump' : 'step');
  else if (k === 'ArrowLeft') moveTo(cursor.ti, ctrl ? jumpBeat(t, s, -1) : s - 1, ctrl ? 'jump' : 'step');
  else if (k === 'ArrowUp' && e.shiftKey) shiftPitch(1, ctrl);
  else if (k === 'ArrowDown' && e.shiftKey) shiftPitch(-1, ctrl);
  else if (k === 'ArrowUp') moveTrack(-1);
  else if (k === 'ArrowDown') moveTrack(1);
  else if (k === 'PageDown' && e.shiftKey) gotoSection(1);
  else if (k === 'PageUp' && e.shiftKey) gotoSection(-1);
  else if (k === 'PageDown') moveTo(cursor.ti, s + stepsPerBar(t) < steps(t) ? s + stepsPerBar(t) : steps(t), 'jump');
  else if (k === 'PageUp') moveTo(cursor.ti, s - stepsPerBar(t) >= 0 ? s - stepsPerBar(t) : -1, 'jump');
  else if (k === 'Home') moveTo(cursor.ti, ctrl ? 0 : Math.floor(s / stepsPerBar(t)) * stepsPerBar(t), 'jump');
  else if (k === 'End') moveTo(cursor.ti, ctrl ? steps(t) - 1 : Math.min(steps(t), (Math.floor(s / stepsPerBar(t)) + 1) * stepsPerBar(t)) - 1, 'jump');
  else if (k === 'Enter') toggleStep(cursor.ti, s, e.shiftKey);
  else if (k === 'Delete' || k === 'Backspace') clearStep();
  else if (k === ' ' && e.shiftKey) { if (play.on) togglePlay(); else { startPlayback('song', 0); say('Playing song'); } }
  else if (k === ' ') togglePlay();
  else if (k === 'Escape') { if (play.on) togglePlay(); else handled = false; }
  else if (ctrl) handled = false;
  else if (LETTERS.includes(lower)) writeDegree(LETTERS.indexOf(lower), e.shiftKey);
  else if (/^[1-9]$/.test(k) && t.kind !== 'drum') writeDegree(parseInt(k, 10) - 1, false);
  else if (lower === 'z' || lower === 'x') {
    if (t.kind !== 'melody') return say('Octave entry is for melody tracks');
    const v = Math.max(-3, Math.min(3, (entryOct[t.id] || 0) + (lower === 'x' ? 1 : -1)));
    entryOct[t.id] = v;
    say(`Entry octave ${t.octave + v}`);
  }
  else if (k === '[' || k === '{') changeLength(-1);
  else if (k === ']' || k === '}') changeLength(1);
  else if (lower === 'b') readBar();
  else if (lower === 'p') previewBar();
  else if (lower === 't') say(statusText());
  else if (lower === 'i') say(trackInfo());
  else if (lower === 'm') { edit(() => { t.mute = !t.mute; }, cursor.ti); renderTrackSettings(); say(t.mute ? `${t.name} muted` : `${t.name} unmuted`); }
  else if (lower === 'o') { edit(() => { t.solo = !t.solo; }, cursor.ti); renderTrackSettings(); say(t.solo ? `${t.name} solo` : `${t.name} solo off`); }
  else if (lower === 'c') { song.metronome = !song.metronome; scheduleSave(); updateTransport(); say(song.metronome ? 'Metronome on' : 'Metronome off'); }
  else if (lower === 'r') toggleRecord();
  else if (k === ',' || k === '<' || k === '.' || k === '>') {
    const step = e.shiftKey ? 5 : 1;
    const dir = k === '.' || k === '>' ? 1 : -1;
    setTempo(song.tempo + dir * step);
    say(`${song.tempo} BPM`);
  }
  else handled = false;

  if (handled) { e.preventDefault(); e.stopPropagation(); }
});

// ---------- transport controls ----------
function setTempo(v) {
  const n = Math.round(Math.min(240, Math.max(40, Number(v) || song.tempo)));
  song.tempo = n;
  scheduleSave();
  updateTransport();
}
function updateTransport() {
  $('play').textContent = play.on ? 'Stop' : 'Play';
  $('record').setAttribute('aria-pressed', String(play.recording));
  $('record').classList.toggle('armed', play.recording);
  if (document.activeElement !== $('tempo')) $('tempo').value = song.tempo;
  $('swing').value = song.swing;
  $('swing').setAttribute('aria-valuetext', `${song.swing} percent`);
  $('metronome').checked = song.metronome;
  $('countin').checked = song.countIn;
}
$('play').addEventListener('click', () => togglePlay());
$('record').addEventListener('click', toggleRecord);
$('tempo').addEventListener('change', (e) => { setTempo(e.target.value); e.target.value = song.tempo; });
$('swing').addEventListener('input', (e) => { song.swing = +e.target.value; scheduleSave(); e.target.setAttribute('aria-valuetext', `${song.swing} percent`); });
$('metronome').addEventListener('change', (e) => { song.metronome = e.target.checked; scheduleSave(); });
$('countin').addEventListener('change', (e) => { song.countIn = e.target.checked; scheduleSave(); });
let taps = [];
$('tap').addEventListener('click', () => {
  const now = performance.now();
  if (taps.length && now - taps[taps.length - 1] > 2000) taps = [];
  taps.push(now);
  if (taps.length > 5) taps.shift();
  if (taps.length >= 2) {
    const gaps = taps.slice(1).map((x, i) => x - taps[i]);
    setTempo(60000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length));
    say(`${song.tempo}`);
  } else say('Keep tapping');
});

// ---------- song settings ----------
function fillSelect(sel, options, value) {
  sel.innerHTML = '';
  for (const o of options) {
    if (o.group) {
      const g = document.createElement('optgroup');
      g.label = o.group;
      for (const c of o.items) g.append(new Option(c.label, c.value));
      sel.append(g);
    } else sel.append(new Option(o.label, o.value));
  }
  sel.value = String(value);
}
function renderSongSettings() {
  fillSelect($('timesig'), Object.keys(T.TIME_SIGS).map((k) => ({ label: k, value: k })), song.timeSig);
  const gs = T.TIME_SIGS[song.timeSig].groupings;
  $('grouping-wrap').hidden = gs.length < 2;
  fillSelect($('grouping'), gs.map((g) => ({ label: g.join(' + '), value: g.join(',') })), song.grouping.join(','));
  fillSelect($('root'), T.NOTE_SPEECH.map((n, i) => ({ label: n, value: i })), song.root);
  fillSelect($('scale'), Object.entries(T.SCALES).map(([k, v]) => ({ label: v.name, value: k })), song.scale);
  fillSelect($('kit'), Object.entries(KITS).map(([k, v]) => ({ label: v.name, value: k })), song.kit);
  $('swingunit').value = song.swingUnit;
  $('song-name').value = song.name;
}

function remapTimeSig(newSig) {
  const oldS = T.sig(song), newS = T.TIME_SIGS[newSig];
  const oldBT = oldS.beats * TPU, newBT = newS.beats * TPU;
  const scale = newS.unit / oldS.unit;
  for (const t of song.tracks) {
    const oldSt = TPU / t.res;
    let newRes = t.res;
    if (scale === 2) newRes = { 1: 1, 2: 1, 4: 2, 3: 3, 6: 3 }[t.res] || 1;
    if (scale === 0.5) newRes = { 1: 2, 2: 4, 3: 6 }[t.res] || 4;
    const newSt = TPU / newRes;
    for (const sec of song.sections) {
      const nn = {};
      for (const [k, v] of Object.entries(sec.notes[t.id] || {})) {
        const tick = +k * oldSt;
        const within = (tick % oldBT) * scale;
        if (within >= newBT) continue;
        const ns = Math.round((Math.floor(tick / oldBT) * newBT + within) / newSt);
        if (nn[ns]) continue;
        nn[ns] = { ...v };
        if (v.len) nn[ns].len = Math.max(1, Math.round((v.len * oldSt * scale) / newSt));
      }
      sec.notes[t.id] = nn;
    }
    t.res = newRes;
    t.length = null;
    if (t.kind === 'chords' && newS.unit === 8 && t.arpRes > 2) t.arpRes = 2;
  }
  song.timeSig = newSig;
  song.grouping = newS.groupings[0];
}

$('timesig').addEventListener('change', (e) => { edit(() => remapTimeSig(e.target.value)); say(statusText()); });
$('grouping').addEventListener('change', (e) => { edit(() => { song.grouping = e.target.value.split(',').map(Number); }); });
$('root').addEventListener('change', (e) => { edit(() => { song.root = +e.target.value; }); });
$('scale').addEventListener('change', (e) => { edit(() => { song.scale = e.target.value; }); });
$('kit').addEventListener('change', (e) => { edit(() => { song.kit = e.target.value; }, null); scheduleSave(); });
$('swingunit').addEventListener('change', (e) => { song.swingUnit = e.target.value; scheduleSave(); });
function setSectionBars(nb) {
  const sec = curSec();
  const ob = sec.bars;
  if (nb === ob) return;
  edit(() => {
    if (nb > ob) {
      for (const t of song.tracks) {
        if (t.length) continue;
        const oldN = ob * stepsPerBar(t), newN = nb * stepsPerBar(t);
        const hidden = Object.keys(t.notes).some((k) => +k >= oldN && +k < newN);
        if (hidden) continue;
        for (let i = oldN; i < newN; i++) {
          const src = t.notes[i % oldN];
          if (src) t.notes[i] = { ...src, ...(src.len ? { len: Math.min(src.len, newN - i) } : {}) };
        }
      }
    }
    sec.bars = nb;
  });
  say(nb > ob ? `${sec.name} is now ${nb} bars. Existing bars repeated into the new ones.` : `${sec.name} is now ${nb} ${nb === 1 ? 'bar' : 'bars'}`);
}

// ---------- selected track settings ----------
function field(labelText, control) {
  const l = document.createElement('label');
  l.append(labelText + ' ', control);
  return l;
}
function selectEl(options, value, onChange) {
  const s = document.createElement('select');
  fillSelect(s, options, value);
  s.addEventListener('change', () => onChange(s.value));
  return s;
}
function rangeEl(min, max, value, valueText, onInput) {
  const r = document.createElement('input');
  r.type = 'range'; r.min = min; r.max = max; r.step = 5; r.value = value;
  r.setAttribute('aria-valuetext', valueText(value));
  r.addEventListener('input', () => { onInput(+r.value); r.setAttribute('aria-valuetext', valueText(+r.value)); scheduleSave(); });
  r.addEventListener('change', () => paintRow(cursor.ti));
  return r;
}
function checkEl(text, checked, onChange) {
  const l = document.createElement('label');
  const c = document.createElement('input');
  c.type = 'checkbox'; c.checked = checked;
  c.addEventListener('change', () => onChange(c.checked));
  l.append(c, ' ' + text);
  return l;
}
function buttonEl(text, onClick) {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}
function instrumentOptions(kind) {
  if (kind === 'drum') return Object.entries(DRUMS).map(([k, v]) => ({ label: v, value: k }));
  const fams = {};
  for (const [k, v] of Object.entries(MELODIC)) (fams[v.family] ||= []).push({ label: v.name, value: k });
  return Object.entries(fams).map(([group, items]) => ({ group, items }));
}

function changeRes(t, newRes) {
  const oldSt = stT(t), newSt = TPU / newRes;
  for (const sec of song.sections) {
    const nn = {};
    for (const [k, v] of Object.entries(sec.notes[t.id] || {})) {
      const ns = Math.round((+k * oldSt) / newSt);
      if (nn[ns]) continue;
      nn[ns] = { ...v };
      if (v.len) nn[ns].len = Math.max(1, Math.round((v.len * oldSt) / newSt));
    }
    sec.notes[t.id] = nn;
  }
  if (t.length) t.length = Math.max(1, Math.round((t.length * oldSt) / newSt));
  t.res = newRes;
}

function fillProgression(t, text) {
  const degs = T.parseProgression(text);
  if (!degs.length) return say('No chord numbers found. Try 1 5 6 4.');
  const spb = stepsPerBar(t), total = steps(t), bars = Math.ceil(total / spb);
  edit(() => {
    t.notes = {};
    if (degs.length <= bars) {
      for (let b = 0; b < bars; b++) t.notes[b * spb] = { deg: degs[b % degs.length], len: Math.min(spb, total - b * spb), vel: 0.75 };
    } else {
      const len = Math.max(1, Math.floor(total / degs.length));
      degs.forEach((d, i) => { if (i * len < total) t.notes[i * len] = { deg: d, len, vel: 0.75 }; });
    }
  }, song.tracks.indexOf(t));
  say(`Filled: ${degs.map((d) => T.chordName(song, d, t.sevenths)).join(', ')}`);
}

function renderTrackSettings() {
  const box = $('track-settings');
  box.innerHTML = '';
  const t = song.tracks[cursor.ti];
  if (!t) { box.textContent = 'No tracks yet. Add one below.'; return; }
  const ti = cursor.ti;
  const repaint = () => paintRow(ti);

  const name = document.createElement('input');
  name.type = 'text'; name.value = t.name; name.autocomplete = 'off';
  name.addEventListener('change', () => { edit(() => { t.name = name.value.trim() || t.name; }, ti); renderPads(); });
  box.append(field('Track name', name));

  box.append(field('Instrument', selectEl(instrumentOptions(t.kind), t.instrument, (v) => {
    const oldName = t.kind === 'drum' ? DRUMS[t.instrument] : MELODIC[t.instrument].name;
    edit(() => {
      if (t.name === oldName) t.name = t.kind === 'drum' ? DRUMS[v] : MELODIC[v].name;
      t.instrument = v;
      if (t.kind !== 'drum') t.octave = MELODIC[v].octave;
    }, ti);
    renderPads();
    audition(t, t.kind === 'drum' ? { vel: 0.8 } : { deg: 0, len: t.kind === 'chords' ? stepsPerBar(t) : 2, vel: 0.8 });
  })));

  box.append(field('Rhythm', selectEl(T.resolutionsFor(sigInfo().unit).map((r) => ({ label: r.name, value: r.res })), t.res, (v) => {
    edit(() => changeRes(t, +v));
  })));

  const lenOpts = [{ label: 'Same as section', value: '' }];
  for (let n = 2; n <= 32; n++) lenOpts.push({ label: `${n} steps`, value: n });
  box.append(field('Loop length', selectEl(lenOpts, t.length || '', (v) => { edit(() => { t.length = v ? +v : null; }); })));

  if (t.kind !== 'drum') {
    box.append(field('Octave', selectEl([1, 2, 3, 4, 5, 6].map((o) => ({ label: String(o), value: o })), t.octave, (v) => {
      edit(() => { t.octave = +v; }, ti);
      renderPads();
    })));
  }
  if (t.kind === 'chords') {
    box.append(field('Chord style', selectEl([
      { label: 'Held chords', value: 'block' }, { label: 'Strummed', value: 'strum' }, { label: 'Short stabs', value: 'stab' },
      { label: 'Arpeggio up', value: 'arpUp' }, { label: 'Arpeggio down', value: 'arpDown' }, { label: 'Arpeggio up and down', value: 'arpUpDown' },
    ], t.style, (v) => { edit(() => { t.style = v; }, null); scheduleSave(); })));
    box.append(field('Arpeggio speed', selectEl(T.resolutionsFor(sigInfo().unit).map((r) => ({ label: r.name, value: r.res })), t.arpRes, (v) => {
      edit(() => { t.arpRes = +v; }, null);
    })));
    box.append(checkEl('Add sevenths', t.sevenths, (v) => { edit(() => { t.sevenths = v; }, ti); }));
    const prog = document.createElement('input');
    prog.type = 'text'; prog.autocomplete = 'off'; prog.placeholder = '1 5 6 4';
    box.append(field('Progression', prog));
    box.append(buttonEl('Fill progression', () => fillProgression(t, prog.value)));
    prog.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); fillProgression(t, prog.value); } });
  }

  box.append(field('Volume', rangeEl(0, 100, Math.round(t.volume * 100), (v) => `${v} percent`, (v) => { t.volume = v / 100; })));
  box.append(field('Pan', rangeEl(-100, 100, Math.round(t.pan * 100), (v) => (v === 0 ? 'center' : v < 0 ? `left ${-v}` : `right ${v}`), (v) => { t.pan = v / 100; })));
  box.append(field('Reverb', rangeEl(0, 100, Math.round(t.reverb * 100), (v) => `${v} percent`, (v) => { t.reverb = v / 100; })));
  box.append(checkEl('Mute', t.mute, (v) => edit(() => { t.mute = v; }, ti)));
  box.append(checkEl('Solo', t.solo, (v) => edit(() => { t.solo = v; }, ti)));

  const actions = document.createElement('div');
  actions.className = 'actions';
  actions.append(
    buttonEl('Move track up', () => {
      if (ti === 0) return say('Already first');
      edit(() => { [song.tracks[ti - 1], song.tracks[ti]] = [song.tracks[ti], song.tracks[ti - 1]]; cursor.ti = ti - 1; });
      say('Moved up');
    }),
    buttonEl('Move track down', () => {
      if (ti >= song.tracks.length - 1) return say('Already last');
      edit(() => { [song.tracks[ti + 1], song.tracks[ti]] = [song.tracks[ti], song.tracks[ti + 1]]; cursor.ti = ti + 1; });
      say('Moved down');
    }),
    buttonEl('Duplicate track', () => {
      edit(() => {
        const c = attachTrack(JSON.parse(JSON.stringify(t)));
        c.id = uid(); c.name = `${t.name} copy`;
        for (const sec of song.sections) if (sec.notes[t.id]) sec.notes[c.id] = JSON.parse(JSON.stringify(sec.notes[t.id]));
        song.tracks.splice(ti + 1, 0, c);
      });
      say('Duplicated');
    }),
    buttonEl('Clear track in this section', () => { edit(() => { t.notes = {}; }, ti); say(`${t.name} cleared in ${curSec().name}`); }),
    buttonEl('Delete track', () => {
      edit(() => {
        song.tracks.splice(ti, 1);
        for (const sec of song.sections) delete sec.notes[t.id];
        for (const e of song.arrangement) e.mute = e.mute.filter((id) => id !== t.id);
      });
      say(`${t.name} deleted. Undo with Control Z in the pattern.`);
    }),
  );
  box.append(actions);
}

// ---------- pads (touch and mouse friendly) ----------
function padButton(label, onPlay) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'pad';
  b.textContent = label;
  let lastPointer = 0;
  b.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse' && e.button !== 0) return; lastPointer = performance.now(); onPlay(); });
  b.addEventListener('click', () => { if (performance.now() - lastPointer > 600) onPlay(); });
  return b;
}
function renderPads() {
  const box = $('pads');
  box.innerHTML = '';
  const drums = song.tracks.map((t, ti) => [t, ti]).filter(([t]) => t.kind === 'drum');
  if (drums.length) {
    const h = document.createElement('h3'); h.textContent = 'Drums';
    const g = document.createElement('div'); g.className = 'pad-group';
    drums.forEach(([t, ti]) => g.append(padButton(t.name, () => {
      const note = { vel: 0.8 };
      audition(t, note);
      if (play.on && play.recording) recordHit(ti, note);
    })));
    box.append(h, g);
  }
  const t = song.tracks[cursor.ti];
  if (t && t.kind !== 'drum') {
    const h = document.createElement('h3');
    h.textContent = t.kind === 'melody' ? `Notes for ${t.name}` : `Chords for ${t.name}`;
    const g = document.createElement('div'); g.className = 'pad-group';
    const count = t.kind === 'melody' ? scaleLen() + 1 : 7;
    for (let d = 0; d < count; d++) {
      const label = t.kind === 'melody'
        ? T.midiSpeech(T.degreeToMidi(song, d, t.octave))
        : `${d + 1}, ${T.chordName(song, d, t.sevenths)}`;
      g.append(padButton(label, () => {
        const note = { deg: d, len: t.kind === 'chords' ? stepsPerBar(t) : 2, vel: 0.8 };
        audition(t, note);
        lastDeg[t.id] = d;
        if (play.on && play.recording) recordHit(cursor.ti, { ...note, len: 1 });
      }));
    }
    box.append(h, g);
  }  renderStepEditor();
}

// ---------- add track ----------
function renderAddInst() {
  const kind = $('add-kind').value;
  fillSelect($('add-inst'), instrumentOptions(kind), kind === 'drum' ? 'cowbell' : kind === 'melody' ? 'lead' : 'pad');
}
$('add-kind').addEventListener('change', renderAddInst);
$('add-track').addEventListener('click', () => {
  const kind = $('add-kind').value, inst = $('add-inst').value;
  const t = attachTrack(newTrack(kind, inst, song));
  t.name = kind === 'drum' ? DRUMS[inst] : MELODIC[inst].name;
  const at = song.tracks.length ? cursor.ti + 1 : 0;
  edit(() => { song.tracks.splice(at, 0, t); cursor.ti = at; cursor.step = 0; });
  say(`Added ${t.name} track`);
});

// ---------- cursor without the grid, and the step editor (touch friendly) ----------
function markSel() {
  for (const el of grid.querySelectorAll('.cell.sel')) el.classList.remove('sel');
  cellEl(cursor.ti, cursor.step)?.classList.add('sel');
}
function onCursorChange(trackChanged) {
  markSel();
  if (trackChanged) {
    renderTrackSettings();
    renderPads();
    renderStepEditor();
    if (view.tracks === 'one') renderWindowInfo();
  } else updateStepStatus();
}
function setCursor(ti, s) {
  const changed = ti !== cursor.ti;
  const old = cellEl(cursor.ti, cursor.step);
  if (old) old.tabIndex = -1;
  cursor.ti = ti;
  cursor.step = s;
  let el = cellEl(ti, s);
  if (!el || changed) { renderGrid(false); el = cellEl(ti, s); }
  if (el) { el.tabIndex = 0; el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  const label = contextLabel(ti, s, 'step');
  const pos = T.stepPosition(song, song.tracks[ti].res, s);
  prevFocus = { ti, bar: pos.bar, beat: pos.beat };
  onCursorChange(changed);
  return label;
}
function stepMove(dir) {
  const t = song.tracks[cursor.ti];
  const s = cursor.step + dir;
  if (s < 0) return say('Start of section');
  if (s >= steps(t)) return say('End of section');
  say(setCursor(cursor.ti, s));
}
function noteMove(dir) {
  const t = song.tracks[cursor.ti];
  const keys = Object.keys(t.notes).map(Number).filter((k) => k < steps(t)).sort((a, b) => a - b);
  const s = dir > 0 ? keys.find((k) => k > cursor.step) : keys.reverse().find((k) => k < cursor.step);
  if (s === undefined) return say(dir > 0 ? 'No more notes after this' : 'No notes before this');
  say(setCursor(cursor.ti, s));
}
function trackMove(dir) {
  const ti = cursor.ti + dir;
  if (ti < 0) return say('First track');
  if (ti >= song.tracks.length) return say('Last track');
  const tick = cursor.step * stT(song.tracks[cursor.ti]);
  const nt = song.tracks[ti];
  prevFocus = null;
  say(setCursor(ti, Math.min(Math.floor(tick / stT(nt)), steps(nt) - 1)));
}
function setNoteHere(deg) {
  const ti = cursor.ti, s = cursor.step;
  const t = song.tracks[ti];
  const existing = t.notes[s];
  lastDeg[t.id] = deg;
  edit(() => { t.notes[s] = { deg, len: existing?.len || defaultLen(t, s), vel: existing?.vel || 0.8 }; }, ti);
  audition(t, t.notes[s]);
  say(noteSpeech(t, t.notes[s]));
}
function updateStepStatus() {
  const t = song.tracks[cursor.ti];
  $('step-status').textContent = t ? fullLabel(t, cursor.step) : '';
}
function renderNoteButtons(box) {
  const t = song.tracks[cursor.ti];
  box.innerHTML = '';
  if (t.kind === 'melody') {
    const off = (entryOct[t.id] || 0) * scaleLen();
    for (let d = 0; d <= scaleLen(); d++) {
      box.append(buttonEl(T.midiSpeech(T.degreeToMidi(song, d + off, t.octave)), () => setNoteHere(d + off)));
    }
  } else {
    for (let d = 0; d < 7; d++) box.append(buttonEl(`${d + 1}, ${T.chordName(song, d, t.sevenths)}`, () => setNoteHere(d)));
  }
}
function renderStepEditor() {
  const box = $('step-editor');
  box.innerHTML = '';
  const t = song.tracks[cursor.ti];
  if (!t) return;
  updateStepStatus();
  const row = (...els) => { const d = document.createElement('div'); d.className = 'actions'; d.append(...els); return d; };
  box.append(row(
    buttonEl('Previous step', () => stepMove(-1)),
    buttonEl('Next step', () => stepMove(1)),
    buttonEl('Previous note', () => noteMove(-1)),
    buttonEl('Next note', () => noteMove(1)),
  ));
  if (t.kind === 'drum') {
    box.append(row(
      buttonEl('Turn on or off', () => toggleStep(cursor.ti, cursor.step, false)),
      buttonEl('Accent', () => toggleStep(cursor.ti, cursor.step, true)),
    ));
    return;
  }
  const h = document.createElement('h3');
  h.textContent = t.kind === 'melody' ? 'Set the note' : 'Set the chord';
  const notes = document.createElement('div');
  notes.className = 'actions notes';
  renderNoteButtons(notes);
  box.append(h);
  if (t.kind === 'melody') {
    const lo = Math.max(1, t.octave - 3), opts = [];
    for (let o = lo; o <= Math.min(7, t.octave + 3); o++) opts.push({ label: `Octave ${o}`, value: o - t.octave });
    box.append(field('Note buttons', selectEl(opts, entryOct[t.id] || 0, (v) => { entryOct[t.id] = +v; renderNoteButtons(notes); })));
  }
  box.append(notes);
  box.append(row(
    ...(t.kind === 'melody' ? [
      buttonEl('Higher', () => shiftPitch(1, false)),
      buttonEl('Lower', () => shiftPitch(-1, false)),
      buttonEl('Octave up', () => shiftPitch(1, true)),
      buttonEl('Octave down', () => shiftPitch(-1, true)),
    ] : []),
    buttonEl('Longer', () => changeLength(1)),
    buttonEl('Shorter', () => changeLength(-1)),
    buttonEl('Accent', () => {
      const n = t.notes[cursor.step];
      if (!n) return say('No note here');
      edit(() => { n.vel = n.vel >= 0.95 ? 0.8 : 1; }, cursor.ti);
      say(n.vel >= 0.95 ? 'Accent' : 'Accent off');
    }),
    buttonEl('Clear', () => clearStep()),
  ));
}

$('view-tracks').addEventListener('change', (e) => { view.tracks = e.target.value; saveView(); renderGrid(false); renderWindowInfo(); });
$('view-bars').addEventListener('change', (e) => { view.bars = +e.target.value; view.startBar = 0; saveView(); renderGrid(false); });
$('prev-track').addEventListener('click', () => trackMove(-1));
$('next-track').addEventListener('click', () => trackMove(1));

// ---------- sections and arrangement ----------
const BAR_CHOICES = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64];
const barsWord = (n) => `${n} ${n === 1 ? 'bar' : 'bars'}`;
const timesWord = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
const shiftWord = (n) => (n === 0 ? 'no key shift' : `key ${n > 0 ? 'up' : 'down'} ${Math.abs(n)} ${Math.abs(n) === 1 ? 'semitone' : 'semitones'}`);
const sectionOptions = () => song.sections.map((x) => ({ label: `${x.name}, ${barsWord(x.bars)}`, value: x.id }));

function defaultPlayMode() {
  $('playmode').value = buildTimeline().segs.length > 1 ? 'song' : 'section';
}

function renderSections() {
  const sec = curSec();
  fillSelect($('section-select'), sectionOptions(), sec.id);
  $('section-name').value = sec.name;
  const opts = BAR_CHOICES.includes(sec.bars) ? BAR_CHOICES : [...BAR_CHOICES, sec.bars].sort((a, b) => a - b);
  fillSelect($('bars'), opts.map((b) => ({ label: barsWord(b), value: b })), sec.bars);
}

function switchSection(id) {
  if (id === song.current) return;
  song.current = id;
  view.startBar = 0;
  cursor.step = 0;
  prevFocus = null;
  scheduleSave();
  clearHeads();
  renderGrid(false);
  renderSections();
  renderPads();
}

function gotoSection(dir) {
  const i = song.sections.indexOf(curSec()) + dir;
  if (i < 0) return say('First section');
  if (i >= song.sections.length) return say('Last section');
  const sec = song.sections[i];
  switchSection(sec.id);
  focusCell(cursor.ti, 0, 'jump', `${sec.name}, ${barsWord(sec.bars)}`);
}

function renderArrangement(withSettings = true) {
  const ol = $('arrangement');
  ol.innerHTML = '';
  selEntry = Math.min(Math.max(0, selEntry), song.arrangement.length - 1);
  let bar = 1;
  song.arrangement.forEach((e, i) => {
    const sec = secById(e.section);
    const total = sec.bars * e.repeats;
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'entry';
    b.dataset.i = i;
    const name = document.createElement('span');
    name.textContent = sec.name + (e.repeats > 1 ? ` ×${e.repeats}` : '');
    const meta = document.createElement('span');
    meta.className = 'meta';
    meta.textContent = `bars ${bar}–${bar + total - 1}` + (e.transpose ? ` · ${e.transpose > 0 ? '+' : ''}${e.transpose}` : '') + (e.mute.length ? ` · ${e.mute.length} muted` : '');
    b.append(name, meta);
    const extras = [];
    if (e.transpose) extras.push(shiftWord(e.transpose));
    if (e.mute.length) extras.push(`${e.mute.length} ${e.mute.length === 1 ? 'track' : 'tracks'} muted`);
    b.setAttribute('aria-label', `${i + 1}: ${sec.name}, ${timesWord(e.repeats)}, bars ${bar} to ${bar + total - 1}${extras.length ? ', ' + extras.join(', ') : ''}`);
    if (i === selEntry) b.setAttribute('aria-current', 'true');
    b.addEventListener('click', () => selectEntry(i));
    li.append(b);
    ol.append(li);
    bar += total;
  });
  const len = songLengthText();
  $('song-summary').textContent = `${song.arrangement.length} ${song.arrangement.length === 1 ? 'entry' : 'entries'}, ${len.bars} bars, ${len.time}.`;
  if (withSettings) renderEntrySettings();
  else updateEntryHeading();
}

function selectEntry(i, speak = true) {
  selEntry = i;
  for (const b of $('arrangement').querySelectorAll('.entry')) {
    if (+b.dataset.i === i) b.setAttribute('aria-current', 'true');
    else b.removeAttribute('aria-current');
  }
  renderEntrySettings();
  if (speak) say(`Entry ${i + 1} selected`);
}
function focusEntry(i) {
  $('arrangement').querySelector(`.entry[data-i="${i}"]`)?.focus();
}

$('arrangement').addEventListener('keydown', (ev) => {
  const b = ev.target.closest('.entry');
  if (!b) return;
  const i = +b.dataset.i;
  const ctrl = ev.ctrlKey || ev.metaKey;
  if ((ev.key === 'ArrowDown' || ev.key === 'ArrowRight') && !ctrl) { focusEntry(Math.min(i + 1, song.arrangement.length - 1)); ev.preventDefault(); }
  else if ((ev.key === 'ArrowUp' || ev.key === 'ArrowLeft') && !ctrl) { focusEntry(Math.max(i - 1, 0)); ev.preventDefault(); }
  else if (ctrl && (ev.key === 'ArrowUp' || ev.key === 'ArrowDown')) { moveEntry(i, ev.key === 'ArrowUp' ? -1 : 1, true); ev.preventDefault(); }
  else if (ev.key === 'Delete') { removeEntry(i); ev.preventDefault(); }
});

function moveEntry(i, dir, refocus) {
  const j = i + dir;
  if (j < 0) return say('Already first');
  if (j >= song.arrangement.length) return say('Already last');
  edit(() => { const a = song.arrangement; [a[i], a[j]] = [a[j], a[i]]; selEntry = j; }, 'list');
  if (refocus) focusEntry(j);
  say(`Moved to position ${j + 1}`);
}
function removeEntry(i) {
  if (song.arrangement.length === 1) return say('A song needs at least one entry');
  const name = secById(song.arrangement[i].section).name;
  edit(() => { song.arrangement.splice(i, 1); selEntry = Math.min(i, song.arrangement.length - 1); }, null);
  renderArrangement();
  focusEntry(selEntry);
  say(`Removed ${name} from the song. ${songLengthText().short}`);
}
function addEntry(after, sectionId) {
  const e = { id: uid(), section: sectionId, repeats: 1, transpose: 0, mute: [] };
  edit(() => { song.arrangement.splice(after + 1, 0, e); selEntry = after + 1; }, null);
  renderArrangement();
  focusEntry(selEntry);
  say(`Added ${secById(sectionId).name} at position ${selEntry + 1}`);
}

function updateEntryHeading() {
  const h = $('entry-heading');
  const e = song.arrangement[selEntry];
  if (h && e) h.textContent = `Entry ${selEntry + 1}: ${secById(e.section).name}`;
}

function renderEntrySettings() {
  const box = $('entry-settings');
  box.innerHTML = '';
  const e = song.arrangement[selEntry];
  if (!e) return;
  const idx = () => song.arrangement.indexOf(e);
  const h = document.createElement('h3');
  h.id = 'entry-heading';
  box.append(h);
  updateEntryHeading();

  box.append(field('Section', selectEl(sectionOptions(), e.section, (v) => { edit(() => { e.section = v; }, 'list'); })));
  box.append(field('Plays', selectEl(Array.from({ length: 16 }, (_, i) => ({ label: timesWord(i + 1), value: i + 1 })), e.repeats, (v) => {
    edit(() => { e.repeats = +v; }, 'list');
    say(songLengthText().short);
  })));
  box.append(field('Key shift', selectEl(Array.from({ length: 25 }, (_, i) => i - 12).map((n) => ({ label: n === 0 ? 'None' : `${n > 0 ? 'Up' : 'Down'} ${Math.abs(n)} ${Math.abs(n) === 1 ? 'semitone' : 'semitones'}`, value: n })), e.transpose, (v) => {
    edit(() => { e.transpose = +v; }, 'list');
  })));
  const fs = document.createElement('fieldset');
  const lg = document.createElement('legend');
  lg.textContent = 'Muted in this entry';
  fs.append(lg);
  for (const t of song.tracks) {
    fs.append(checkEl(t.name, e.mute.includes(t.id), (v) => {
      edit(() => { e.mute = v ? [...e.mute, t.id] : e.mute.filter((x) => x !== t.id); }, 'list');
    }));
  }
  box.append(fs);
  const actions = document.createElement('div');
  actions.className = 'actions';
  actions.append(
    buttonEl('Play song from here', () => playFromEntry(idx())),
    buttonEl('Edit this section', () => {
      const sec = secById(e.section);
      switchSection(sec.id);
      focusCell(cursor.ti, 0, 'jump', `Editing ${sec.name}, ${barsWord(sec.bars)}`);
    }),
    buttonEl('Add this section again after', () => addEntry(idx(), e.section)),
    buttonEl('Move earlier', () => moveEntry(idx(), -1, false)),
    buttonEl('Move later', () => moveEntry(idx(), 1, false)),
    buttonEl('Remove from song', () => removeEntry(idx())),
  );
  box.append(actions);
}

$('section-select').addEventListener('change', (ev) => {
  switchSection(ev.target.value);
  const sec = curSec();
  say(`Editing ${sec.name}, ${barsWord(sec.bars)}`);
});
$('section-name').addEventListener('change', (ev) => {
  const sec = curSec();
  const name = ev.target.value.trim();
  if (!name || name === sec.name) return;
  edit(() => { sec.name = name; }, null);
  renderSections();
  renderArrangement(false);
  renderWindowInfo();
  say(`Renamed to ${name}`);
});
$('bars').addEventListener('change', (ev) => setSectionBars(+ev.target.value));

function uniqueName(base) {
  const names = new Set(song.sections.map((x) => x.name));
  if (!names.has(base)) return base;
  for (let n = 2; ; n++) if (!names.has(`${base} ${n}`)) return `${base} ${n}`;
}
$('new-section').addEventListener('click', () => {
  const sec = { id: uid(), name: uniqueName('Section'), bars: curSec().bars, notes: {} };
  edit(() => {
    song.sections.push(sec);
    song.arrangement.push({ id: uid(), section: sec.id, repeats: 1, transpose: 0, mute: [] });
    song.current = sec.id; view.startBar = 0; cursor.step = 0; prevFocus = null;
    selEntry = song.arrangement.length - 1;
  });
  say(`Added ${sec.name}, ${barsWord(sec.bars)}, empty, at the end of the song. Now editing it.`);
});
$('dup-section').addEventListener('click', () => {
  const src = curSec();
  const sec = { id: uid(), name: uniqueName(`${src.name} copy`), bars: src.bars, notes: JSON.parse(JSON.stringify(src.notes)) };
  edit(() => {
    song.sections.splice(song.sections.indexOf(src) + 1, 0, sec);
    song.arrangement.push({ id: uid(), section: sec.id, repeats: 1, transpose: 0, mute: [] });
    song.current = sec.id; view.startBar = 0; cursor.step = 0; prevFocus = null;
    selEntry = song.arrangement.length - 1;
  });
  say(`Made ${sec.name} and added it to the end of the song. Now editing it.`);
});
$('del-section').addEventListener('click', () => {
  if (song.sections.length === 1) return say('A song needs at least one section');
  const sec = curSec();
  const i = song.sections.indexOf(sec);
  edit(() => {
    song.sections.splice(i, 1);
    song.arrangement = song.arrangement.filter((e) => e.section !== sec.id);
    if (!song.arrangement.length) song.arrangement.push({ id: uid(), section: song.sections[0].id, repeats: 1, transpose: 0, mute: [] });
    song.current = song.sections[Math.max(0, i - 1)].id; view.startBar = 0; cursor.step = 0; prevFocus = null;
  });
  say(`Deleted ${sec.name}. Now editing ${curSec().name}. Undo brings it back.`);
});

$('win-prev').addEventListener('click', () => shiftWindow(-1));
$('win-next').addEventListener('click', () => shiftWindow(1));
function shiftWindow(dir) {
  const sec = curSec();
  const start = view.startBar + dir * view.bars;
  if (start < 0 || start >= sec.bars) return say(dir < 0 ? 'Already at the first bars' : 'Already at the last bars');
  view.startBar = start;
  const t = song.tracks[cursor.ti];
  if (t && !t.length) cursor.step = start * stepsPerBar(t);
  renderGrid(false);
  say(`Bars ${start + 1} to ${Math.min(sec.bars, start + view.bars)}`);
}
$('playmode').addEventListener('change', () => { if (play.on) { stopPlayback(); startPlayback(); } });
$('undo').addEventListener('click', () => doUndo());
$('redo').addEventListener('click', () => doRedo());

// ---------- styles ----------
fillSelect($('style'), Object.entries(STYLES).map(([k, v]) => ({ label: v.name, value: k })), 'theme');
$('load-style').addEventListener('click', () => {
  const st = STYLES[$('style').value];
  stopPlayback();
  edit(() => { song = normalize(st.make()); cursor.ti = 0; cursor.step = 0; prevFocus = null; view.startBar = 0; selEntry = 0; });
  defaultPlayMode();
  say(`Loaded ${st.name}. ${statusText()}`);
});

// ---------- projects ----------
function projects() {
  try { return JSON.parse(fetchStored('downbeat.projects') || '{}'); } catch { return {}; }
}
function renderSaved() {
  const p = projects();
  const names = Object.keys(p).sort();
  fillSelect($('saved'), names.length ? names.map((n) => ({ label: n, value: n })) : [{ label: 'No saved songs yet', value: '' }], names[0] || '');
}
$('song-name').addEventListener('change', (e) => { song.name = e.target.value.trim() || 'Untitled'; scheduleSave(); });
$('save').addEventListener('click', () => {
  song.name = $('song-name').value.trim() || song.name || 'Untitled';
  const p = projects();
  p[song.name] = song;
  store('downbeat.projects', JSON.stringify(p));
  renderSaved();
  $('saved').value = song.name;
  say(`Saved ${song.name}`);
});
$('open').addEventListener('click', () => {
  const n = $('saved').value;
  const p = projects();
  if (!n || !p[n]) return say('Nothing to open');
  stopPlayback();
  edit(() => { song = normalize(p[n]); cursor.ti = 0; cursor.step = 0; prevFocus = null; view.startBar = 0; selEntry = 0; });
  defaultPlayMode();
  say(`Opened ${n}`);
});
$('delete-saved').addEventListener('click', () => {
  const n = $('saved').value;
  const p = projects();
  if (!n || !p[n]) return say('Nothing to delete');
  delete p[n];
  store('downbeat.projects', JSON.stringify(p));
  renderSaved();
  say(`Deleted ${n} from this device`);
});

async function deliver(blob, filename) {
  const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isApple && navigator.canShare) {
    const file = new File([blob], filename, { type: blob.type });
    if (navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: filename }); return; } catch (err) { if (err.name === 'AbortError') return; }
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
const fileBase = () => (song.name || 'song').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'song';

$('export-json').addEventListener('click', () => {
  deliver(new Blob([JSON.stringify(song, null, 1)], { type: 'application/json' }), `${fileBase()}.downbeat.json`);
});
$('import-json').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const o = JSON.parse(await f.text());
    if (!o || !Array.isArray(o.tracks)) throw new Error('bad');
    stopPlayback();
    edit(() => { song = normalize(o); cursor.ti = 0; cursor.step = 0; prevFocus = null; view.startBar = 0; selEntry = 0; });
  defaultPlayMode();
    say(`Opened ${song.name}`);
  } catch { say('That file is not a Downbeat project'); }
  e.target.value = '';
});

// what: 'song' renders the arrangement once; a number renders the current section that many times.
async function renderAudio(what, onProgress) {
  const sr = 44100;
  const tl = buildTimeline();
  const src = what === 'song' ? { mode: 'song', tl } : { mode: 'section' };
  const total = what === 'song' ? tl.total : what * sectionTicks(curSec());
  const seconds = total * tickDur() + 3;
  const ac = new OfflineAudioContext(2, Math.ceil(sr * seconds), sr);
  const bus = buildBus(ac);
  const strips = new Map();
  const ctx = {
    ac,
    out: (t) => {
      let s = strips.get(t.id);
      if (!s) { s = makeStrip(ac, bus); setStrip(s, t); strips.set(t.id, s); }
      return s.input;
    },
  };
  // Schedule a second at a time while rendering; scheduling a whole song up front is very slow.
  const td = tickDur();
  let k = 0;
  const scheduleUntil = (limit) => {
    while (k < total && 0.05 + k * td < limit) { scheduleTick(ctx, k, 0.05 + k * td, false, src); k++; }
  };
  const chunk = 1;
  scheduleUntil(chunk + 0.5);
  const quantum = 128 / sr;
  for (let s = chunk; s < seconds - 0.5; s += chunk) {
    const at = Math.round(s / quantum) * quantum;
    ac.suspend(at).then(() => { scheduleUntil(at + chunk + 0.5); onProgress?.(at / seconds); ac.resume(); });
  }
  return ac.startRendering();
}
$('export').addEventListener('click', async () => {
  const btn = $('export');
  if (btn.dataset.busy) return;
  btn.dataset.busy = '1';
  btn.setAttribute('aria-disabled', 'true');
  const v = $('loops').value;
  const secs = Math.round((v === 'song' ? buildTimeline().total : +v * sectionTicks(curSec())) * tickDur());
  say(`Rendering ${secs} seconds of audio${secs > 90 ? '. This can take a minute.' : ''}`);
  let last = -1;
  try {
    const buf = await renderAudio(v === 'song' ? 'song' : +v, (f) => {
      const pct = Math.floor(f * 10) * 10;
      if (pct !== last) { last = pct; btn.textContent = `Rendering ${pct}%`; }
    });
    btn.textContent = 'Export audio';
    await deliver(encodeWav(buf), `${fileBase()}.wav`);
    say(`Audio ready, ${Math.round(buf.duration)} seconds`);
  } catch (err) {
    console.error(err);
    say('Export failed');
  } finally {
    btn.textContent = 'Export audio';
    delete btn.dataset.busy;
    btn.removeAttribute('aria-disabled');
  }
});

// ---------- startup ----------
function renderAll() {
  updateTransport();
  $('view-tracks').value = view.tracks;
  $('view-bars').value = String(view.bars);
  renderSongSettings();
  renderSections();
  renderArrangement();
  renderGrid();
  renderTrackSettings();
  renderPads();
  renderStepEditor();
}
renderAddInst();
renderSaved();
renderAll();
defaultPlayMode();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// Test hooks for automated checks.
window.__downbeat = { get song() { return song; }, renderAudio, cursor, statusText, encodeWav };
