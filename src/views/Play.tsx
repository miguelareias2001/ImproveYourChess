import { useEffect, useRef, useState } from 'preact/hooks';
import { useApp } from '../app';
import { Board } from '../components/Board';
import { FullscreenButton } from '../components/FullscreenButton';
import { db } from '../lib/db';
import { stockfish } from '../lib/engine';
import { applyMove, turnOf, type Color } from '../lib/fen';
import { currentRating, ending, ENDING, humanPolicy, pickMove } from '../lib/play';
import { logReview } from '../lib/store';

const DEFAULT_RATING = 1200;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Avaliação final do Stockfish, para ti. */
async function finalEval(fen: string, me: Color): Promise<string> {
  const [l] = await stockfish().analyse(fen, { nodes: 200000 });
  if (!l) return '';
  const sign = turnOf(fen) === me ? 1 : -1;
  if (l.mate !== undefined) return sign * l.mate > 0 ? `Tinhas mate em ${Math.abs(l.mate)}.` : `O Maia tinha mate em ${Math.abs(l.mate)}.`;
  const cp = sign * l.cp;
  return `Stockfish na posição final: ${cp >= 0 ? '+' : ''}${(cp / 100).toFixed(1)} para ti.`;
}

/** Joga contra o Maia (um humano do teu rating) a partir de uma posição: fim de uma lição ou de um exercício. */
export function PlayView({ fen: start, color, ply: startPly }: { fen: string; color: Color; ply: number }) {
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
    rating.current!.then(setShown);
    restart();
    return () => { game.current++; };
  }, []);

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
    if (e) finish(ENDING[e], m.toFen, false);
    return e ? null : m.toFen;
  }

  async function reply(from: string, id: number) {
    setThinking(true);
    try {
      const r = await rating.current!;
      const [policy] = await Promise.all([humanPolicy(from, ply.current, r, r, settings), sleep(400)]);
      show(pickMove(policy, Math.random()), from, id);
    } catch {
      if (id === game.current) setError('O Maia não carregou. Da primeira vez precisa de internet.');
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
    const e = await finalEval(at, color).catch(() => '');
    if (id === game.current) setEnd({ text, eval: e });
  }

  const myTurn = turnOf(fen) === color;
  return (
    <div class="train">
      <div class="train-top">
        <button class="icon" onClick={back} aria-label="Sair">✕</button>
        <div class="stage-title">Contra o Maia{shown ? ` · ${shown}` : ''}</div>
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
            <button class="cta big" onClick={restart}>Jogar outra vez desta posição</button>
            <button class="ghost big" onClick={back}>Terminar</button>
          </>
        ) : (
          <>
            {error ? <div class="msg bad">{error}</div> : <p class="muted center">{thinking ? 'O Maia está a pensar…' : myTurn ? 'A tua vez.' : ''}</p>}
            <p class="muted small center">O Maia joga como um humano do teu rating no Chess.com.</p>
            <button class="text-btn" onClick={() => finish('Partida terminada.', fen, true)}>Acabar a partida</button>
          </>
        )}
      </div>
    </div>
  );
}
