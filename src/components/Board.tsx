import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { rememberPosition } from '../lib/positionHistory';
import type { JSX } from 'preact';
import { applyMove, fullFen, inCheck, isPromotion, legalDests, turnOf, type Color } from '../lib/fen';

export interface Arrow {
  uci: string;
  brush?: 'green' | 'red' | 'blue' | 'yellow';
}

/** Efeito de um golpe no chefe: explosão na casa do lance certo, ou a peça do lance errado levada pelo chefe. `id` novo repete o efeito. */
export interface BoardFx {
  uci: string;
  kind: 'hit' | 'miss';
  id: number;
}

interface Props {
  fen: string; // normalizada ou completa
  orientation: Color;
  interactive: boolean; // o utilizador pode jogar (lado a jogar)
  onMove?: (uci: string) => void;
  lastMove?: string; // UCI
  arrows?: Arrow[];
  blind?: boolean; // RF-17: sem destaque do último lance
  nonce?: number; // muda para forçar a ressincronização (p.ex. lance errado)
  fx?: BoardFx;
  trackSeen?: boolean; // campaign records its own boards atomically
}

type Pieces = Record<string, string>; // casa -> peça em notação FEN (P, n, ...)

const FILES = 'abcdefgh';
const BRUSHES = { green: '#15781b', red: '#882020', blue: '#003088', yellow: '#e68f00' };
// Peças cburnett (Wikimedia Commons, BSD-3; ver README). Pequenas: o Vite embute-as no bundle.
const IMAGES = import.meta.glob<string>('../assets/pieces/*.svg', { eager: true, import: 'default' });

/** Peças da parte "posição" do FEN. */
export function readPieces(fen: string): Pieces {
  const out: Pieces = {};
  fullFen(fen).split(' ')[0].split('/').forEach((row, i) => {
    let f = 0;
    for (const ch of row) {
      if (ch >= '1' && ch <= '8') f += +ch;
      else out[FILES[f++] + (8 - i)] = ch;
    }
  });
  return out;
}

/** Coluna e linha no ecrã (0..7, de cima para baixo) de uma casa. */
function xy(sq: string, o: Color): [number, number] {
  const f = FILES.indexOf(sq[0]);
  const r = +sq[1] - 1;
  return o === 'white' ? [f, 7 - r] : [7 - f, r];
}

/** Estilo de uma peça (ou destaque) posicionada numa casa. */
export function pieceStyle(sq: string, o: Color, piece?: string): JSX.CSSProperties {
  const [x, y] = xy(sq, o);
  const style: JSX.CSSProperties = { left: `${x * 12.5}%`, top: `${y * 12.5}%` };
  if (piece) style.backgroundImage = `url("${IMAGES[`../assets/pieces/${piece === piece.toUpperCase() ? 'w' : 'b'}${piece.toUpperCase()}.svg`]}")`;
  return style;
}

const isWhite = (p: string) => p === p.toUpperCase();

/** Peças que só mudaram de casa (destino -> origem), para as animar. Posição nova (muitas mudanças) não anima. */
function slides(prev: Pieces, next: Pieces): Map<string, string> {
  const gone = Object.keys(prev).filter((s) => prev[s] !== next[s]);
  const came = Object.keys(next).filter((s) => prev[s] !== next[s]);
  const out = new Map<string, string>();
  if (came.length > 4) return out;
  for (const to of came) {
    const i = gone.findIndex((s) => prev[s] === next[to]);
    if (i >= 0) out.set(to, gone.splice(i, 1)[0]);
  }
  return out;
}

interface View {
  pieces: Pieces;
  slides: Map<string, string>;
  seq: number; // muda a cada posição: novas chaves reiniciam a animação
  local?: [string, string]; // lance do utilizador ainda não confirmado pelo ecrã
}

interface Shape {
  from: string;
  to: string; // igual a from = círculo
  brush: keyof typeof BRUSHES;
}

