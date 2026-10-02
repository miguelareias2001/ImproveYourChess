import { useEffect, useRef } from 'preact/hooks';
import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import { fullFen, type Color } from '../lib/fen';

/** Tabuleiro pequeno só para ver (cartões das aberturas). */
export function MiniBoard({ fen, orientation }: { fen: string; orientation: Color }) {
  const el = useRef<HTMLDivElement>(null);
  const api = useRef<Api | null>(null);
  useEffect(() => {
    if (!el.current) return;
    api.current = Chessground(el.current, { viewOnly: true, coordinates: false, animation: { enabled: false }, drawable: { enabled: false } });
    return () => api.current?.destroy();
  }, []);
  useEffect(() => { api.current?.set({ fen: fullFen(fen).split(' ')[0], orientation }); }, [fen, orientation]);
  return <div class="mini-board"><div ref={el} class="cg-board-host" /></div>;
}
