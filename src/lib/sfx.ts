/** Sons dos chefes, sintetizados no browser (sem ficheiros de áudio), e vibração no telemóvel. */
export type Sfx = 'hit' | 'miss' | 'break' | 'win' | 'lose';

let ctx: AudioContext | undefined;

/** Uma nota: frequência que desliza de `f0` para `f1` em `dur` segundos, a começar `at` segundos depois. */
function tone(a: AudioContext, type: OscillatorType, f0: number, f1: number, dur: number, at = 0, vol = 0.2) {
  const t0 = a.currentTime + at;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t0);
  o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  o.connect(g).connect(a.destination);
  o.start(t0);
  o.stop(t0 + dur);
}

const SOUNDS: Record<Sfx, (a: AudioContext) => void> = {
  hit: (a) => { tone(a, 'square', 220, 70, 0.12, 0, 0.15); tone(a, 'triangle', 880, 440, 0.08, 0, 0.12); },
  miss: (a) => tone(a, 'sawtooth', 160, 90, 0.25, 0, 0.12),
  break: (a) => { tone(a, 'square', 660, 990, 0.08); tone(a, 'square', 990, 1320, 0.12, 0.08, 0.15); },
  win: (a) => [523, 659, 784, 1047].forEach((f, i) => tone(a, 'triangle', f, f, 0.18, i * 0.11, 0.18)),
  lose: (a) => [392, 330, 262].forEach((f, i) => tone(a, 'triangle', f, f * 0.97, 0.25, i * 0.16, 0.15)),
};

const BUZZ: Record<Sfx, number | number[]> = { hit: 25, miss: [40, 40, 40], break: [30, 30, 60], win: [60, 40, 120], lose: 200 };

/** Toca um som e vibra; sem som nas definições (ou sem Web Audio) não faz nada. */
export function sfx(s: Sfx, on: boolean) {
  if (!on) return;
  if (!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) navigator.vibrate?.(BUZZ[s]);
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') ctx.resume();
    SOUNDS[s](ctx);
  } catch {
    // sem áudio (p.ex. browser antigo): fica só a vibração
  }
}