/** Tabuleiro: arrastar ou tocar-tocar (RF-10), dimensionado para uma mão (RNF-05). */
export function Board({ fen, orientation, interactive, onMove, lastMove, arrows, blind, nonce, fx, trackSeen = true }: Props) {
  useEffect(() => { if (trackSeen) rememberPosition(fen).catch(() => undefined); }, [fen, trackSeen]);
  const el = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>(() => ({ pieces: readPieces(fen), slides: new Map(), seq: 0 }));
  const [sel, setSel] = useState<string | null>(null);
  const [drag, setDrag] = useState<string | null>(null); // casa da peça arrastada
  const dragEl = useRef<HTMLElement>(null);
  const dragAt = useRef<[number, number]>([0, 0]); // ponteiro em fração do tabuleiro; move a peça sem redesenhar o tabuleiro
  const rect = useRef<DOMRect>(); // medido ao carregar e ao largar: não se mede o tabuleiro a cada movimento
  const press = useRef<{ from: string; sx: number; sy: number; again: boolean } | null>(null);
  const [promo, setPromo] = useState<{ from: string; to: string } | null>(null);
  const [drawn, setDrawn] = useState<Shape[]>([]);
  const drawFrom = useRef<string | null>(null);

  const show = (pieces: Pieces, animate: boolean, local?: [string, string]) =>
    setView((v) => {
      // Mesma posição (p.ex. o ecrã confirma o lance já mostrado): não interrompe a animação em curso.
      const same = Object.keys(v.pieces).length === Object.keys(pieces).length && Object.keys(pieces).every((s) => v.pieces[s] === pieces[s]);
      if (same) return { ...v, local };
      return { pieces, slides: animate ? slides(v.pieces, pieces) : new Map(), seq: v.seq + 1, local };
    });

  useEffect(() => {
    show(readPieces(fen), true);
    setSel(null);
    setDrag(null);
    press.current = null;
    setPromo(null);
    setDrawn([]);
  }, [fen, nonce]);

  const canMove = interactive && !view.local;
  const turn = turnOf(fen);
  const dests = useMemo(() => (canMove ? legalDests(fen) : new Map<string, string[]>()), [fen, canMove]);
  const isDest = (from: string, to: string) => dests.get(from)?.includes(to) ?? false;
  const check = useMemo(() => inCheck(fen), [fen]);

  const play = (from: string, to: string, dragged: boolean) => {
    setSel(null);
    if (isPromotion(fen, from, to)) {
      const pieces = { ...view.pieces, [to]: view.pieces[from] };
      delete pieces[from];
      show(pieces, !dragged, [from, to]);
      setPromo({ from, to });
      return;
    }
    // Rei-para-torre e rei-duas-casas são o mesmo roque: entrega sempre o UCI standard (e1g1).
    const m = applyMove(fen, from + to);
    if (!m) return;
    show(readPieces(m.toFen), !dragged, [from, to]);
    onMove?.(m.uci);
  };

  const choose = (p: string) => {
    if (!promo) return;
    setPromo(null);
    onMove?.(promo.from + promo.to + p);
  };

  const cancelPromo = () => {
    setPromo(null);
    show(readPieces(fen), false);
  };

  /** Casa debaixo do ponteiro (ou null fora do tabuleiro) e posição em fração do tabuleiro. */
  const locate = (e: PointerEvent) => {
    const r = rect.current!;
    const fx = (e.clientX - r.left) / r.width;
    const fy = (e.clientY - r.top) / r.height;
    const x = Math.floor(fx * 8);
    const y = Math.floor(fy * 8);
    const sq = x < 0 || x > 7 || y < 0 || y > 7 ? null : orientation === 'white' ? FILES[x] + (8 - y) : FILES[7 - x] + (y + 1);
    return { sq, fx, fy };
  };

  const down = (e: PointerEvent) => {
    rect.current = el.current!.getBoundingClientRect();
    const { sq } = locate(e);
    if (e.button === 2) {
      drawFrom.current = sq;
      return;
    }
    if (e.button !== 0 || !sq) return;
    setDrawn([]);
    if (sel && isDest(sel, sq)) return play(sel, sq, false);
    const p = view.pieces[sq];
    if (canMove && p && isWhite(p) === (turn === 'white')) {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      press.current = { from: sq, sx: e.clientX, sy: e.clientY, again: sel === sq };
      setSel(sq);
    } else setSel(null);
  };

  const move = (e: PointerEvent) => {
    const p = press.current;
    if (!p || (!drag && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) < 4)) return;
    const { fx, fy } = locate(e);
    dragAt.current = [fx, fy];
    if (!drag) setDrag(p.from);
    else if (dragEl.current) dragEl.current.style.transform = dragTransform();
  };

  const dragTransform = () => `translate(${(dragAt.current[0] * 8 - 0.5) * 100}%, ${(dragAt.current[1] * 8 - 0.5) * 100}%) scale(1.15)`;

  const up = (e: PointerEvent) => {
    rect.current = el.current!.getBoundingClientRect(); // o toque pode ter começado fora do tabuleiro
    const { sq } = locate(e);
    if (e.button === 2) {
      const from = drawFrom.current;
      drawFrom.current = null;
      if (!from || !sq) return;
      const brush = e.shiftKey ? 'red' : e.altKey ? 'blue' : 'green';
      setDrawn((d) => (d.some((s) => s.from === from && s.to === sq) ? d.filter((s) => s.from !== from || s.to !== sq) : [...d, { from, to: sq, brush }]));
      return;
    }
    const p = press.current;
    press.current = null;
    if (!p) return;
    if (drag) {
      setDrag(null);
      if (sq && isDest(p.from, sq)) play(p.from, sq, true);
      else if (sq !== p.from) setSel(null); // largada ilegal: a peça volta à casa
    } else if (p.again) setSel(null);
  };

  const cancel = () => {
    press.current = null;
    setDrag(null);
  };

  // destaques
  const marks: [string, string][] = [];
  const last = view.local ?? (lastMove ? [lastMove.slice(0, 2), lastMove.slice(2, 4)] : null);
  if (last && !blind) marks.push([last[0], 'last'], [last[1], 'last']);
  if (!view.local && check) {
    const king = Object.keys(view.pieces).find((s) => view.pieces[s] === (turn === 'white' ? 'K' : 'k'));
    if (king) marks.push([king, 'check']);
  }
  if (sel) {
    marks.push([sel, 'selected']);
    for (const d of dests.get(sel) ?? []) marks.push([d, view.pieces[d] ? 'dest occupied' : 'dest']);
  }

  const shapes: Shape[] = [...(arrows ?? []).map((a) => ({ from: a.uci.slice(0, 2), to: a.uci.slice(2, 4), brush: a.brush ?? 'green' })), ...drawn];
  const centre = (sq: string) => xy(sq, orientation).map((v) => v + 0.5);

  return (
    <div class="board-wrap">
      <div
        ref={el}
        class={`board${canMove ? ' interactive' : ''}`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={cancel}
        onContextMenu={(e) => e.preventDefault()}
      >
        {marks.map(([sq, cls]) => <i key={sq + cls} class={`sq ${cls}`} style={pieceStyle(sq, orientation)} />)}
        {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
          <span key={`r${i}`} class={`coord rank${i % 2 ? '' : ' on-dark'}`} style={{ top: `${i * 12.5}%` }}>
            {orientation === 'white' ? 8 - i : i + 1}
          </span>
        ))}
        {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
          <span key={`f${i}`} class={`coord file${i % 2 ? '' : ' on-dark'}`} style={{ left: `${i * 12.5}%` }}>
            {orientation === 'white' ? FILES[i] : FILES[7 - i]}
          </span>
        ))}
        {Object.entries(view.pieces).map(([sq, p]) => {
          const from = view.slides.get(sq);
          const style = pieceStyle(sq, orientation, p);
          if (from) {
            const [fx, fy] = xy(from, orientation);
            const [tx, ty] = xy(sq, orientation);
            Object.assign(style, { '--dx': `${(fx - tx) * 100}%`, '--dy': `${(fy - ty) * 100}%` });
          }
          const cls = `piece${from ? ' slide' : ''}${drag === sq ? ' ghost' : ''}`;
          return <i key={from ? `${sq}${p}${view.seq}` : sq + p} class={cls} style={style} />;
        })}
        {fx && (
          <i key={fx.id} class={`fx ${fx.kind}`} style={pieceStyle(fx.uci.slice(2, 4), orientation, fx.kind === 'miss' ? readPieces(fen)[fx.uci.slice(0, 2)] ?? view.pieces[fx.uci.slice(2, 4)] : undefined)}>
            {fx.kind === 'hit' && <b>−1</b>}
          </i>
        )}
        {drag && <i ref={dragEl} class="piece dragging" style={{ ...pieceStyle(drag, orientation, view.pieces[drag]), left: 0, top: 0, transform: dragTransform() }} />}
        {shapes.length > 0 && (
          <svg class="shapes" viewBox="0 0 8 8">
            <defs>
              {Object.entries(BRUSHES).map(([b, c]) => (
                <marker key={b} id={`arrowhead-${b}`} orient="auto" markerWidth="4" markerHeight="8" refX="2.05" refY="2">
                  <path d="M0,0 V4 L3,2 Z" fill={c} />
                </marker>
              ))}
            </defs>
            {shapes.map((s) => {
              const [x1, y1] = centre(s.from);
              const [x2, y2] = centre(s.to);
              return s.from === s.to ? (
                <circle key={s.from} cx={x1} cy={y1} r={0.47} fill="none" stroke={BRUSHES[s.brush]} stroke-width={0.0625} />
              ) : (
                <line key={s.from + s.to} x1={x1} y1={y1} x2={x2} y2={y2} stroke={BRUSHES[s.brush]} stroke-width={0.16} stroke-linecap="round" marker-end={`url(#arrowhead-${s.brush})`} />
              );
            })}
          </svg>
        )}
      </div>
      {promo && (
        <div class="promo">
          {(['q', 'r', 'b', 'n'] as const).map((p) => (
            <button key={p} onClick={() => choose(p)}>{({ q: '♛', r: '♜', b: '♝', n: '♞' } as const)[p]}</button>
          ))}
          <button onClick={cancelPromo}>✕</button>
        </div>
      )}
    </div>
  );
}
