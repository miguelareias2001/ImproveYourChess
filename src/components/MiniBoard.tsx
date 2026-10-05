import type { Color } from '../lib/fen';
import { pieceStyle, readPieces } from './Board';

/** Tabuleiro pequeno só para ver (cartões das aberturas). */
export function MiniBoard({ fen, orientation }: { fen: string; orientation: Color }) {
  return (
    <div class="mini-board board">
      {Object.entries(readPieces(fen)).map(([sq, p]) => <i key={sq} class="piece" style={pieceStyle(sq, orientation, p)} />)}
    </div>
  );
}
