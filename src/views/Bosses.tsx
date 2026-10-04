import { useEffect, useState } from 'preact/hooks';
import { useApp } from '../app';
import { BossAvatar, Shields, type BossCategory } from '../components/BossArt';
import { bossBoard, DUEL_LIFE, DUEL_PLIES, duelPositions, duelReady, duelStatus, MEMORIZED_DAYS, winsNeeded, type BossRow } from '../lib/boss';
import { date, t } from '../lib/i18n';
import { bossName, patternDetail, patternKey, patternTitle, trendText } from '../lib/patterns';
import { allMistakes, analysedGames, bossStates, mistakeLogsToday, putBoss } from '../lib/store';
import type { Mistake } from '../lib/types';

const UPCOMING = 3;

/** Chefes: os teus padrões de erro mais caros, vencidos com memória, em jogo e nas partidas reais. */
export function BossesView() {
  const { tab, dataVersion } = useApp();
  const [board, setBoard] = useState<(ReturnType<typeof bossBoard> & { mistakes: Mistake[] }) | null>(null);

  useEffect(() => {
    (async () => {
      const [mistakes, games, states, logs] = await Promise.all([allMistakes(), analysedGames(), bossStates(), mistakeLogsToday()]);
      const b = bossBoard(mistakes, games, states, new Date(), logs);
      // grava o que as partidas e a memória mudaram (troféu dourado, regresso ou o lugar de um chefe novo no caminho)
      for (const r of [...b.active, ...b.defeated]) if (r.s.updatedAt && r.s !== states.get(r.s.key)) await putBoss(r.s);
      setBoard({ ...b, mistakes });
    })();
  }, [dataVersion]);

  if (!board) return <div class="page" />;
  const none = !board.active.length && !board.defeated.length;
  return (
    <div class="page">
      <h1 class="page-title">{t('app.tab.bosses')}</h1>
      {none ? (
        <div class="card hero">
          <div class="end-emoji">⚔️</div>
          <h2>{t('boss.emptyTitle')}</h2>
          <p class="muted">{t('boss.emptyText')}</p>
          <button class="primary big" onClick={() => tab({ name: 'games' })}>{t('home.importGames')}</button>
        </div>
      ) : (
        <p class="muted">{board.active.length ? t('boss.intro') : t('boss.allDefeated')}</p>
      )}
      {/* o caminho sobe: troféus em baixo, os chefes ativos no meio (o mais antigo em baixo), os próximos bloqueados em cima */}
      <div class="boss-path">
        {[...board.upcoming.slice(0, UPCOMING)].reverse().map((r, i) => <LockedBoss key={patternKey(r.p)} r={r} more={i === 0 ? board.upcoming.length - UPCOMING : 0} />)}
        {[...board.active].reverse().map((r) => <BossCard key={patternKey(r.p)} r={r} mistakes={board.mistakes} />)}
        {board.defeated.length > 0 && (
          <section>
            <h2 class="section-title">{t('boss.defeated')}</h2>
            {board.defeated.map((r) => <TrophyCard key={patternKey(r.p)} r={r} />)}
          </section>
        )}
      </div>
    </div>
  );
}

