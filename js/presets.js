// Starter styles. Each returns a complete song you can edit.
import { TIME_SIGS } from './theory.js';
import { MELODIC } from './audio.js';
import { themeSong } from './theme.js';
import { afterHours } from './afterhours.js';

let counter = 0;
export const uid = () => 't' + Date.now().toString(36) + (counter++).toString(36);

function base(o) {
  return {
    version: 1,
    name: o.name,
    tempo: o.tempo ?? 100,
    swing: o.swing ?? 0,
    swingUnit: o.swingUnit ?? 'sixteenth',
    timeSig: o.timeSig ?? '4/4',
    grouping: o.grouping ?? TIME_SIGS[o.timeSig ?? '4/4'].groupings[0],
    root: o.root ?? 0,
    scale: o.scale ?? 'major',
    bars: o.bars ?? 2,
    kit: o.kit ?? 'punchy',
    metronome: false,
    countIn: true,
    tracks: o.tracks,
  };
}

function track(kind, instrument, name, res, extra = {}) {
  return {
    id: uid(), kind, instrument, name, res,
    length: null, volume: 0.8, pan: 0, reverb: 0.12, mute: false, solo: false,
    octave: kind === 'drum' ? 0 : MELODIC[instrument].octave,
    style: 'block', arpRes: 2, sevenths: false,
    notes: {}, ...extra,
  };
}

// 'X' accent, 'x' normal, 'o' soft, '.' rest. Pattern repeats to fill the song.
function drum(instrument, name, res, pat, extra) {
  const t = track('drum', instrument, name, res, extra);
  t._pat = pat;
  return t;
}
function melody(instrument, name, res, events, extra) {
  const t = track('melody', instrument, name, res, extra);
  for (const [s, deg, len, vel] of events) t.notes[s] = { deg, len, vel: vel ?? 0.8 };
  return t;
}
function chords(instrument, name, res, events, extra) {
  const t = track('chords', instrument, name, res, extra);
  for (const [s, deg, len, vel] of events) t.notes[s] = { deg, len, vel: vel ?? 0.75 };
  return t;
}

function finish(song) {
  const beats = TIME_SIGS[song.timeSig].beats;
  for (const t of song.tracks) {
    if (!t._pat) continue;
    const total = song.bars * beats * t.res;
    for (let i = 0; i < total; i++) {
      const c = t._pat[i % t._pat.length];
      if (c === 'X') t.notes[i] = { vel: 1 };
      else if (c === 'x') t.notes[i] = { vel: 0.78 };
      else if (c === 'o') t.notes[i] = { vel: 0.45 };
    }
    delete t._pat;
  }
  return song;
}

