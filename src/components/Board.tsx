import { useEffect, useRef, useState } from 'preact/hooks';
import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import type { DrawShape } from 'chessground/draw';
import { applyMove, fullFen, inCheck, isPromotion, legalDests, turnOf, type Color } from '../lib/fen';

export interface Arrow {
  uci: string;
  brush?: 'green' | 'red' | 'blue' | 'yellow';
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
}

/** Tabuleiro (chessground): arrastar ou tocar-tocar (RF-10), dimensionado para uma mão (RNF-05). */
export function Board({ fen, orientation, interactive, onMove, lastMove, arrows, blind, nonce }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const api = useRef<Api | null>(null);
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  const fenRef = useRef(fen);
  fenRef.current = fen;
  const [promo, setPromo] = useState<{ from: string; to: string } | null>(null);

  useEffect(() => {
    if (!el.current) return;
    api.current = Chessground(el.current, {
      animation: { enabled: true, duration: 180 },
      coordinates: true,
      draggable: { enabled: true, showGhost: true },
      selectable: { enabled: true },
      premovable: { enabled: false },
      drawable: { enabled: true, visible: true },
      movable: {
        free: false,
        showDests: true,
        events: {
          after: (orig: Key, dest: Key) => {
            const f = fenRef.current;
            if (isPromotion(f, orig, dest)) {
              setPromo({ from: orig, to: dest });
              return;
            }
            // Rei-para-torre e rei-duas-casas são o mesmo roque: entrega sempre o UCI standard (e1g1).
            onMoveRef.current?.(applyMove(f, orig + dest)?.uci ?? orig + dest);
          },
        },
      },
    });
    return () => api.current?.destroy();
  }, []);

  useEffect(() => {
    const cg = api.current;
    if (!cg) return;
    const turn = turnOf(fen);
    const shapes: DrawShape[] = (arrows ?? []).map((a) => ({ orig: a.uci.slice(0, 2) as Key, dest: a.uci.slice(2, 4) as Key, brush: a.brush ?? 'green' }));
    cg.set({
      fen: fullFen(fen).split(' ')[0],
      orientation,
      turnColor: turn,
      check: inCheck(fen) ? turn : false,
      lastMove: lastMove && !blind ? [lastMove.slice(0, 2) as Key, lastMove.slice(2, 4) as Key] : undefined,
      highlight: { lastMove: !blind, check: true },
      movable: {
        color: interactive ? turn : undefined,
        dests: interactive ? (legalDests(fen) as Map<Key, Key[]>) : new Map(),
      },
      drawable: { autoShapes: shapes },
    });
    setPromo(null);
  }, [fen, orientation, interactive, lastMove, arrows, blind, nonce]);

  const choose = (p: string) => {
    if (!promo) return;
    const uci = promo.from + promo.to + p;
    setPromo(null);
    onMoveRef.current?.(uci);
  };

  return (
    <div class="board-wrap">
      <div ref={el} class="cg-board-host" />
      {promo && (
        <div class="promo">
          {(['q', 'r', 'b', 'n'] as const).map((p) => (
            <button key={p} onClick={() => choose(p)}>{({ q: '♛', r: '♜', b: '♝', n: '♞' } as const)[p]}</button>
          ))}
          <button onClick={() => { setPromo(null); api.current?.set({ fen: fullFen(fenRef.current).split(' ')[0] }); }}>✕</button>
        </div>
      )}
    </div>
  );
}
