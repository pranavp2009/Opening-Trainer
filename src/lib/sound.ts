let ctx: AudioContext | null = null;

function tone(freq: number, dur: number, type: OscillatorType = "sine", gain = 0.06, delay = 0) {
  try {
    ctx = ctx ?? new (window.AudioContext || (window as any).webkitAudioContext)();
    const t0 = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(ctx.destination);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
  } catch {
    /* audio unavailable */
  }
}

export const sounds = {
  move: () => tone(220, 0.08, "triangle", 0.08),
  correct: () => tone(660, 0.12, "sine", 0.05),
  wrong: () => {
    tone(196, 0.16, "sawtooth", 0.035);
  },
  complete: () => {
    tone(523, 0.14, "sine", 0.05);
    tone(659, 0.14, "sine", 0.05, 0.1);
    tone(784, 0.25, "sine", 0.05, 0.2);
  },
};
