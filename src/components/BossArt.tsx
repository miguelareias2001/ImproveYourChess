import type { ComponentChildren } from 'preact';
import type { MistakeCategory } from '../lib/types';

export type Mood = 'idle' | 'hit' | 'taunt';
export type BossCategory = Exclude<MistakeCategory, 'time'>;

/** As caras dos chefes: olhos e boca mudam com o humor (ferido: olhos fechados e boca aberta; troça: sorriso largo). */
function Face({ eyes, mouth, mood, ink = '#1b1b1f' }: { eyes: [number, number, number]; mouth: [number, number]; mood: Mood; ink?: string }) {
  const [a, b, y] = eyes;
  const [mx, my] = mouth;
  return (
    <g class="face" stroke={ink} stroke-width="3" stroke-linecap="round" fill="none">
      {mood === 'hit' ? (
        <>
          <path d={`M${a - 5} ${y - 4} l10 8 M${a + 5} ${y - 4} l-10 8 M${b - 5} ${y - 4} l10 8 M${b + 5} ${y - 4} l-10 8`} />
          <ellipse cx={mx} cy={my + 2} rx="5" ry="6" fill={ink} />
        </>
      ) : (
        <>
          <ellipse cx={a} cy={y} rx="6" ry="7" fill="#fff" stroke="none" />
          <ellipse cx={b} cy={y} rx="6" ry="7" fill="#fff" stroke="none" />
          <circle cx={a + 1} cy={y + 1} r="3" fill={ink} stroke="none" />
          <circle cx={b + 1} cy={y + 1} r="3" fill={ink} stroke="none" />
          <path d={mood === 'taunt' ? `M${mx - 10} ${my - 2} Q${mx} ${my + 12} ${mx + 10} ${my - 2}` : `M${mx - 7} ${my} H${mx + 7}`} fill={mood === 'taunt' ? '#fff' : 'none'} />
        </>
      )}
    </g>
  );
}

const thief = (mood: Mood) => (
  <>
    <path class="dark" d="M18 112C18 44 38 12 60 12s42 32 42 100z" />
    <ellipse class="skin" cx="60" cy="60" rx="26" ry="24" />
    <rect x="32" y="46" width="56" height="16" rx="8" fill="#1b1b1f" />
    <Face eyes={[49, 71, 54]} mouth={[60, 76]} mood={mood} ink="#fff" />
    <circle class="main" cx="88" cy="98" r="20" />
    <path d="M78 82q10-8 20 0" fill="none" stroke="#1b1b1f" stroke-width="4" stroke-linecap="round" />
    <circle cx="88" cy="73" r="5" fill="#f4f3f1" stroke="#1b1b1f" stroke-width="2" />
    <path d="M82 84q6-12 12 0z" fill="#f4f3f1" stroke="#1b1b1f" stroke-width="2" />
  </>
);

const illusionist = (mood: Mood) => (
  <>
    <path class="main" d="M12 114L30 66h60l18 48z" />
    <circle class="skin" cx="60" cy="64" r="22" />
    <rect class="dark" x="38" y="12" width="44" height="34" rx="3" />
    <rect class="accent" x="38" y="36" width="44" height="8" />
    <ellipse class="dark" cx="60" cy="47" rx="32" ry="7" />
    <Face eyes={[51, 69, 62]} mouth={[60, 76]} mood={mood} />
    <path d="M96 72L114 38" stroke="#1b1b1f" stroke-width="4" stroke-linecap="round" />
    <path class="accent" d="M114 26l3 8 8 1-6 5 2 8-7-4-7 4 2-8-6-5 8-1z" />
    <rect class="light" x="8" y="76" width="16" height="22" rx="2" transform="rotate(-14 16 87)" stroke="#1b1b1f" stroke-width="2" />
  </>
);

