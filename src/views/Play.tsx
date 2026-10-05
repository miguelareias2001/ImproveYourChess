import { useEffect, useRef, useState } from 'preact/hooks';
import { useApp, type Duel, type Vs } from '../app';
import { Board, type BoardFx } from '../components/Board';
import { BossHud } from '../components/BossHud';
import { type BossCategory, type Mood } from '../components/BossArt';
import { FullscreenButton } from '../components/FullscreenButton';
import { DUEL_LIMIT, DUEL_PLIES, duelLife, duelReaction, duelStatus, duelWon } from '../lib/boss';
import { db } from '../lib/db';
import { stockfish } from '../lib/engine';
import { applyMove, turnOf, type Color } from '../lib/fen';
import { t } from '../lib/i18n';
import { bossName } from '../lib/patterns';
import { setMaiaProgress, warmMaia } from '../lib/maiaClient';
import { currentRating, ending, endingText, humanPolicy, pickMove, type Ending } from '../lib/play';
import { sfx } from '../lib/sfx';
import { logReview, markAvenged, recordDuel } from '../lib/store';

const DEFAULT_RATING = 1200;
/** Nós do motor nas avaliações ao vivo do duelo (a final usa mais). */
const LIVE_NODES = 30000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MB = 1 << 20;

/** Avaliação do Stockfish para ti (centipeões; mate = ±10000); sem lances (fim da partida): undefined. */
async function evalFor(fen: string, me: Color, nodes = 200000): Promise<{ cp: number; mate?: number } | undefined> {
  const [l] = await stockfish().analyse(fen, { nodes });
  if (!l) return undefined;
  const sign = turnOf(fen) === me ? 1 : -1;
  return { cp: sign * l.cp, mate: l.mate === undefined ? undefined : sign * l.mate };
}

function evalText(e: { cp: number; mate?: number }): string {
  if (e.mate !== undefined) return t(e.mate > 0 ? 'play.youHadMate' : 'play.maiaHadMate', { moves: Math.abs(e.mate) });
  return t('play.finalEval', { eval: `${e.cp >= 0 ? '+' : ''}${(e.cp / 100).toFixed(1)}` });
}

/** Num desafio, terminar com pelo menos 3 peões de vantagem conta como vitória. */
const VS_WIN_CP = 300;

/** Avaliação de uma partida acabada, para ti. */
const ENDING_CP: Record<Ending, number> = { win: 10000, loss: -10000, stalemate: 0, material: 0 };

/**
 * Joga contra o Maia (um humano do teu rating) a partir de uma posição: fim de uma lição ou de um exercício.
 * Num duelo com um chefe, a partida pára aos 20 meios-lances e o Stockfish decide se a posição foi ganha.
 * Num desafio (`vs`), o Maia joga ao rating do desafio: o adversário que te ganhou ou tu de há uns meses.
 */
