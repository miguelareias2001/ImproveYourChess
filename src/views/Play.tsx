import { useEffect, useRef, useState } from 'preact/hooks';
import { useApp } from '../app';
import { Board } from '../components/Board';
import { FullscreenButton } from '../components/FullscreenButton';
import { ProNote, usePlan } from '../components/Pro';
import { proAllowed } from '../lib/licence';
import { db } from '../lib/db';
import { stockfish } from '../lib/engine';
import { applyMove, turnOf, type Color } from '../lib/fen';
import { t } from '../lib/i18n';
import { setMaiaProgress, warmMaia } from '../lib/maiaClient';
import { currentRating, ending, endingText, humanPolicy, pickMove } from '../lib/play';
import { logReview } from '../lib/store';

const DEFAULT_RATING = 1200;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MB = 1 << 20;

/** Avaliação do Stockfish para ti (centipeões; mate = ±10000); sem lances (fim da partida): undefined. */
async function evalFor(fen: string, me: Color): Promise<{ cp: number; mate?: number } | undefined> {
  const [l] = await stockfish().analyse(fen, { nodes: 200000 });
  if (!l) return undefined;
  const sign = turnOf(fen) === me ? 1 : -1;
  return { cp: sign * l.cp, mate: l.mate === undefined ? undefined : sign * l.mate };
}

function evalText(e: { cp: number; mate?: number }): string {
  if (e.mate !== undefined) return t(e.mate > 0 ? 'play.youHadMate' : 'play.maiaHadMate', { moves: Math.abs(e.mate) });
  return t('play.finalEval', { eval: `${e.cp >= 0 ? '+' : ''}${(e.cp / 100).toFixed(1)}` });
}

type Props = { fen: string; color: Color; ply: number };

/** Jogar contra o Maia é Pro: no plano grátis, a posição e uma explicação em vez do jogo. */
export function PlayView(p: Props) {
  const { settings, back } = useApp();
  const plan = usePlan();
  if (!plan) return null;
  if (proAllowed(plan)) return <MaiaGame {...p} />;
  return (
    <div class="train">
      <div class="train-top">
        <button class="icon" onClick={back} aria-label={t('train.exit')}>✕</button>
        <div class="stage-title">{t('play.title')}</div>
        <FullscreenButton />
      </div>
      <div class="train-board"><Board fen={p.fen} orientation={p.color} interactive={false} blind={settings.blindMode} /></div>
      <div class="train-info"><ProNote text={t('pro.lock.play')} /></div>
    </div>
  );
}

/**
 * Joga contra o Maia (um humano do teu rating) a partir de uma posição: fim de uma lição ou de um exercício.
 */
function MaiaGame({ fen: start, color, ply: startPly }: Props) {
  const { settings, back, bump } = useApp();
  const [fen, setFen] = useState(start);
  const [lastMove, setLastMove] = useState<string>();
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState('');
  const [end, setEnd] = useState<{ text: string; eval: string } | null>(null);
  const rating = useRef<Promise<number>>();
  const ply = useRef(startPly);
  const game = useRef(0); // muda ao recomeçar ou sair: respostas atrasadas do Maia são ignoradas

  rating.current ??= (async () => currentRating(await (await db()).getAll('games')) ?? DEFAULT_RATING)();
  const [shown, setShown] = useState<number>();

  useEffect(() => {
    rating.current!.then((r) => setShown(r));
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
    if (e) finish(endingText(e), m.toFen, false);
    return e ? null : m.toFen;
  }

  async function reply(from: string, id: number) {
    setThinking(true);
    try {
      const r = await rating.current!;
      const [policy] = await Promise.all([humanPolicy(from, ply.current, r, r, settings), sleep(400)]);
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
    if (!withEval) return;
    const e = await evalFor(at, color).catch(() => undefined);
    if (id !== game.current) return;
    setEnd({ text, eval: e ? evalText(e) : '' });
  }

  const myTurn = turnOf(fen) === color;
  return (
    <div class="train">
      <div class="train-top">
        <button class="icon" onClick={back} aria-label={t('train.exit')}>✕</button>
        <div class="stage-title">{t('play.title')}{shown ? ` · ${shown}` : ''}</div>
        <FullscreenButton />
      </div>
      <div class="train-board">
        <Board fen={fen} orientation={color} interactive={!end && myTurn && !thinking} onMove={onMove} lastMove={lastMove} blind={settings.blindMode} />
      </div>
      <div class="train-info">
        {end ? (
          <>
            <div class="msg info">{end.text}</div>
            {end.eval && <div class="note">{end.eval}</div>}
            <button class="cta big" onClick={restart}>{t('play.again')}</button>
            <button class="ghost big" onClick={back}>{t('train.finish')}</button>
          </>
        ) : (
          <>
            {error ? <div class="msg bad">{error}</div> : <p class="muted center">{thinking ? waiting : myTurn ? t('train.yourTurn') : ''}</p>}
            <p class="muted small center">{t('play.hint')}</p>
            <button class="text-btn" onClick={() => finish(t('play.over'), fen, true)}>{t('play.end')}</button>
          </>
        )}
      </div>
    </div>
  );
}
