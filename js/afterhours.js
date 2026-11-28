// "After Hours": a dark boom-bap / trap rap instrumental in C harmonic minor, 90 BPM, 80 bars.
// Intro 4 · Hook 8 · Verse A 8×2 · Hook 8 · Verse B 8×2 · Bridge 8 · Hook 8×2 · Outro 4
import { MELODIC } from './audio.js';

let n = 0;
function track(kind, instrument, name, res, extra = {}) {
  return {
    id: `ah${n++}`, kind, instrument, name, res, length: null, volume: 0.8, pan: 0, reverb: 0.12,
    mute: false, solo: false, octave: kind === 'drum' ? 0 : MELODIC[instrument].octave,
    style: 'block', arpRes: 2, sevenths: false, ...extra,
  };
}

export function afterHours() {
  n = 0;
  const kick = track('drum', 'kick', 'Kick', 4, { volume: 0.7, reverb: 0.02 });
  const snare = track('drum', 'snare', 'Snare', 4, { volume: 1, reverb: 0.18 });
  const clap = track('drum', 'clap', 'Clap', 4, { volume: 0.8, reverb: 0.25, pan: 0.05 });
  const hat = track('drum', 'closedHat', 'Hi-hat', 4, { volume: 0.7, pan: 0.2 });
  const roll = track('drum', 'closedHat', 'Hat rolls', 6, { volume: 0.6, pan: 0.2 });
  const open = track('drum', 'openHat', 'Open hat', 4, { volume: 0.5, pan: 0.25 });
  const rim = track('drum', 'rim', 'Rim', 4, { volume: 0.7, pan: -0.2 });
  const crash = track('drum', 'crash', 'Crash', 1, { volume: 0.45, reverb: 0.3 });
  const bass = track('melody', 'subBass', '808', 4, { volume: 0.4, reverb: 0 });
  const keys = track('chords', 'piano', 'Piano', 4, { sevenths: true, octave: 3, volume: 1, reverb: 0.3, pan: -0.1 });
  const strings = track('chords', 'strings', 'Strings', 1, { octave: 3, volume: 0.55, reverb: 0.5 });
  const harpArp = track('chords', 'harp', 'Harp', 1, { style: 'arpUpDown', arpRes: 4, octave: 3, volume: 0.7, reverb: 0.45, pan: 0.2 });
  const bells = track('melody', 'bells', 'Bells', 4, { octave: 5, volume: 1, reverb: 0.4, pan: 0.1 });
  const harp = track('melody', 'harp', 'Counter melody', 4, { octave: 4, volume: 0.8, reverb: 0.35, pan: -0.25 });
  const tracks = [bells, harp, keys, strings, harpArp, bass, kick, snare, clap, hat, roll, open, rim, crash];

  const sections = [];
  function section(name, chords, fill) {
    const notes = {};
    for (const t of tracks) notes[t.id] = {};
    const put = (t, step, note) => { notes[t.id][step] = note; };
    // pattern: string per bar (sixteenths), repeated across bars. X accent, x normal, o soft.
    const drums = (t, pats, bars = range(chords.length)) => {
      const per = 4 * t.res;
      for (const b of bars) {
        const pat = pats[b % pats.length];
        [...pat].forEach((c, i) => {
          const vel = c === 'X' ? 1 : c === 'x' ? 0.8 : c === 'o' ? 0.42 : 0;
          if (vel) put(t, b * per + i, { vel });
        });
      }
    };
    fill({ put, drums, notes, chords });
    const sec = { id: `ahsec${sections.length}`, name, bars: chords.length, notes };
    sections.push(sec);
    return sec;
  }
  const range = (k) => Array.from({ length: k }, (_, i) => i);
  // C harmonic minor degrees: 0 C, 1 D, 2 Eb, 3 F, 4 G, 5 Ab, 6 B, 7 C.
  const i = 0, VI = 5, iv = 3, V = 4;
  const LOOP = [i, VI, iv, V, i, VI, iv, V];

  // 808 follows the kick: each kick starts a note that rings until the next kick.
  function bass808(ctx, kickPats, chords, octaveUpOn = []) {
    chords.forEach((r, b) => {
      const pat = kickPats[b % kickPats.length];
      const hits = [...pat].map((c, k) => (c !== '.' ? k : -1)).filter((k) => k >= 0);
      hits.forEach((k, h) => {
        const end = h + 1 < hits.length ? hits[h + 1] : 16;
        const deg = octaveUpOn.includes(k) ? r + 7 : r;
        ctx.put(bass, b * 16 + k, { deg, len: end - k, vel: h === 0 ? 0.95 : 0.8 });
      });
    });
  }
  const hookTune = [
    [[0, 4, 2], [3, 5, 1], [4, 4, 2], [8, 2, 4], [14, 1, 2]],
    [[0, 7, 3], [4, 4, 2], [6, 5, 2], [8, 4, 6]],
    [[0, 3, 2], [3, 5, 1], [4, 7, 2], [8, 5, 4], [14, 4, 2]],
    [[0, 6, 4], [4, 8, 2], [6, 7, 2], [8, 6, 8]],
  ];
  const melody = (ctx, t, tune, startBar = 0, vel = 0.8) => tune.forEach((bar, b) => {
    for (const [s, deg, len] of bar) ctx.put(t, (startBar + b) * 16 + s, { deg, len, vel });
  });
  const block = (ctx, t, chords, len = null, vel = 0.65) => chords.forEach((d, b) => {
    const per = 4 * t.res;
    ctx.put(t, b * per, { deg: d, len: len ?? per, vel });
  });

  // Intro: piano and bells alone, then a hat roll pulls you in.
  const intro = section('Intro', [i, VI, iv, V], (c) => {
    block(c, keys, c.chords, null, 0.55);
    melody(c, bells, hookTune.slice(0, 2), 0, 0.7);
    c.drums(roll, ['..................oxxxXX'], [3]);
    c.put(bass, 3 * 16 + 12, { deg: V, len: 4, vel: 0.7 });
  });

  // Hook: everything, with the bells carrying the tune.
  const hookKick = ['X.....x.x.....x.', 'X.....x...x..x..'];
  const hook = section('Hook', LOOP, (c) => {
    c.drums(kick, hookKick);
    c.drums(snare, ['....X.......X...', '....X......oX...']);
    c.drums(clap, ['....x.......x...']);
    c.drums(hat, ['xoxoxoxoxoxoxoxo', 'xoxoxoxoxoxo....']);
    c.drums(roll, ['', '....................oxxX', '', '..................xxxxxX'].map((p) => p.padEnd(24, '.')));
    c.drums(open, ['', '..............x.']);
    c.put(crash, 0, { vel: 1 });
    bass808(c, hookKick, c.chords, [8]);
    block(c, keys, c.chords, null, 0.6);
    block(c, strings, c.chords, null, 0.6);
    melody(c, bells, [...hookTune, ...hookTune]);
  });

  // Verses: space for a rapper. Sparse piano stabs, swung hats, a rim ghost.
  const verseKick = ['X.....x...x.....', 'X.......x.x..x..'];
  const verseA = section('Verse A', LOOP, (c) => {
    c.drums(kick, verseKick);
    c.drums(snare, ['....X.......X...', '....X.......X..o']);
    c.drums(hat, ['x.x.x.x.x.x.x.x.', 'x.x.x.x.x.x.x.xo']);
    c.drums(rim, ['..........o.....', '......o.........']);
    c.drums(roll, ['', '', '', '..................oxxxxX'].map((p) => p.padEnd(24, '.')));
    bass808(c, verseKick, c.chords);
    c.chords.forEach((d, b) => {
      c.put(keys, b * 16, { deg: d, len: 2, vel: 0.5 });
      c.put(keys, b * 16 + 10, { deg: d, len: 2, vel: 0.42 });
    });
  });
  // Verse B: the same pocket, plus a harp answering on beat 3.
  const verseB = section('Verse B', LOOP, (c) => {
    c.drums(kick, verseKick);
    c.drums(snare, ['....X.......X...', '....X.......X..o']);
    c.drums(clap, ['............o...']);
    c.drums(hat, ['xoxox.xoxoxox.xo']);
    c.drums(open, ['', '', '', '..............x.']);
    c.drums(roll, ['', '..................oxxxxX'].map((p) => p.padEnd(24, '.')));
    bass808(c, verseKick, c.chords, [8]);
    c.chords.forEach((d, b) => {
      c.put(keys, b * 16, { deg: d, len: 2, vel: 0.5 });
      c.put(keys, b * 16 + 10, { deg: d, len: 2, vel: 0.42 });
      [[8, 0], [10, 2], [12, 4], [14, 2]].forEach(([s, up]) => c.put(harp, b * 16 + s, { deg: d + up, len: 2, vel: 0.5 }));
    });
  });

  // Bridge: half time, no kick until the end, harp and strings swell, snare roll back to the hook.
  const bridge = section('Bridge', [iv, iv, VI, VI, iv, iv, V, V], (c) => {
    c.drums(snare, ['........x.......'], range(7));
    c.drums(hat, ['o...o...o...o...'], range(7));
    c.drums(kick, ['X...............', ''], range(6));
    range(16).forEach((k) => c.put(snare, 7 * 16 + k, { vel: 0.3 + k * 0.045 }));
    c.chords.forEach((d, b) => { if (b % 2 === 0) c.put(bass, b * 16, { deg: d, len: 32, vel: 0.85 }); });
    block(c, harpArp, c.chords, null, 0.6);
    block(c, strings, c.chords, null, 0.7);
    c.chords.forEach((d, b) => { if (b % 2 === 0) c.put(keys, b * 16, { deg: d, len: 32, vel: 0.5 }); });
  });

  // Outro: the piano and bells from the intro, one last 808.
  const outro = section('Outro', [i, VI, iv, i], (c) => {
    block(c, keys, [i, VI, iv], null, 0.5);
    c.put(keys, 48, { deg: i, len: 16, vel: 0.55 });
    melody(c, bells, [hookTune[0], hookTune[1], hookTune[2], [[0, 7, 16]]], 0, 0.65);
    c.drums(hat, ['x.x.x.x.x.x.x.x.', 'x.x.x.x.x.x.x...', 'x...x...x...x...', ''], range(4));
    c.drums(kick, ['X.....x.........', 'X...............', 'X...............', 'X...............'], range(4));
    c.put(bass, 0, { deg: i, len: 16, vel: 0.85 });
    c.put(bass, 16, { deg: VI, len: 16, vel: 0.8 });
    c.put(bass, 32, { deg: iv, len: 16, vel: 0.8 });
    c.put(bass, 48, { deg: i, len: 16, vel: 0.9 });
    c.put(crash, 12, { vel: 0.8 });
  });

  const entry = (sec, repeats = 1) => ({ id: `ahent${sec.id}${repeats}${Math.random().toString(36).slice(2, 6)}`, section: sec.id, repeats, transpose: 0, mute: [] });
  return {
    version: 2, name: 'After Hours', tempo: 90, swing: 22, swingUnit: 'sixteenth', timeSig: '4/4', grouping: [1, 1, 1, 1],
    root: 0, scale: 'harmonicMinor', kit: 'punchy', metronome: false, countIn: true,
    tracks, sections,
    arrangement: [entry(intro), entry(hook), entry(verseA, 2), entry(hook), entry(verseB, 2), entry(bridge), entry(hook, 2), entry(outro)],
    current: hook.id,
  };
}
