// Sound engine: every instrument is synthesized live with the Web Audio API.
// Each voice takes (ac, out, ...) so the same code serves live playback and offline export.

export const DRUMS = {
  kick: 'Kick',
  snare: 'Snare',
  clap: 'Clap',
  rim: 'Rim click',
  closedHat: 'Closed hi-hat',
  openHat: 'Open hi-hat',
  tomLow: 'Low tom',
  tomMid: 'Mid tom',
  tomHigh: 'High tom',
  crash: 'Crash cymbal',
  ride: 'Ride cymbal',
  shaker: 'Shaker',
  cowbell: 'Cowbell',
};

export const KITS = {
  punchy: { name: 'Punchy hip-hop', kickStart: 160, kickEnd: 48, kickSweep: 0.09, kickDecay: 0.45, kickClick: 1, snareDecay: 0.2, snareTone: 1, hatDecay: 0.05, tom: 1, brush: false, gain: 1 },
  rock: { name: 'Tight rock', kickStart: 190, kickEnd: 55, kickSweep: 0.05, kickDecay: 0.32, kickClick: 1.4, snareDecay: 0.17, snareTone: 1.3, hatDecay: 0.04, tom: 1.1, brush: false, gain: 1 },
  electronic: { name: '808 electronic', kickStart: 115, kickEnd: 42, kickSweep: 0.12, kickDecay: 1.1, kickClick: 0.4, snareDecay: 0.24, snareTone: 0.8, hatDecay: 0.06, tom: 0.85, brush: false, gain: 1 },
  brushes: { name: 'Soft jazz brushes', kickStart: 120, kickEnd: 50, kickSweep: 0.06, kickDecay: 0.3, kickClick: 0.2, snareDecay: 0.32, snareTone: 0, hatDecay: 0.05, tom: 0.9, brush: true, gain: 0.8 },
};

export const MELODIC = {
  synthBass: { name: 'Synth bass', family: 'Bass', octave: 2 },
  pluckBass: { name: 'Electric bass', family: 'Bass', octave: 2 },
  subBass: { name: 'Sub bass', family: 'Bass', octave: 2 },
  ePiano: { name: 'Electric piano', family: 'Keys', octave: 3 },
  organ: { name: 'Organ', family: 'Keys', octave: 3 },
  piano: { name: 'Piano', family: 'Keys', octave: 4 },
  guitar: { name: 'Guitar', family: 'Plucked strings', octave: 3 },
  harp: { name: 'Harp', family: 'Plucked strings', octave: 4 },
  marimba: { name: 'Marimba', family: 'Mallets and bells', octave: 4 },
  vibes: { name: 'Vibraphone', family: 'Mallets and bells', octave: 4 },
  musicBox: { name: 'Music box', family: 'Mallets and bells', octave: 5 },
  bells: { name: 'Chimes', family: 'Mallets and bells', octave: 5 },
  pad: { name: 'Warm pad', family: 'Pads and leads', octave: 3 },
  strings: { name: 'String pad', family: 'Pads and leads', octave: 4 },
  lead: { name: 'Synth lead', family: 'Pads and leads', octave: 4 },
};

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

