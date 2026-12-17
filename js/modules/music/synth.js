// Loop Band - the four instruments, synthesized with Web Audio (no sound files: nothing to download,
// works offline). Every note is from the C pentatonic scale and every voice is short, so layers never
// smear into each other. All voices go through one bus: a gain (pre-balanced levels) and a
// compressor used as a limiter, so four layers at once never clip or get harsh.
//
//   const band = createSynth(audioContext());   // null when Web Audio is missing
//   band.play('bells', 3, when);                // layer, step value (1 = hit / 1-5 = note), audio time
//   band.close();                               // disconnects the bus (on unmount)

// C pentatonic: C D E G A. Bass in octave 3 (audible on tablet speakers), with a sine an octave below, bells in octave 5.
const SCALE = [0, 2, 4, 7, 9];
const C3 = 130.813;
const C5 = 523.251;
const noteHz = (base, n) => base * 2 ** (SCALE[(n - 1) % 5] / 12);

/** Frequencies of the 5 notes for a notes layer (for tests and the editor's note colors). */
export const NOTE_HZ = {
  bass: [1, 2, 3, 4, 5].map((n) => noteHz(C3, n)),
  bells: [1, 2, 3, 4, 5].map((n) => noteHz(C5, n)),
};

export function createSynth(ac) {
  if (!ac) return null;
  const bus = ac.createGain();
  bus.gain.value = 0.7;
  let limiter = null;
  try {
    limiter = ac.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.15;
    bus.connect(limiter);
    limiter.connect(ac.destination);
  } catch {
    bus.connect(ac.destination);
  }
  let noiseBuf = null;
  const noise = () => {
    if (!noiseBuf) {
      noiseBuf = ac.createBuffer(1, Math.floor(ac.sampleRate * 0.4), ac.sampleRate);
      const ch = noiseBuf.getChannelData(0);
      for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
    }
    const s = ac.createBufferSource();
    s.buffer = noiseBuf;
    return s;
  };
  const env = (t, peak, attack, decay) => {
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    g.connect(bus);
    return g;
  };
  const osc = (type, hz, t, dur, out) => {
    const o = ac.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(hz, t);
    o.connect(out);
    o.start(t);
    o.stop(t + dur + 0.05);
    return o;
  };

  const VOICES = {
    // a soft kick: a sine that drops in pitch
    drum(t) {
      const g = env(t, 0.9, 0.004, 0.32);
      const o = osc('sine', 150, t, 0.36, g);
      o.frequency.exponentialRampToValueAtTime(48, t + 0.3);
    },
    // a clap: a burst of band-passed noise with a tiny flutter at the start
    clap(t) {
      const f = ac.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 1500;
      f.Q.value = 0.9;
      const g = env(t, 0.42, 0.002, 0.16);
      f.connect(g);
      const s = noise();
      s.connect(f);
      s.start(t);
      s.stop(t + 0.22);
    },
    // a round bass: triangle + sine an octave down, low-passed
    bass(t, n) {
      const hz = noteHz(C3, n);
      const f = ac.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 900;
      const g = env(t, 0.38, 0.01, 0.3);
      f.connect(g);
      osc('triangle', hz, t, 0.34, f);
      osc('sine', hz / 2, t, 0.34, f);
    },
    // bells: a sine with a quiet bright overtone, ringing a little longer
    bells(t, n) {
      const hz = noteHz(C5, n);
      const g = env(t, 0.2, 0.005, 0.55);
      osc('sine', hz, t, 0.6, g);
      const g2 = env(t, 0.05, 0.003, 0.2);
      osc('sine', hz * 3, t, 0.25, g2);
    },
  };

  return {
    /** Play layer `id` with step value v (1 = hit; 1-5 = a note) at audio time `when` (default: now). */
    play(id, v, when) {
      if (!VOICES[id] || !v) return;
      const t = Math.max(ac.currentTime, Number.isFinite(when) ? when : ac.currentTime);
      try { VOICES[id](t, v); } catch { /* audio is best-effort */ }
    },
    get now() { return ac.currentTime; },
    get running() { return ac.state === 'running'; },
    resume() { if (ac.state !== 'running') ac.resume().catch(() => {}); },
    close() {
      try { bus.disconnect(); } catch { /* ignore */ }
      try { limiter && limiter.disconnect(); } catch { /* ignore */ }
    },
  };
}
