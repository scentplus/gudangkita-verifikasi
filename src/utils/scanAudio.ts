let sharedCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  try {
    if (sharedCtx && sharedCtx.state !== 'closed') return sharedCtx;
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    sharedCtx = new Ctx();
    return sharedCtx;
  } catch {
    return null;
  }
}

export function unlockAudio(): void {
  const ctx = getCtx();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
    const buf = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start(0);
  } catch {
    // ignore
  }
}

export function playFeedback(kind: 'step' | 'complete' | 'error', enabled: boolean): void {
  try {
    if (navigator.vibrate) {
      if (kind === 'step') navigator.vibrate(45);
      else if (kind === 'complete') navigator.vibrate([60, 40, 90]);
      else navigator.vibrate([130, 60, 130]);
    }
  } catch {
    // ignore
  }
  if (!enabled) return;

  const ctx = getCtx();
  if (!ctx) return;

  const run = () => {
    try {
      const now = ctx.currentTime;
      const tone = (freq: number, offset: number, dur: number, type: OscillatorType, vol: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now + offset);
        gain.gain.setValueAtTime(vol, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + dur);
      };

      if (kind === 'step') {
        tone(1280, 0, 0.08, 'triangle', 0.35);
      } else if (kind === 'complete') {
        tone(1180, 0, 0.08, 'triangle', 0.36);
        tone(1560, 0.09, 0.09, 'triangle', 0.38);
        tone(1980, 0.19, 0.13, 'triangle', 0.4);
      } else {
        tone(240, 0, 0.14, 'sawtooth', 0.3);
        tone(175, 0.16, 0.18, 'sawtooth', 0.3);
      }
    } catch {
      // ignore
    }
  };

  if (ctx.state === 'suspended') void ctx.resume().then(run).catch(() => {});
  else run();
}
