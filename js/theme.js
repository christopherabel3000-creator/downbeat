// "First Light": a 64-bar theme in D major, 104 BPM.
// Intro 1-8 · Verse 9-24 · Build 25-32 · Chorus 33-48 · Bridge 49-56 · Final chorus 57-64
import { MELODIC } from './audio.js';

const I = 0, ii = 1, iii = 2, IV = 3, V = 4, vi = 5;
const CHORDS = [
  I, vi, IV, V, I, vi, IV, V, // intro
  I, vi, IV, V, I, iii, IV, IV, I, vi, IV, V, I, iii, IV, IV, // verse
  IV, V, vi, iii, IV, V, IV, V, // build
  IV, V, iii, vi, IV, V, I, I, IV, V, iii, vi, IV, V, I, I, // chorus
  vi, IV, ii, V, vi, IV, ii, V, // bridge
  IV, V, iii, vi, IV, V, I, I, // final chorus
];
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i); // 1-based bars, inclusive
const INTRO = range(1, 8), VERSE = range(9, 24), BUILD = range(25, 32), CHORUS = range(33, 48), BRIDGE = range(49, 56), FINAL = range(57, 64);

let n = 0;
function track(kind, instrument, name, res, extra = {}) {
  return {
    id: `theme${n++}`, kind, instrument, name, res, length: null, volume: 0.8, pan: 0, reverb: 0.15,
    mute: false, solo: false, octave: kind === 'drum' ? 0 : MELODIC[instrument].octave,
    style: 'block', arpRes: 2, sevenths: false, notes: {}, ...extra,
  };
}
// Drum pattern string per bar in sixteenths: X accent, x normal, o soft.
function drumBars(t, bars, pat) {
  for (const b of bars) {
    [...pat].forEach((c, i) => {
      const vel = c === 'X' ? 1 : c === 'x' ? 0.78 : c === 'o' ? 0.45 : 0;
      if (vel) t.notes[(b - 1) * 16 + i] = { vel };
    });
  }
}
// Melody events per bar in eighths: [eighth, degree, lengthInEighths]. Track res is sixteenths.
function phrase(t, startBar, bars, shift = 0, vel = 0.8) {
  bars.forEach((events, i) => {
    for (const [e, deg, len] of events) t.notes[(startBar - 1 + i) * 16 + e * 2] = { deg: deg + shift, len: len * 2, vel };
  });
}