// ---------- shared helpers ----------
const noiseCache = new WeakMap();
function noiseBuffer(ac) {
  let b = noiseCache.get(ac);
  if (!b) {
    const len = ac.sampleRate * 2;
    b = ac.createBuffer(1, len, ac.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    noiseCache.set(ac, b);
  }
  return b;
}
function noise(ac, t, dur) {
  const s = ac.createBufferSource();
  s.buffer = noiseBuffer(ac);
  s.loop = true;
  s.start(t, Math.random() * 1.5);
  s.stop(t + dur + 0.05);
  return s;
}
function filter(ac, type, freq, q = 1) {
  const f = ac.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  return f;
}
// Percussive envelope: quick attack, exponential decay.
function perc(ac, out, t, peak, attack, decay) {
  const g = ac.createGain();
  const p = Math.max(peak, 0.0002);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(p, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  g.connect(out);
  return g;
}
function osc(ac, type, freq, t, stop) {
  const o = ac.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  o.start(t);
  o.stop(stop);
  return o;
}
// Sustained envelope: attack, decay to sustain, hold until t+dur, then release.
function adsr(ac, out, t, dur, peak, a, d, s, r) {
  const g = ac.createGain();
  const p = Math.max(peak, 0.0002);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(p, t + a);
  g.gain.setTargetAtTime(p * s, t + a, Math.max(d, 0.001) / 3);
  const rel = t + Math.max(dur, a + 0.01);
  g.gain.setTargetAtTime(0, rel, Math.max(r, 0.005) / 4);
  g.connect(out);
  return { g, end: rel + r + 0.1 };
}
function metallic(ac, t, end) {
  const mix = ac.createGain();
  mix.gain.value = 0.18;
  for (const ratio of [2, 3, 4.16, 5.43, 6.79, 8.21]) osc(ac, 'square', 40 * ratio, t, end).connect(mix);
  return mix;
}

// ---------- drums ----------
export function playDrum(ac, out, id, t, vel, kit) {
  const k = kit || KITS.punchy;
  const v = vel * k.gain;
  switch (id) {
    case 'kick': {
      const o = ac.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(k.kickStart, t);
      o.frequency.exponentialRampToValueAtTime(k.kickEnd, t + k.kickSweep);
      o.connect(perc(ac, out, t, v * 1.1, 0.002, k.kickDecay));
      o.start(t);
      o.stop(t + k.kickDecay + 0.1);
      noise(ac, t, 0.02).connect(filter(ac, 'highpass', 2500)).connect(perc(ac, out, t, v * 0.25 * k.kickClick, 0.001, 0.015));
      break;
    }
    case 'snare': {
      if (k.brush) {
        noise(ac, t, 0.4).connect(filter(ac, 'bandpass', 3200, 0.6)).connect(perc(ac, out, t, v * 0.35, 0.02, 0.3));
      } else {
        noise(ac, t, k.snareDecay).connect(filter(ac, 'highpass', 1400)).connect(perc(ac, out, t, v * 0.6, 0.001, k.snareDecay));
        const o = ac.createOscillator();
        o.type = 'triangle';
        o.frequency.setValueAtTime(210, t);
        o.frequency.exponentialRampToValueAtTime(150, t + 0.08);
        o.connect(perc(ac, out, t, v * 0.5 * k.snareTone, 0.001, 0.1));
        o.start(t);
        o.stop(t + 0.2);
      }
      break;
    }
    case 'clap': {
      const g = ac.createGain();
      g.gain.setValueAtTime(0, t);
      for (let i = 0; i < 3; i++) {
        g.gain.setValueAtTime(v * 0.7, t + i * 0.011);
        g.gain.linearRampToValueAtTime(v * 0.08, t + i * 0.011 + 0.009);
      }
      g.gain.setValueAtTime(v * 0.7, t + 0.034);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.034 + 0.2);
      g.connect(out);
      noise(ac, t, 0.3).connect(filter(ac, 'bandpass', 1200, 1.2)).connect(g);
      break;
    }
    case 'rim': {
      osc(ac, 'square', 820, t, t + 0.05).connect(filter(ac, 'bandpass', 1700, 3)).connect(perc(ac, out, t, v * 0.45, 0.001, 0.03));
      noise(ac, t, 0.02).connect(filter(ac, 'highpass', 4000)).connect(perc(ac, out, t, v * 0.15, 0.001, 0.01));
      break;
    }
    case 'closedHat':
    case 'openHat': {
      const open = id === 'openHat';
      const decay = open ? 0.38 : k.hatDecay;
      const g = perc(ac, out, t, v * (k.brush ? 0.25 : 0.4), 0.001, decay);
      const end = t + decay + 0.1;
      metallic(ac, t, end).connect(filter(ac, 'bandpass', 10000, 1)).connect(filter(ac, 'highpass', 7000)).connect(g);
      noise(ac, t, decay).connect(filter(ac, 'highpass', 8000)).connect(g);
      // Hi-hat choke: a closed hat cuts off a ringing open hat.
      if (open) ac.__openHat = { g, end };
      else if (ac.__openHat && ac.__openHat.end > t) {
        const og = ac.__openHat.g.gain;
        og.cancelScheduledValues(t);
        og.setTargetAtTime(0.0001, t, 0.008);
        ac.__openHat = null;
      }
      break;
    }
    case 'tomLow':
    case 'tomMid':
    case 'tomHigh': {
      const f = { tomLow: 95, tomMid: 135, tomHigh: 185 }[id] * k.tom;
      const o = ac.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(f, t);
      o.frequency.exponentialRampToValueAtTime(f * 0.62, t + 0.35);
      o.connect(perc(ac, out, t, v * 0.8, 0.002, 0.45));
      o.start(t);
      o.stop(t + 0.6);
      noise(ac, t, 0.03).connect(filter(ac, 'lowpass', 3000)).connect(perc(ac, out, t, v * 0.1, 0.001, 0.02));
      break;
    }
    case 'crash': {
      noise(ac, t, 1.8).connect(filter(ac, 'highpass', 4500)).connect(perc(ac, out, t, v * 0.32, 0.002, 1.7));
      metallic(ac, t, t + 1.4).connect(filter(ac, 'bandpass', 6000, 0.8)).connect(perc(ac, out, t, v * 0.25, 0.002, 1.2));
      break;
    }
    case 'ride': {
      metallic(ac, t, t + 1).connect(filter(ac, 'bandpass', 7200, 1.5)).connect(perc(ac, out, t, v * 0.3, 0.001, 0.9));
      osc(ac, 'sine', 3100, t, t + 0.5).connect(perc(ac, out, t, v * 0.05, 0.001, 0.35));
      noise(ac, t, 0.5).connect(filter(ac, 'highpass', 9000)).connect(perc(ac, out, t, v * 0.06, 0.001, 0.4));
      break;
    }
    case 'shaker': {
      noise(ac, t, 0.12).connect(filter(ac, 'bandpass', 7000, 1)).connect(perc(ac, out, t, v * 0.35, 0.015, 0.06));
      break;
    }
    case 'cowbell': {
      const g = perc(ac, out, t, v * 0.35, 0.001, 0.35);
      const bp = filter(ac, 'bandpass', 1000, 1.5);
      bp.connect(g);
      osc(ac, 'square', 540, t, t + 0.4).connect(bp);
      osc(ac, 'square', 800, t, t + 0.4).connect(bp);
      break;
    }
  }
}

// ---------- plucked strings (Karplus-Strong, precomputed) ----------
const ksCache = new Map();
const ksBufCache = new WeakMap();
function ksBuffer(ac, midi, bright) {
  const key = `${ac.sampleRate}|${midi}|${bright}`;
  let map = ksBufCache.get(ac);
  if (!map) { map = new Map(); ksBufCache.set(ac, map); }
  if (map.has(key)) return map.get(key);
  let data = ksCache.get(key);
  if (!data) {
    const sr = ac.sampleRate;
    const len = Math.floor(sr * 2.5);
    data = new Float32Array(len);
    const N = Math.max(2, Math.round(sr / mtof(midi)));
    const damp = bright ? 0.998 : 0.994;
    for (let i = 0; i < N; i++) data[i] = Math.random() * 2 - 1;
    // Smooth the initial burst a little for a softer pick.
    for (let i = 1; i < N; i++) data[i] = data[i] * 0.6 + data[i - 1] * 0.4;
    for (let i = N; i < len; i++) data[i] = damp * 0.5 * (data[i - N] + data[i - N + 1]);
    ksCache.set(key, data);
  }
  const buf = ac.createBuffer(1, data.length, ac.sampleRate);
  buf.copyToChannel(data, 0);
  map.set(key, buf);
  return buf;
}

// ---------- melodic instruments ----------
export function playNote(ac, out, inst, midi, t, dur, vel) {
  const f = mtof(midi);
  switch (inst) {
    case 'synthBass': {
      const { g, end } = adsr(ac, out, t, dur, vel * 0.42, 0.005, 0.2, 0.7, 0.08);
      const lp = filter(ac, 'lowpass', 200, 7);
      lp.frequency.setValueAtTime(220, t);
      lp.frequency.exponentialRampToValueAtTime(1500, t + 0.012);
      lp.frequency.setTargetAtTime(320, t + 0.012, 0.08);
      lp.connect(g);
      osc(ac, 'sawtooth', f, t, end).connect(lp);
      const sub = ac.createGain(); sub.gain.value = 0.5; sub.connect(lp);
      osc(ac, 'square', f / 2, t, end).connect(sub);
      break;
    }
    case 'pluckBass': {
      const { g, end } = adsr(ac, out, t, dur, vel * 0.65, 0.003, 0.45, 0.3, 0.06);
      const lp = filter(ac, 'lowpass', 900, 2);
      lp.frequency.setValueAtTime(1300, t);
      lp.frequency.setTargetAtTime(420, t, 0.12);
      lp.connect(g);
      osc(ac, 'triangle', f, t, end).connect(lp);
      const h = ac.createGain(); h.gain.value = 0.35; h.connect(lp);
      osc(ac, 'sawtooth', f, t, end).connect(h);
      break;
    }
    case 'subBass': {
      const { g, end } = adsr(ac, out, t, dur, vel * 0.75, 0.01, 0.2, 0.9, 0.08);
      const ws = ac.createWaveShaper();
      const curve = new Float32Array(256);
      for (let i = 0; i < 256; i++) { const x = i / 128 - 1; curve[i] = Math.tanh(x * 1.8); }
      ws.curve = curve;
      ws.connect(g);
      osc(ac, 'sine', f, t, end).connect(ws);
      break;
    }
    case 'ePiano': {
      const { g, end } = adsr(ac, out, t, dur, vel * 0.38, 0.002, 1.4, 0.25, 0.3);
      const car = osc(ac, 'sine', f, t, end);
      const mod = osc(ac, 'sine', f, t, end);
      const idx = ac.createGain();
      idx.gain.setValueAtTime(f * 2.2, t);
      idx.gain.setTargetAtTime(f * 0.25, t, 0.25);
      mod.connect(idx).connect(car.frequency);
      car.connect(g);
      osc(ac, 'sine', f * 14, t, t + 0.3).connect(perc(ac, g, t, vel * 0.12, 0.001, 0.15));
      break;
    }
    case 'organ': {
      const { g, end } = adsr(ac, out, t, dur, vel * 0.22, 0.008, 0.05, 1, 0.06);
      const trem = ac.createGain(); trem.gain.value = 1; trem.connect(g);
      const lfo = osc(ac, 'sine', 6.2, t, end);
      const depth = ac.createGain(); depth.gain.value = 0.12;
      lfo.connect(depth).connect(trem.gain);
      [[1, 0.5], [2, 0.35], [3, 0.22], [4, 0.15], [6, 0.08]].forEach(([r, a]) => {
        const pg = ac.createGain(); pg.gain.value = a; pg.connect(trem);
        osc(ac, 'sine', f * r, t, end).connect(pg);
      });
      noise(ac, t, 0.01).connect(filter(ac, 'bandpass', 2500)).connect(perc(ac, g, t, 0.08, 0.001, 0.008));
      break;
    }
    case 'piano': {
      const master = ac.createGain(); master.gain.value = vel * 0.3; master.connect(out);
      const sustainScale = midi < 48 ? 1.6 : midi < 64 ? 1.2 : 0.8;
      const rel = t + Math.max(dur, 0.05);
      for (let n = 1; n <= 8; n++) {
        const pf = f * n * (1 + 0.0004 * n * n);
        if (pf > 16000) break;
        const g = ac.createGain();
        const amp = 1 / Math.pow(n, 1.4);
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(amp, t + 0.003);
        g.gain.setTargetAtTime(0, t + 0.003, (sustainScale * 0.9) / Math.sqrt(n));
        g.gain.setTargetAtTime(0, rel, 0.06);
        g.connect(master);
        osc(ac, 'sine', pf, t, rel + 0.5).connect(g);
      }
      noise(ac, t, 0.02).connect(filter(ac, 'lowpass', 2500)).connect(perc(ac, master, t, 0.15, 0.001, 0.02));
      break;
    }
    case 'guitar':
    case 'harp': {
      const bright = inst === 'harp';
      const src = ac.createBufferSource();
      src.buffer = ksBuffer(ac, midi, bright);
      const g = ac.createGain();
      g.gain.value = vel * (bright ? 0.55 : 0.6);
      const ring = bright ? Math.max(dur, 1.6) : Math.max(dur, 0.12);
      g.gain.setTargetAtTime(0, t + ring, bright ? 0.25 : 0.05);
      const lp = filter(ac, 'lowpass', bright ? 6000 : 3800, 0.7);
      src.connect(lp).connect(g).connect(out);
      src.start(t);
      src.stop(t + Math.min(2.5, ring + 1));
      break;
    }
    case 'marimba': {
      const g = ac.createGain(); g.gain.value = vel * 0.55; g.connect(out);
      const end = t + 1.2;
      osc(ac, 'sine', f, t, end).connect(perc(ac, g, t, 1, 0.001, 0.6));
      osc(ac, 'sine', f * 3.93, t, end).connect(perc(ac, g, t, 0.3, 0.001, 0.08));
      osc(ac, 'sine', f * 9.2, t, t + 0.1).connect(perc(ac, g, t, 0.06, 0.001, 0.02));
      break;
    }
    case 'vibes': {
      const { g, end } = adsr(ac, out, t, Math.max(dur, 0.6), vel * 0.35, 0.002, 1.5, 0.35, 0.6);
      const trem = ac.createGain(); trem.gain.value = 0.8; trem.connect(g);
      const lfo = osc(ac, 'sine', 5.5, t, end);
      const depth = ac.createGain(); depth.gain.value = 0.25;
      lfo.connect(depth).connect(trem.gain);
      osc(ac, 'sine', f, t, end).connect(trem);
      const h = ac.createGain(); h.gain.value = 0.12; h.connect(trem);
      osc(ac, 'sine', f * 4, t, end).connect(h);
      break;
    }
    case 'musicBox': {
      const g = ac.createGain(); g.gain.value = vel * 0.32; g.connect(out);
      const end = t + 2;
      osc(ac, 'sine', f, t, end).connect(perc(ac, g, t, 1, 0.001, 1.3));
      osc(ac, 'sine', f * 4, t, end).connect(perc(ac, g, t, 0.25, 0.001, 0.5));
      osc(ac, 'sine', f * 5.4, t, end).connect(perc(ac, g, t, 0.1, 0.001, 0.25));
      break;
    }
    case 'bells': {
      const end = t + 3.5;
      const g = perc(ac, out, t, vel * 0.25, 0.002, 3);
      const car = osc(ac, 'sine', f, t, end);
      const mod = osc(ac, 'sine', f * 3.5, t, end);
      const idx = ac.createGain();
      idx.gain.setValueAtTime(f * 4, t);
      idx.gain.setTargetAtTime(0, t, 0.8);
      mod.connect(idx).connect(car.frequency);
      car.connect(g);
      break;
    }
    case 'pad': {
      const { g, end } = adsr(ac, out, t, dur, vel * 0.14, 0.35, 0.5, 0.85, 0.9);
      const lp = filter(ac, 'lowpass', 1300, 1);
      lp.connect(g);
      for (const c of [-9, 0, 9]) { const o = osc(ac, 'sawtooth', f, t, end); o.detune.value = c; o.connect(lp); }
      const lfo = osc(ac, 'sine', 0.3, t, end);
      const d = ac.createGain(); d.gain.value = 350;
      lfo.connect(d).connect(lp.frequency);
      break;
    }
    case 'strings': {
      const { g, end } = adsr(ac, out, t, dur, vel * 0.12, 0.28, 0.4, 0.9, 0.55);
      const lp = filter(ac, 'lowpass', 2800, 0.7);
      lp.connect(g);
      const vib = osc(ac, 'sine', 5, t, end);
      const vd = ac.createGain();
      vd.gain.setValueAtTime(0, t);
      vd.gain.linearRampToValueAtTime(5, t + 0.5);
      vib.connect(vd);
      for (const [c, mult, a] of [[-6, 1, 1], [6, 1, 1], [0, 2, 0.3]]) {
        const o = osc(ac, 'sawtooth', f * mult, t, end);
        o.detune.value = c;
        vd.connect(o.detune);
        const pg = ac.createGain(); pg.gain.value = a;
        o.connect(pg).connect(lp);
      }
      break;
    }
    case 'lead': {
      const { g, end } = adsr(ac, out, t, dur, vel * 0.18, 0.01, 0.1, 0.8, 0.12);
      const lp = filter(ac, 'lowpass', 3500, 2);
      lp.connect(g);
      const vib = osc(ac, 'sine', 5.5, t, end);
      const vd = ac.createGain();
      vd.gain.setValueAtTime(0, t);
      vd.gain.setValueAtTime(0, t + 0.25);
      vd.gain.linearRampToValueAtTime(12, t + 0.5);
      vib.connect(vd);
      for (const [type, c] of [['sawtooth', -5], ['square', 5]]) {
        const o = osc(ac, type, f, t, end);
        o.detune.value = c;
        vd.connect(o.detune);
        o.connect(lp);
      }
      break;
    }
  }
}

export function playClick(ac, out, t, level) {
  // level: 2 = bar downbeat, 1 = group start, 0 = other beats
  const f = level === 2 ? 1760 : level === 1 ? 1320 : 990;
  osc(ac, 'sine', f, t, t + 0.06).connect(perc(ac, out, t, level === 2 ? 0.5 : 0.3, 0.001, 0.04));
}

// ---------- mix bus ----------
function impulse(ac, seconds, decay) {
  const len = Math.floor(ac.sampleRate * seconds);
  const buf = ac.createBuffer(2, len, ac.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}

export function buildBus(ac) {
  const master = ac.createGain();
  master.gain.value = 0.8;
  const comp = ac.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.knee.value = 8;
  comp.ratio.value = 3;
  comp.attack.value = 0.004;
  comp.release.value = 0.2;
  master.connect(comp).connect(ac.destination);
  const verb = ac.createConvolver();
  verb.buffer = impulse(ac, 2.4, 2.6);
  const verbOut = ac.createGain();
  verbOut.gain.value = 0.55;
  verb.connect(verbOut).connect(master);
  const click = ac.createGain();
  click.gain.value = 0.9;
  click.connect(comp);
  return { master, verb, click };
}

export function makeStrip(ac, bus) {
  const input = ac.createGain();
  const pan = ac.createStereoPanner();
  const send = ac.createGain();
  input.connect(pan).connect(bus.master);
  pan.connect(send).connect(bus.verb);
  return { input, pan, send };
}

export function setStrip(strip, track) {
  strip.input.gain.value = track.volume;
  strip.pan.pan.value = track.pan;
  strip.send.gain.value = track.reverb;
}

// ---------- WAV encoding ----------
export function encodeWav(buffer) {
  const ch = buffer.numberOfChannels;
  const len = buffer.length;
  const data = new DataView(new ArrayBuffer(44 + len * ch * 2));
  const w = (o, s) => { for (let i = 0; i < s.length; i++) data.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); data.setUint32(4, 36 + len * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, ch, true);
  data.setUint32(24, buffer.sampleRate, true); data.setUint32(28, buffer.sampleRate * ch * 2, true);
  data.setUint16(32, ch * 2, true); data.setUint16(34, 16, true); w(36, 'data'); data.setUint32(40, len * ch * 2, true);
  const chans = [];
  for (let c = 0; c < ch; c++) chans.push(buffer.getChannelData(c));
  let peak = 0;
  for (const c of chans) for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(c[i]));
  const norm = peak > 0.99 ? 0.99 / peak : 1;
  let o = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < ch; c++) {
      const s = Math.max(-1, Math.min(1, chans[c][i] * norm));
      data.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      o += 2;
    }
  }
  return new Blob([data], { type: 'audio/wav' });
}
