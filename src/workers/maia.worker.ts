import * as ort from 'onnxruntime-web/wasm';
import { decode, eloCategory, encode, winProb } from '../lib/maia';

/** Maia-2 rapid (onnxruntime-web, WebAssembly) fora do fio principal. Mensagens: {id, base, fen, eloSelf, eloOppo}. */

let session: Promise<ort.InferenceSession> | undefined;

function load(base: string) {
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  return fetch(`${base}engine/maia2-rapid.int8.onnx`)
    .then((r) => {
      if (!r.ok) throw new Error(`Maia: HTTP ${r.status}`);
      return r.arrayBuffer();
    })
    .then((buf) => ort.InferenceSession.create(new Uint8Array(buf), { executionProviders: ['wasm'], graphOptimizationLevel: 'basic' }));
}

self.onmessage = async (e: MessageEvent<{ id: number; base: string; fen: string; eloSelf: number; eloOppo: number }>) => {
  const { id, base, fen, eloSelf, eloOppo } = e.data;
  try {
    session ??= load(base);
    const s = await session;
    const r = await s.run({
      board: new ort.Tensor('float32', encode(fen), [1, 18, 8, 8]),
      elo_self: new ort.Tensor('int64', [BigInt(eloCategory(eloSelf))], [1]),
      elo_oppo: new ort.Tensor('int64', [BigInt(eloCategory(eloOppo))], [1]),
    });
    self.postMessage({ id, policy: decode(r.logits_move.data as Float32Array, fen), win: winProb((r.value.data as Float32Array)[0]) });
  } catch (err) {
    session = undefined;
    self.postMessage({ id, error: String(err) });
  }
};
