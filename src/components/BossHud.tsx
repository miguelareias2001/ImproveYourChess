import type { ComponentChildren } from 'preact';
import { BossAvatar, type BossCategory, type Mood } from './BossArt';

/** O chefe por cima do tabuleiro: treme com um golpe, fala (provoca, reage) e mostra o que lhe resta (escudos ou vida). */
export function BossHud({ category, name, mood, say, shake, children }: { category: BossCategory; name: string; mood: Mood; say: string; shake: number; children: ComponentChildren }) {
  return (
    <div class="boss-hud">
      <div class={shake ? 'boss-fig shake' : 'boss-fig'} key={shake}>
        <BossAvatar category={category} mood={mood} size={64} />
      </div>
      <div class="boss-talk">
        <b class="small">{name}</b>
        <div class="boss-bubble" role="status">{say}</div>
        {children}
      </div>
    </div>
  );
}