export function themeSong() {
  n = 0;
  const kick = track('drum', 'kick', 'Kick', 4);
  const snare = track('drum', 'snare', 'Snare', 4);
  const rim = track('drum', 'rim', 'Rim', 4, { volume: 0.55 });
  const hat = track('drum', 'closedHat', 'Hi-hat', 4, { volume: 0.5, pan: 0.2 });
  const open = track('drum', 'openHat', 'Open hat', 4, { volume: 0.4, pan: 0.2 });
  const shaker = track('drum', 'shaker', 'Shaker', 4, { volume: 0.45, pan: -0.3 });
  const toms = [track('drum', 'tomHigh', 'High tom', 4, { volume: 0.7, pan: -0.2 }), track('drum', 'tomMid', 'Mid tom', 4, { volume: 0.7 }), track('drum', 'tomLow', 'Low tom', 4, { volume: 0.75, pan: 0.2 })];
  const crash = track('drum', 'crash', 'Crash', 1, { volume: 0.5, reverb: 0.25 });
  const bass = track('melody', 'pluckBass', 'Bass', 4, { volume: 0.85, reverb: 0.05 });
  const keys = track('chords', 'ePiano', 'Keys', 2, { sevenths: true, volume: 0.5, pan: -0.15, reverb: 0.25 });
  const pad = track('chords', 'pad', 'Pad', 1, { volume: 0.4, reverb: 0.45 });
  const strings = track('chords', 'strings', 'Strings', 1, { volume: 0.38, octave: 4, pan: 0.15, reverb: 0.45 });
  const box = track('chords', 'musicBox', 'Music box', 1, { style: 'arpUp', arpRes: 4, volume: 0.5, octave: 4, pan: 0.25, reverb: 0.5 });
  const harp = track('chords', 'harp', 'Harp', 1, { style: 'arpUpDown', arpRes: 2, volume: 0.5, octave: 3, pan: -0.25, reverb: 0.45 });
  const marimba = track('melody', 'marimba', 'Marimba', 4, { volume: 0.65, octave: 4, pan: -0.1, reverb: 0.25 });
  const vibes = track('melody', 'vibes', 'Vibraphone', 4, { volume: 0.5, octave: 4, reverb: 0.4 });
  const lead = track('melody', 'lead', 'Lead', 4, { volume: 0.42, octave: 4, reverb: 0.35 });

  const chordOn = (t, bars, at = [[0, 4]]) => {
    for (const b of bars) for (const [pos, len] of at) t.notes[(b - 1) * (4 * t.res) + pos] = { deg: CHORDS[b - 1], len, vel: 0.75 };
  };

  // Intro: a music box asks the question, the pad answers.
  chordOn(box, INTRO);
  chordOn(pad, range(5, 8));
  drumBars(shaker, range(5, 8), 'o.o.o.o.o.o.o.o.');
  for (const b of range(5, 8)) bass.notes[(b - 1) * 16] = { deg: CHORDS[b - 1], len: 16, vel: 0.6 };

  // Verse: light groove, keys and marimba.
  drumBars(kick, VERSE, 'X.....x...x.....');
  drumBars(rim, VERSE, '....x.......x...');
  drumBars(shaker, VERSE, 'oxoxoxoxoxoxoxox');
  for (const b of VERSE) {
    const r = CHORDS[b - 1], s = (b - 1) * 16;
    Object.assign(bass.notes, { [s]: { deg: r, len: 6, vel: 0.8 }, [s + 6]: { deg: r, len: 2, vel: 0.6 }, [s + 8]: { deg: r + 7, len: 3, vel: 0.7 }, [s + 12]: { deg: r, len: 2, vel: 0.7 }, [s + 14]: { deg: r, len: 2, vel: 0.6 } });
  }
  chordOn(keys, VERSE, [[0, 3], [3, 5]]);
  const verseTune = [
    [[0, 0, 2], [2, 2, 2], [4, 4, 4]],
    [[0, 5, 2], [2, 4, 2], [4, 2, 2], [6, 0, 2]],
    [[0, 3, 2], [2, 4, 2], [4, 5, 3], [7, 4, 1]],
    [[0, 4, 6], [6, 1, 2]],
    [[0, 0, 2], [2, 2, 2], [4, 4, 2], [6, 7, 2]],
    [[0, 6, 3], [3, 4, 1], [4, 2, 4]],
    [[0, 3, 2], [2, 5, 2], [4, 4, 2], [6, 3, 2]],
    [[0, 2, 4], [4, 1, 4]],
  ];
  phrase(marimba, 9, verseTune);
  phrase(marimba, 17, verseTune);

  // Build: strings rise, hats in, snare climbs.
  drumBars(kick, BUILD, 'X...x...X...x...');
  drumBars(hat, range(25, 30), 'x.o.x.o.x.o.x.o.');
  drumBars(snare, range(25, 30), '....x.......x...');
  drumBars(snare, [31], 'x.x.x.x.x.x.x.x.');
  const roll = range(0, 15).map((i) => ({ vel: 0.35 + i * 0.042 }));
  roll.forEach((v, i) => { snare.notes[31 * 16 + i] = v; });
  for (const b of BUILD) {
    const r = CHORDS[b - 1], s = (b - 1) * 16;
    for (let i = 0; i < 16; i += 2) bass.notes[s + i] = { deg: r, len: 2, vel: 0.62 + i * 0.015 };
  }
  chordOn(strings, BUILD);
  chordOn(pad, BUILD);
  chordOn(keys, BUILD, [[0, 3], [3, 5]]);
  phrase(marimba, 25, [[[0, 3, 8]], [[0, 4, 8]], [[0, 5, 8]], [[0, 6, 8]], [[0, 7, 8]], [[0, 8, 8]], [[0, 9, 4], [4, 10, 4]], [[0, 11, 8]]], -7, 0.6);

  // Chorus: the theme.
  const chorusGroove = (bars) => {
    drumBars(kick, bars, 'X.....x.X.x.....');
    drumBars(snare, bars, '....X.......X...');
    drumBars(hat, bars, 'x.xox.x.x.xox.x.');
    drumBars(open, bars, '..............x.');
    for (const b of bars) {
      const r = CHORDS[b - 1], s = (b - 1) * 16;
      [r, r, r + 7, r, r, r, r + 7, r].forEach((d, i) => { bass.notes[s + i * 2] = { deg: d, len: 2, vel: i % 4 === 0 ? 0.9 : 0.72 }; });
    }
    chordOn(pad, bars);
    chordOn(strings, bars);
    chordOn(keys, bars, [[0, 3], [3, 3], [6, 2]]);
  };
  chorusGroove(CHORUS);
  chorusGroove(FINAL);
  const theme = [
    [[0, 4, 2], [2, 5, 2], [4, 7, 3], [7, 5, 1]],
    [[0, 6, 4], [4, 5, 2], [6, 4, 2]],
    [[0, 2, 2], [2, 4, 2], [4, 6, 3], [7, 4, 1]],
    [[0, 5, 6], [6, 4, 1], [7, 5, 1]],
    [[0, 7, 2], [2, 6, 2], [4, 5, 2], [6, 7, 2]],
    [[0, 8, 4], [4, 7, 2], [6, 6, 2]],
    [[0, 7, 3], [3, 6, 1], [4, 4, 4]],
    [[0, 7, 8]],
  ];
  phrase(lead, 33, theme);
  phrase(lead, 41, theme);
  phrase(marimba, 41, theme, -7, 0.55);
  for (const b of [33, 41, 57]) crash.notes[(b - 1) * 4] = { vel: 1 };
  // Tom fill into bar 49.
  [[12, 0], [13, 0], [14, 1], [15, 2]].forEach(([i, k]) => { toms[k].notes[47 * 16 + i] = { vel: 0.9 }; delete kick.notes[47 * 16 + i]; });
  delete hat.notes[47 * 16 + 12]; delete open.notes[47 * 16 + 14];

  // Bridge: half time, harp and vibraphone, a breath before the end.
  drumBars(kick, BRIDGE, 'X.........x.....');
  drumBars(snare, range(49, 55), '........x.......');
  drumBars(hat, range(49, 55), 'o...o...o...o...');
  roll.forEach((v, i) => { snare.notes[55 * 16 + i] = v; });
  for (const b of BRIDGE) bass.notes[(b - 1) * 16] = { deg: CHORDS[b - 1], len: 16, vel: 0.75 };
  chordOn(harp, BRIDGE);
  chordOn(pad, BRIDGE);
  phrase(vibes, 49, [[[0, 7, 8]], [[0, 5, 8]], [[0, 3, 6], [6, 4, 2]], [[0, 6, 8]], [[0, 9, 8]], [[0, 7, 8]], [[0, 8, 6], [6, 9, 2]], [[0, 10, 4], [4, 11, 4]]]);

  // Final chorus: the theme an octave higher, marimba underneath.
  phrase(lead, 57, theme, 7, 0.85);
  phrase(marimba, 57, theme, 0, 0.6);
  // Last bar: one hit, and the music box from the intro closes it.
  for (const t of [kick, snare, hat, open, bass]) for (let i = 1; i < 16; i++) delete t.notes[63 * 16 + i];
  delete snare.notes[63 * 16];
  crash.notes[63 * 4] = { vel: 1 };
  bass.notes[63 * 16] = { deg: 0, len: 16, vel: 0.9 };
  for (const t of [keys]) for (const k of Object.keys(t.notes)) if (+k >= 63 * 8) delete t.notes[k];
  keys.notes[63 * 8] = { deg: I, len: 8, vel: 0.75 };
  box.notes[63 * 4] = { deg: I, len: 4, vel: 0.8 };

  const tracks = [box, marimba, lead, vibes, keys, pad, strings, harp, bass, kick, snare, rim, hat, open, shaker, ...toms, crash];
  // Cut the 64 bars into sections; the second verse repeats the first.
  const parts = [
    ['Intro', 1, 8], ['Verse', 9, 8], ['Build', 25, 8], ['Chorus', 33, 8],
    ['Chorus, full', 41, 8], ['Bridge', 49, 8], ['Final chorus', 57, 8],
  ];
  const sections = parts.map(([name, start, bars], i) => {
    const notes = {};
    for (const t of tracks) {
      const spb = 4 * t.res, lo = (start - 1) * spb, hi = lo + bars * spb;
      const out = {};
      for (const [k, v] of Object.entries(t.notes)) {
        if (+k < lo || +k >= hi) continue;
        out[+k - lo] = v.len ? { ...v, len: Math.min(v.len, hi - +k) } : { ...v };
      }
      notes[t.id] = out;
    }
    return { id: `themesec${i}`, name, bars, notes };
  });
  const entry = (i, repeats = 1) => ({ id: `themeent${i}${repeats}`, section: `themesec${i}`, repeats, transpose: 0, mute: [] });
  for (const t of tracks) delete t.notes;
  return {
    version: 2, name: 'First Light', tempo: 104, swing: 10, swingUnit: 'sixteenth', timeSig: '4/4', grouping: [1, 1, 1, 1],
    root: 2, scale: 'major', kit: 'punchy', metronome: false, countIn: true,
    tracks, sections, arrangement: [entry(0), entry(1, 2), entry(2), entry(3), entry(4), entry(5), entry(6)],
    current: 'themesec0',
  };
}
