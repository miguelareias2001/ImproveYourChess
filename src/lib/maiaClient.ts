/** Pedidos ao Maia (worker carregado só no primeiro pedido). */

export interface MaiaResult {
  policy: { uci: string; p: number }[]; // probabilidade de cada lance legal, por ordem decrescente
  win: number; // probabilidade de ganhar de quem joga
}

let worker: Worker | undefined;
let nextId = 0;
const pending = new Map<number, { resolve: (r: MaiaResult) => void; reject: (e: Error) => void }>();

/** O que um jogador de `eloSelf` jogaria contra um de `eloOppo` nesta posição. */
export function maia(fen: string, eloSelf: number, eloOppo = eloSelf): Promise<MaiaResult> {
  if (!worker) {
    worker = new Worker(new URL('../workers/maia.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const { id, error, ...r } = e.data;
      const p = pending.get(id);
      pending.delete(id);
      if (error) p?.reject(new Error(error));
      else p?.resolve(r);
    };
  }
  const id = nextId++;
  const base = new URL('.', document.baseURI).href;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker!.postMessage({ id, base, fen, eloSelf, eloOppo });
  });
}
