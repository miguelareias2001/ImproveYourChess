/** Leitura das mensagens UCI do Stockfish (protocolo de texto dos motores de xadrez). */

export interface EngineLine {
  cp: number; // do ponto de vista de quem joga; mate convertido para ±(10000 − lances)
  mate?: number;
  pv: string[];
}

const MATE_CP = 10000;

/** Linha `info … multipv N score cp|mate X … pv …` → {n, line}; null se não tiver pv. */
export function parseInfo(msg: string): { n: number; line: EngineLine } | null {
  if (!msg.startsWith('info ') || !msg.includes(' pv ') || / (upper|lower)bound /.test(msg)) return null; // limites: linha provisória
  const score = / score (cp|mate) (-?\d+)/.exec(msg);
  if (!score) return null;
  const n = Number(/ multipv (\d+)/.exec(msg)?.[1] ?? 1);
  const pv = msg.slice(msg.indexOf(' pv ') + 4).trim().split(/\s+/);
  const v = Number(score[2]);
  if (score[1] === 'cp') return { n, line: { cp: v, pv } };
  return { n, line: { cp: v > 0 ? MATE_CP - v : -MATE_CP - v, mate: v, pv } };
}

/** `bestmove e2e4 ponder …` → 'e2e4' ('(none)' em posições sem lances → null). */
export function parseBestMove(msg: string): string | null | undefined {
  if (!msg.startsWith('bestmove')) return undefined;
  const m = msg.split(/\s+/)[1];
  return m && m !== '(none)' ? m : null;
}