export function PlayView({ fen: start, color, ply: startPly, duel, vs }: { fen: string; color: Color; ply: number; duel?: Duel; vs?: Vs }) {
  const { settings, back, bump } = useApp();
  const [fen, setFen] = useState(start);
  const [lastMove, setLastMove] = useState<string>();
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState('');
  const [end, setEnd] = useState<{ text: string; eval: string; verdict?: string } | null>(null);
  const rating = useRef<Promise<number>>();
  const ply = useRef(startPly);
  const game = useRef(0); // muda ao recomeçar ou sair: respostas atrasadas do Maia são ignoradas

  rating.current ??= (async () => currentRating(await (await db()).getAll('games')) ?? DEFAULT_RATING)();
  const best = useRef<Promise<number | undefined>>(); // avaliação do melhor lance na posição do duelo
  if (duel) best.current ??= evalFor(start, color).then((e) => e?.cp).catch(() => undefined);
  const [shown, setShown] = useState<number>();
  const [fight, setFight] = useState<{ life: number; mood: Mood; say: string; shake: number }>({ life: 0.5, mood: 'taunt', say: t('boss.duelSay'), shake: 0 });
  const [fx, setFx] = useState<BoardFx>();
  const lastCp = useRef<number>(); // avaliação da última posição (para ti), para o chefe reagir ao teu lance

  useEffect(() => {
    rating.current!.then((r) => setShown(vs?.rating ?? r));
    restart();
    return () => { game.current++; };
  }, []);

  // o modelo do Maia (24 MB, só da primeira vez) começa a descarregar logo, com o progresso à vista
  const [download, setDownload] = useState<[number, number]>();
  useEffect(() => {
    let open = true;
    setMaiaProgress((done, total) => open && setDownload([done, total]));
    warmMaia().then(() => open && setDownload(undefined));
    return () => { open = false; setMaiaProgress(); };
  }, []);
  const waiting = !download ? t('play.thinking')
    : download[1] ? t('play.downloading', { done: Math.round(download[0] / MB), total: Math.round(download[1] / MB) })
    : t('play.downloadingMb', { done: Math.round(download[0] / MB) });

  function restart() {
    const id = ++game.current;
    ply.current = startPly;
    setFen(start);
    setLastMove(undefined);
    setEnd(null);
    setError('');
    if (turnOf(start) !== color) reply(start, id);
  }

  /** Mostra o lance; devolve a posição nova, ou null se a partida acabou. */
  function show(uci: string, from: string, id: number): string | null {
    if (id !== game.current) return null;
    const m = applyMove(from, uci);
    if (!m) return null;
    ply.current++;
    setFen(m.toFen);
    setLastMove(m.uci);
    const e = ending(m.toFen, color);
    if (duel && !e) live(m.toFen, turnOf(from) === color ? m.uci : undefined, id);
    const timeUp = !e && !!duel && ply.current - startPly >= DUEL_PLIES;
    if (e) finish(endingText(e), m.toFen, false);
    if (timeUp) finish(t('boss.duelTime', { n: DUEL_PLIES / 2 }), m.toFen, true);
    return e || timeUp ? null : m.toFen;
  }

  /** Barra de vida do chefe: avalia a posição ao vivo; depois de um lance teu (`mine`), o chefe reage. */
  async function live(at: string, mine: string | undefined, id: number) {
    const [start, e] = [await best.current, await evalFor(at, color, LIVE_NODES).catch(() => undefined)];
    if (start === undefined || !e || id !== game.current) return;
    const reaction = mine ? duelReaction(lastCp.current ?? start, e.cp) : 'even';
    lastCp.current = e.cp;
    if (mine && reaction !== 'even') {
      sfx(reaction === 'good' ? 'hit' : 'miss', settings.sound);
      setFx({ uci: mine, kind: reaction === 'good' ? 'hit' : 'miss', id: Date.now() });
    }
    setFight((f) => ({
      life: duelLife(start, e.cp),
      mood: reaction === 'good' ? 'hit' : reaction === 'bad' ? 'taunt' : f.mood,
      say: reaction === 'good' ? t('boss.duelGood') : reaction === 'bad' ? t('boss.duelBad') : f.say,
      shake: f.shake + (reaction === 'good' ? 1 : 0),
    }));
  }

  async function reply(from: string, id: number) {
    setThinking(true);
    try {
      const r = await rating.current!;
      const [policy] = await Promise.all([humanPolicy(from, ply.current, vs?.rating ?? r, r, settings), sleep(400)]);
      show(pickMove(policy, Math.random()), from, id);
    } catch {
      if (id === game.current) setError(t('play.maiaFailed'));
    } finally {
      if (id === game.current) setThinking(false);
    }
  }

  async function onMove(uci: string) {
    const next = show(uci, fen, game.current);
    logReview('play', true, false, 'play'); // conta como tempo de treino
    if (next) reply(next, game.current);
  }

  async function finish(text: string, at: string, withEval: boolean) {
    const id = game.current;
    setEnd({ text, eval: '' });
    bump();
    if (!withEval && !duel && !vs) return;
    const e = withEval ? await evalFor(at, color).catch(() => undefined) : undefined;
    if (id !== game.current) return;
    setEnd({ text, eval: e ? evalText(e) : '', verdict: duel ? await duelVerdict(at, e?.cp) : vs && (await vsVerdict(at, e?.cp)) });
  }

  /** Ganhaste o desafio? Uma vingança ganha fica registada (essa derrota deixa de aparecer). */
  async function vsVerdict(at: string, cp: number | undefined): Promise<string> {
    const v = vs!;
    if (ending(at, color) !== 'win' && (cp ?? -Infinity) < VS_WIN_CP) return t(v.kind === 'revenge' ? 'hooks.revengeLost' : 'hooks.pastLost');
    if (v.kind === 'revenge') await markAvenged(v.url);
    sfx('win', settings.sound);
    bump();
    return v.kind === 'revenge' ? t('hooks.avenged') : t('hooks.pastWon', { n: v.months });
  }

  /** Regista a posição do duelo como ganha ou perdida; devolve a frase do resultado. */
  async function duelVerdict(at: string, cp: number | undefined): Promise<string> {
    const ended = ending(at, color);
    const [from, to] = [await best.current, ended ? ENDING_CP[ended] : cp];
    if (from === undefined || to === undefined) return t('boss.duelNoEval');
    const won = duelWon(from, to);
    const b = await recordDuel(duel!.key, won, duel!.of);
    bump();
    sfx(won ? 'win' : 'lose', settings.sound);
    if (b.defeatedAt) return t('boss.defeatedNow');
    if (duelStatus(b.duel, duel!.of) === 'lost') return t('boss.duelLost');
    return t(won ? 'boss.positionWon' : 'boss.positionLost');
  }

  const myTurn = turnOf(fen) === color;
  return (
    <div class="train">
      <div class="train-top">
        <button class="icon" onClick={back} aria-label={t('train.exit')}>✕</button>
        <div class="stage-title">{duel ? t('boss.duelTitle', { at: duel.at + 1, of: duel.of }) : vs?.kind === 'revenge' ? t('hooks.revenge') : vs ? t('hooks.past', { n: vs.months }) : t('play.title')}{shown ? ` · ${shown}` : ''}</div>
        <FullscreenButton />
      </div>
      {duel && (
        <BossHud category={duel.p.category as BossCategory} name={bossName(duel.p)} mood={fight.mood} say={fight.say} shake={fight.shake}>
          <div class="life duel-life" role="meter" aria-label={t('boss.lifeLabel')} aria-valuenow={Math.round(fight.life * 100)} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ width: `${fight.life * 100}%` }} />
            <i class="limit" style={{ left: `${DUEL_LIMIT * 100}%` }} title={t('boss.duelLimit')} />
          </div>
        </BossHud>
      )}
      <div class="train-board">
        <Board fen={fen} orientation={color} interactive={!end && myTurn && !thinking} onMove={onMove} lastMove={lastMove} blind={settings.blindMode} fx={fx} />
      </div>
      <div class="train-info">
        {end ? (
          <>
            <div class="msg info">{end.text}</div>
            {end.eval && <div class="note">{end.eval}</div>}
            {end.verdict && <div class="msg new">{end.verdict}</div>}
            {!duel && <button class="cta big" onClick={restart}>{t('play.again')}</button>}
            <button class={duel ? 'cta big' : 'ghost big'} onClick={back}>{t('train.finish')}</button>
          </>
        ) : (
          <>
            {error ? <div class="msg bad">{error}</div> : <p class="muted center">{thinking ? waiting : myTurn ? t('train.yourTurn') : ''}</p>}
            <p class="muted small center">{duel ? t('boss.duelHint', { n: DUEL_PLIES / 2 }) : vs ? t('hooks.hint') : t('play.hint')}</p>
            {/* no duelo não se acaba antes dos 20 meios-lances (seria uma vitória sem jogar); sair pelo ✕ não conta */}
            {!duel && <button class="text-btn" onClick={() => finish(t('play.over'), fen, true)}>{t('play.end')}</button>}
          </>
        )}
      </div>
    </div>
  );
}