function BossCard({ r, mistakes }: { r: BossRow; mistakes: Mistake[] }) {
  const { go } = useApp();
  const life = Math.round(r.life * 100);
  const positions = duelPositions(mistakes, r.p);
  const duelOpen = duelReady(r.life) && positions.length > 0;
  const lost = duelStatus(r.s.duel, positions.length) === 'lost';

  function duel(at: number) {
    const m = positions[at];
    go({ name: 'play', fen: m.fen, color: m.color, ply: m.ply, duel: { key: r.s.key, at, of: positions.length, p: { category: r.p.category, opening: r.p.opening } } });
  }

  async function retry() {
    await putBoss({ ...r.s, duel: [], updatedAt: Date.now() });
    duel(0);
  }

  const attack = () => go({ name: 'train', plan: { kind: 'mistakes', pattern: { category: r.p.category, opening: r.p.opening }, boss: true } });
  return (
    <div class="card boss">
      <div class="boss-head">
        <BossAvatar category={r.p.category as BossCategory} size={72} />
        <div>
          <b>{bossName(r.p)}</b>
          {r.s.returned && <span class="tag bad">{t('boss.returned')}</span>}
          <div class="small">{patternTitle(r.p)}</div>
          <div class="muted small">{patternDetail(r.p)}</div>
        </div>
      </div>
      <div class="boss-meta">
        <Shields total={r.armour.total} left={r.armour.left} />
        <span class="small muted">{r.armour.total ? (r.armour.left ? t('boss.armour', { left: r.armour.left, total: r.armour.total }) : t('boss.armourDone')) : ''}</span>
      </div>
      <div class="life" role="meter" aria-label={t('boss.lifeLabel')} aria-valuenow={life} aria-valuemin={0} aria-valuemax={100}>
        <div style={{ width: `${life}%` }} />
      </div>
      <div class="small muted">{t('boss.life', { pct: life, left: Math.round(r.life * r.p.count), total: r.p.count })}</div>
      {duelOpen ? (
        <>
          <p class="small">{lost ? t('boss.duelLostText') : t('boss.duelText', { of: positions.length, wins: winsNeeded(positions.length), n: DUEL_PLIES / 2 })}</p>
          <div class="squares">{positions.map((_, i) => <i key={i} class={r.s.duel[i] === undefined ? 'todo' : r.s.duel[i] ? 'ok' : 'bad'} />)}</div>
          <button class="cta big" onClick={() => (lost ? retry() : duel(r.s.duel.length))}>
            {lost ? t('boss.retry') : t('boss.duel', { at: r.s.duel.length + 1, of: positions.length })}
          </button>
        </>
      ) : (
        <p class="small muted">{t('boss.hurtText', { pct: Math.round(DUEL_LIFE * 100), days: MEMORIZED_DAYS })}</p>
      )}
      {r.hits ? (
        <button class={duelOpen ? 'ghost big' : 'primary big'} onClick={attack}>{t('boss.attack', { n: r.hits })}</button>
      ) : (
        <button class="ghost big" disabled>{t('boss.comeBack')}</button>
      )}
    </div>
  );
}

/** Um chefe que ainda não entrou no caminho: só a silhueta. */
function LockedBoss({ r, more }: { r: BossRow; more: number }) {
  return (
    <div class="card locked-boss">
      <BossAvatar category={r.p.category as BossCategory} silhouette size={56} />
      <div>
        <b>🔒 {t('boss.locked')}</b>
        {more > 0 && <div class="small muted">{t('boss.lockedMore', { n: more })}</div>}
      </div>
    </div>
  );
}

function TrophyCard({ r }: { r: BossRow }) {
  const tr = r.trend;
  // dourado: menos erros nas partidas depois da vitória; com a tendência igual, ainda cinzento (pior: o chefe volta)
  const note = r.s.gold ? t('boss.confirmed') : tr ? t('boss.notYet') : t('boss.toConfirm', { n: Math.min(r.played, 10) });
  return (
    <div class="card trophy-card">
      <span class={r.s.gold ? 'trophy gold' : 'trophy'} aria-label={t(r.s.gold ? 'boss.goldTrophy' : 'boss.greyTrophy')}>🏆</span>
      <div>
        <b>{patternTitle(r.p)}</b>
        <div class="muted small">{t('boss.defeatedOn', { date: date(r.s.defeatedAt!, { day: 'numeric', month: 'short', year: 'numeric' }) })}</div>
        <div class={r.s.gold ? 'small good' : 'small muted'}>{tr ? `${note}: ${trendText(tr)}` : note}</div>
      </div>
    </div>
  );
}
