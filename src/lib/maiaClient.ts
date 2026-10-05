/** Pedidos ao Maia (worker carregado só no primeiro pedido). */
import { t } from './i18n';

export interface MaiaResult {
  policy: { uci: string; p: number }[]; // probabilidade de cada lance legal, por ordem decrescente
  win: number; // probabilidade de ganhar de quem joga
}

let worker: Worker | undefined;
let nextId = 0;
let ready = false; // o modelo já carregou nesta sessão
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const pending = new Map<number, { resolve: (r: any) => void; reject: (e: Error) => void }>();
let onProgress: ((loaded: number, total: number) => void) | undefined;

/** Progresso do download do modelo (24 MB, só na primeira vez): bytes lidos e total (0 se não se sabe). */
export const setMaiaProgress = (f?: (loaded: number, total: number) => void) => { onProgress = f; };

const modelUrl = () => `${new URL('.', document.baseURI).href}engine/maia2-rapid.int8.onnx`;

function send(msg: object): Promise<unknown> {
  if (!worker) {
    worker = new Worker(new URL('../workers/maia.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const { id, error, progress, ...r } = e.data;
      if (progress) { onProgress?.(progress[0], progress[1]); return; }
      const p = pending.get(id);
      pending.delete(id);
      if (error) p?.reject(new Error(error));
      else { ready = true; p?.resolve(r); }
    };
    // o modelo não carregou (sem rede e sem cache) ou o worker morreu: falham os pedidos em curso e o próximo arranca outro
    worker.onerror = () => {
      worker?.terminate();
      worker = undefined;
      for (const p of pending.values()) p.reject(new Error(t('maiaClient.failed')));
      pending.clear();
    };
  }
  const id = nextId++;
  const base = new URL('.', document.baseURI).href;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker!.postMessage({ id, base, ...msg });
  });
}

/** Começa já a carregar o modelo (ao abrir o jogo), para a primeira resposta não esperar pelo download. */
export const warmMaia = () => send({}).catch(() => undefined);

/**
 * O que um jogador de `eloSelf` jogaria contra um de `eloOppo` nesta posição.
 * `ifCached`: falha em vez de descarregar o modelo (a análise em segundo plano não gasta 24 MB de dados).
 */
export async function maia(fen: string, eloSelf: number, eloOppo = eloSelf, ifCached = false): Promise<MaiaResult> {
  if (ifCached && !ready && !(typeof caches !== 'undefined' && (await caches.match(modelUrl())))) throw new Error(t('maiaClient.failed'));
  return send({ fen, eloSelf, eloOppo }) as Promise<MaiaResult>;
}