const guardian = (mood: Mood) => (
  <>
    <path class="accent" d="M58 32C48 8 80 0 86 22 76 14 66 20 60 32z" />
    <path class="steel" d="M30 74C30 30 90 30 90 74v24H30z" />
    <rect class="dark" x="36" y="56" width="48" height="18" rx="5" />
    <Face eyes={[50, 70, 64]} mouth={[60, 88]} mood={mood} ink="#f2c94c" />
    <path d="M44 100h32M44 108h32" stroke="#1b1b1f" stroke-width="3" opacity=".5" />
    <path class="main" d="M80 76h30v22c0 14-15 20-15 20s-15-6-15-20z" stroke="#1b1b1f" stroke-width="3" />
    <path d="M95 82v28M86 92h18" stroke="#f4f3f1" stroke-width="4" stroke-linecap="round" />
  </>
);

const labyrinth = (mood: Mood) => (
  <>
    <rect class="main" x="12" y="12" width="96" height="96" rx="14" />
    <path d="M24 24H96V96H24V40M36 52V84H84V36H36" fill="none" stroke="#1b1b1f" stroke-width="5" stroke-linejoin="round" opacity=".55" />
    <rect class="light" x="32" y="42" width="56" height="42" rx="10" />
    <Face eyes={[48, 72, 57]} mouth={[60, 74]} mood={mood} />
  </>
);

const GEARS = Array.from({ length: 12 }, (_, i) => i * 30);
const clockmaker = (mood: Mood) => (
  <>
    <rect class="dark" x="52" y="6" width="16" height="12" rx="3" />
    {GEARS.map((a) => <rect key={a} class="main" x="54" y="14" width="12" height="14" rx="3" transform={`rotate(${a} 60 62)`} />)}
    <circle class="main" cx="60" cy="62" r="44" />
    <circle class="light" cx="60" cy="62" r="34" />
    {GEARS.map((a) => <path key={a} d="M60 31v5" stroke="#1b1b1f" stroke-width="2" transform={`rotate(${a} 60 62)`} />)}
    <Face eyes={[49, 71, 58]} mouth={[60, 78]} mood={mood} />
    <circle cx="71" cy="59" r="11" fill="none" stroke="#b8860b" stroke-width="3" />
    <path d="M82 66q10 14 4 30" fill="none" stroke="#b8860b" stroke-width="2" />
  </>
);

const DRAW: Record<BossCategory, (mood: Mood) => ComponentChildren> = { hanging: thief, tactic: illusionist, opening: guardian, middlegame: labyrinth, endgame: clockmaker };

/** O chefe do padrão, desenhado em SVG. `silhouette`: só o contorno, para os que ainda não desbloqueaste. */
export function BossAvatar({ category, mood = 'idle', silhouette = false, size = 72 }: { category: BossCategory; mood?: Mood; silhouette?: boolean; size?: number }) {
  return (
    <svg class={`boss-art c-${category} ${mood}${silhouette ? ' silhouette' : ''}`} viewBox="0 0 120 120" width={size} height={size} role="img" aria-hidden="true">
      {DRAW[category](silhouette ? 'idle' : mood)}
    </svg>
  );
}

/** Escudos da armadura de hoje: no máximo 12 ícones (a proporção mantém-se), partidos primeiro os da direita. `popped`: nº de golpes dados, para a animação do último escudo partido repetir. */
export function Shields({ total, left, popped = 0 }: { total: number; left: number; popped?: number }) {
  const shown = Math.min(total, 12);
  const intact = total <= 12 ? left : Math.ceil((shown * left) / total);
  return (
    <div class="shields" aria-hidden="true">
      {Array.from({ length: shown }, (_, i) => (
        <svg key={i === intact ? `${i}-${popped}` : i} class={`shield ${i < intact ? 'on' : 'off'}${i === intact && popped ? ' pop' : ''}`} viewBox="0 0 20 24" width="18" height="22">
          <path d="M10 1l8 3v8c0 6-4 9-8 11-4-2-8-5-8-11V4z" />
          {i >= intact && <path class="crack" d="M10 3l-3 7 5 3-3 8" />}
        </svg>
      ))}
    </div>
  );
}