export const STYLES = {
  theme: {
    name: "Claude's theme: First Light (64 bars)",
    make: themeSong,
  },
  afterhours: {
    name: 'After Hours, a rap beat (80 bars)',
    make: afterHours,
  },
  hiphop: {
    name: 'Slow hip-hop',
    make: () => finish(base({
      name: 'Slow hip-hop', tempo: 84, swing: 55, root: 9, scale: 'minor', bars: 2, kit: 'punchy',
      tracks: [
        drum('kick', 'Kick', 4, 'X.....x...x.....X.....x..x..x...'),
        drum('snare', 'Snare', 4, '....X.......X...'),
        drum('closedHat', 'Hi-hat', 4, 'x.xox.x.x.xox.xo', { volume: 0.6 }),
        melody('pluckBass', 'Bass', 4, [[0, 0, 3], [6, 0, 2], [10, 0, 2], [16, -2, 3], [22, -2, 2], [24, -1, 3], [30, -1, 2]]),
        chords('ePiano', 'Keys', 4, [[0, 0, 16], [16, 5, 8], [24, 6, 8]], { sevenths: true, reverb: 0.3, volume: 0.7 }),
      ],
    })),
  },
  rock: {
    name: 'Driving rock',
    make: () => finish(base({
      name: 'Driving rock', tempo: 132, root: 7, scale: 'major', bars: 4, kit: 'rock',
      tracks: [
        drum('kick', 'Kick', 2, 'x...xx..'),
        drum('snare', 'Snare', 2, '..X...X.'),
        drum('closedHat', 'Hi-hat', 2, 'xoxoxoxo', { volume: 0.55 }),
        drum('crash', 'Crash', 1, 'X...............', { volume: 0.6 }),
        melody('pluckBass', 'Bass', 2, [0, -3, -2, -4].flatMap((d, bar) => Array.from({ length: 8 }, (_, i) => [bar * 8 + i, d, 1]))),
        chords('guitar', 'Guitar', 2, [0, 4, 5, 3].flatMap((d, bar) => [0, 2, 4, 6].map((s) => [bar * 8 + s, d, 2])), { style: 'strum', volume: 0.75 }),
      ],
    })),
  },
  house: {
    name: 'Four-on-the-floor house',
    make: () => finish(base({
      name: 'House', tempo: 124, root: 9, scale: 'minor', bars: 4, kit: 'electronic',
      tracks: [
        drum('kick', 'Kick', 4, 'X...x...x...x...'),
        drum('clap', 'Clap', 4, '....x.......x...'),
        drum('openHat', 'Open hat', 4, '..x...x...x...x.', { volume: 0.5 }),
        drum('closedHat', 'Closed hat', 4, '.o.o.o.o.o.o.o.o', { volume: 0.45 }),
        melody('synthBass', 'Bass', 4, [0, -2, -5, -1].flatMap((d, bar) => [2, 6, 10, 14].map((s) => [bar * 16 + s, d, 2]))),
        chords('pad', 'Pad', 4, [[0, 0, 16], [16, 5, 16], [32, 2, 16], [48, 6, 16]], { reverb: 0.4, sevenths: true }),
      ],
    })),
  },
  waltz: {
    name: 'Jazz waltz in 3/4',
    make: () => finish(base({
      name: 'Jazz waltz', tempo: 160, swing: 60, swingUnit: 'eighth', timeSig: '3/4', root: 5, scale: 'major', bars: 4, kit: 'brushes',
      tracks: [
        drum('ride', 'Ride', 2, 'x.xxx.', { volume: 0.6 }),
        drum('snare', 'Brushes', 2, 'o.o.o.', { volume: 0.7 }),
        drum('kick', 'Kick', 2, 'o.....'),
        melody('pluckBass', 'Walking bass', 1, [[0, 1, 1], [1, 3, 1], [2, 4, 1], [3, 4, 1], [4, 6, 1], [5, 5, 1], [6, 7, 1], [7, 6, 1], [8, 4, 1], [9, 2, 1], [10, 1, 1], [11, 0, 1]]),
        chords('ePiano', 'Comping', 1, [[0, 1, 2, 0.6], [3, 4, 2, 0.6], [6, 0, 2, 0.6], [9, 0, 2, 0.6]], { sevenths: true, reverb: 0.25 }),
      ],
    })),
  },
  ballad: {
    name: 'Ballad in 6/8',
    make: () => finish(base({
      name: '6/8 ballad', tempo: 76, timeSig: '6/8', root: 2, scale: 'major', bars: 4, kit: 'brushes',
      tracks: [
        drum('kick', 'Kick', 1, 'x.....'),
        drum('rim', 'Rim', 1, '...x..', { volume: 0.6 }),
        drum('closedHat', 'Hi-hat', 1, 'xoxxox', { volume: 0.45 }),
        melody('pluckBass', 'Bass', 1, [0, -2, -4, -3].flatMap((d, bar) => [[bar * 6, d, 3], [bar * 6 + 3, d, 3]])),
        chords('harp', 'Harp', 1, [[0, 0, 6], [6, 5, 6], [12, 3, 6], [18, 4, 6]], { style: 'arpUpDown', arpRes: 1, reverb: 0.4 }),
        chords('strings', 'Strings', 1, [[0, 0, 6], [6, 5, 6], [12, 3, 6], [18, 4, 6]], { volume: 0.5, reverb: 0.5 }),
      ],
    })),
  },
  seven: {
    name: 'Odd-meter groove in 7/8',
    make: () => finish(base({
      name: '7/8 groove', tempo: 100, timeSig: '7/8', grouping: [2, 2, 3], root: 4, scale: 'dorian', bars: 2, kit: 'punchy',
      tracks: [
        drum('kick', 'Kick', 1, 'X...x..'),
        drum('snare', 'Snare', 1, '..x...x'),
        drum('closedHat', 'Hi-hat', 2, 'x.xox.xox.xoxo', { volume: 0.5 }),
        melody('marimba', 'Marimba', 1, [[0, 0, 1], [2, 2, 1], [4, 4, 1], [5, 3, 1], [6, 1, 1], [7, 0, 1], [9, 2, 1], [11, 4, 1], [12, 6, 1], [13, 5, 1]], { reverb: 0.25 }),
        melody('subBass', 'Sub bass', 1, [[0, 0, 2], [4, 0, 3], [7, 3, 2], [11, 3, 3]]),
      ],
    })),
  },
  reggae: {
    name: 'Reggae one drop',
    make: () => finish(base({
      name: 'One drop', tempo: 76, swing: 30, root: 0, scale: 'major', bars: 2, kit: 'rock',
      tracks: [
        drum('kick', 'Kick', 4, '........X.......'),
        drum('rim', 'Rim', 4, '........x.......'),
        drum('closedHat', 'Hi-hat', 4, 'x.o.x.o.x.o.x.o.', { volume: 0.5 }),
        melody('pluckBass', 'Bass', 4, [[0, 0, 4], [6, 2, 2], [10, 4, 4], [16, 3, 4], [22, 5, 2], [26, 4, 4]]),
        chords('organ', 'Skank', 2, [1, 3, 5, 7].flatMap((s) => [[s, 0, 1], [8 + s, 3, 1]]), { style: 'stab', volume: 0.6 }),
      ],
    })),
  },
  blank: {
    name: 'Empty project',
    make: () => finish(base({
      name: 'Untitled', tempo: 100, root: 0, scale: 'major', bars: 2,
      tracks: [
        drum('kick', 'Kick', 4, '.'),
        drum('snare', 'Snare', 4, '.'),
        drum('closedHat', 'Hi-hat', 4, '.', { volume: 0.6 }),
        melody('synthBass', 'Bass', 4, []),
        chords('ePiano', 'Chords', 1, [], { reverb: 0.25 }),
      ],
    })),
  },
};

export function newTrack(kind, instrument, song) {
  const name = kind === 'drum' ? undefined : MELODIC[instrument].name;
  const t = track(kind, instrument, name ?? instrument, song && TIME_SIGS[song.timeSig].unit === 8 ? (kind === 'chords' ? 1 : 2) : kind === 'chords' ? 1 : 4);
  return t;
}
