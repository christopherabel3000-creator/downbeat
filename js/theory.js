// Music theory: notes, scales, chords, time signatures and how positions are spoken.

export const TPU = 12; // ticks per time-signature unit (quarter in x/4, eighth in x/8)

export const NOTE_SPEECH = ['C', 'C sharp', 'D', 'E flat', 'E', 'F', 'F sharp', 'G', 'A flat', 'A', 'B flat', 'B'];
export const NOTE_DISPLAY = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

export const SCALES = {
  major: { name: 'Major', steps: [0, 2, 4, 5, 7, 9, 11] },
  minor: { name: 'Minor', steps: [0, 2, 3, 5, 7, 8, 10] },
  dorian: { name: 'Dorian', steps: [0, 2, 3, 5, 7, 9, 10] },
  mixolydian: { name: 'Mixolydian', steps: [0, 2, 4, 5, 7, 9, 10] },
  harmonicMinor: { name: 'Harmonic minor', steps: [0, 2, 3, 5, 7, 8, 11] },
  majorPentatonic: { name: 'Major pentatonic', steps: [0, 2, 4, 7, 9], chordScale: 'major' },
  minorPentatonic: { name: 'Minor pentatonic', steps: [0, 3, 5, 7, 10], chordScale: 'minor' },
  blues: { name: 'Blues', steps: [0, 3, 5, 6, 7, 10], chordScale: 'minor' },
};

export const TIME_SIGS = {
  '4/4': { beats: 4, unit: 4, groupings: [[1, 1, 1, 1]] },
  '3/4': { beats: 3, unit: 4, groupings: [[1, 1, 1]] },
  '2/4': { beats: 2, unit: 4, groupings: [[1, 1]] },
  '5/4': { beats: 5, unit: 4, groupings: [[1, 1, 1, 1, 1]] },
  '5/8': { beats: 5, unit: 8, groupings: [[2, 3], [3, 2]] },
  '6/8': { beats: 6, unit: 8, groupings: [[3, 3]] },
  '7/8': { beats: 7, unit: 8, groupings: [[2, 2, 3], [3, 2, 2], [2, 3, 2]] },
  '9/8': { beats: 9, unit: 8, groupings: [[3, 3, 3], [2, 2, 2, 3]] },
  '12/8': { beats: 12, unit: 8, groupings: [[3, 3, 3, 3]] },
};

export function resolutionsFor(unit) {
  return unit === 4
    ? [
        { res: 1, name: 'Quarter notes' },
        { res: 2, name: 'Eighth notes' },
        { res: 4, name: 'Sixteenth notes' },
        { res: 3, name: 'Eighth-note triplets' },
        { res: 6, name: 'Sixteenth-note triplets' },
      ]
    : [
        { res: 1, name: 'Eighth notes' },
        { res: 2, name: 'Sixteenth notes' },
        { res: 3, name: 'Sixteenth-note triplets' },
      ];
}

const SUB_NAMES = {
  1: [''],
  2: ['', 'and'],
  3: ['', 'trip', 'let'],
  4: ['', 'e', 'and', 'a'],
  6: ['', 'la', 'li', 'and', 'la', 'li'],
};

export const sig = (song) => TIME_SIGS[song.timeSig];
export const barTicks = (song) => sig(song).beats * TPU;

export function groupIndexOf(song, beat) {
  // Returns the group number if this beat starts a group, else -1.
  if (sig(song).unit !== 8) return -1;
  let acc = 0;
  for (let g = 0; g < song.grouping.length; g++) {
    if (acc === beat) return g;
    acc += song.grouping[g];
  }
  return -1;
}

export function stepPosition(song, res, step) {
  const stT = TPU / res;
  const tick = step * stT;
  const bt = barTicks(song);
  const within = tick % bt;
  return {
    bar: Math.floor(tick / bt),
    beat: Math.floor(within / TPU),
    sub: Math.round((within % TPU) / stT),
    tick,
  };
}

// Spoken position. full=false gives only the subdivision word when inside the same beat.
export function posSpeech(song, res, pos, full = true) {
  if (pos.sub === 0) {
    let s = `beat ${pos.beat + 1}`;
    const g = groupIndexOf(song, pos.beat);
    if (g > 0) s = `group ${g + 1}, ${s}`;
    return s;
  }
  const word = SUB_NAMES[res][pos.sub];
  return full ? `${pos.beat + 1} ${word}` : word;
}

export function posShort(res, pos) {
  return pos.sub === 0 ? `${pos.beat + 1}` : `${pos.beat + 1} ${SUB_NAMES[res][pos.sub]}`;
}

export function degreeToMidi(song, deg, octave) {
  const steps = SCALES[song.scale].steps;
  const n = steps.length;
  const o = Math.floor(deg / n);
  const i = ((deg % n) + n) % n;
  return 12 * (octave + 1) + song.root + steps[i] + 12 * o;
}

export function midiSpeech(m) {
  return `${NOTE_SPEECH[m % 12]} ${Math.floor(m / 12) - 1}`;
}
export function midiDisplay(m) {
  return `${NOTE_DISPLAY[m % 12]}${Math.floor(m / 12) - 1}`;
}

function chordSteps(song) {
  const sc = SCALES[song.scale];
  return SCALES[sc.chordScale || song.scale].steps;
}

export function chordMidis(song, deg, octave, sevenths) {
  const steps = chordSteps(song);
  const tones = sevenths ? [0, 2, 4, 6] : [0, 2, 4];
  return tones.map((t) => {
    const d = deg + t;
    const o = Math.floor(d / 7);
    const i = ((d % 7) + 7) % 7;
    return 12 * (octave + 1) + song.root + steps[i] + 12 * o;
  });
}

export function chordName(song, deg, sevenths, display = false) {
  const m = chordMidis(song, deg, 4, sevenths);
  const third = m[1] - m[0];
  const fifth = m[2] - m[0];
  let q = 'major', qs = '';
  if (third === 3 && fifth === 7) { q = 'minor'; qs = 'm'; }
  else if (third === 3 && fifth === 6) { q = 'diminished'; qs = 'dim'; }
  else if (third === 4 && fifth === 8) { q = 'augmented'; qs = 'aug'; }
  if (sevenths) {
    const sev = m[3] - m[0];
    if (q === 'major' && sev === 11) { q = 'major 7'; qs = 'maj7'; }
    else if (q === 'major' && sev === 10) { q = 'dominant 7'; qs = '7'; }
    else if (q === 'minor' && sev === 10) { q = 'minor 7'; qs = 'm7'; }
    else if (q === 'minor' && sev === 11) { q = 'minor major 7'; qs = 'mMaj7'; }
    else if (q === 'diminished' && sev === 10) { q = 'half diminished'; qs = 'ø7'; }
    else if (q === 'diminished' && sev === 9) { q = 'diminished 7'; qs = 'dim7'; }
  }
  const pc = m[0] % 12;
  return display ? `${NOTE_DISPLAY[pc]}${qs}` : `${NOTE_SPEECH[pc]} ${q}`;
}

// Parse "1 5 6 4", "I V vi IV" or "1-4-5" into zero-based degrees.
export function parseProgression(text) {
  const romans = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7 };
  return text
    .split(/[\s,|\-]+/)
    .map((tok) => tok.trim().toLowerCase().replace(/[^0-9iv]/g, ''))
    .filter(Boolean)
    .map((tok) => (/^\d+$/.test(tok) ? parseInt(tok, 10) : romans[tok]))
    .filter((n) => n >= 1 && n <= 7)
    .map((n) => n - 1);
}
