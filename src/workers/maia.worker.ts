import * as ort from 'onnxruntime-web/wasm';
import { decode, eloCategory, encode, winProb } from '../lib/maia';

/**
 * Maia-2 rapid (onnxruntime-web, WebAssembly) fora do fio principal. Mensagens: {id, base, fen, eloSelf, eloOppo};
 * sem `fen`, só carrega o modelo. Enquanto o descarrega, envia {progress: [bytes, total]} (total 0 se não se sabe).
 */

let session: Promise<ort.InferenceSession> | undefined;

const MB = 1 << 20;

async function load(base: string) {
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  const r = await fetch(`${base}engine/maia2-rapid.int8.onnx`);
  if (!r.ok || !r.body) throw new Error(`Maia: HTTP ${r.status}`);
  // comprimido, o Content-Length não é o tamanho do que se lê
  const total = r.headers.get('Content-Encoding') ? 0 : Number(r.headers.get('Content-Length')) || 0;
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (const reader = r.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    if (Math.floor((loaded + value.length) / MB) > Math.floor(loaded / MB)) self.postMessage({ progress: [loaded + value.length, total] });
    loaded += value.length;
  }
  const buf = new Uint8Array(loaded);
  let at = 0;
  for (const c of chunks) { buf.set(c, at); at += c.length; }
  return ort.InferenceSession.create(buf, { executionProviders: ['wasm'], graphOptimizationLevel: 'basic' });
}

self.onmessage = async (e: MessageEvent<{ id: number; base: string; fen?: string; eloSelf: number; eloOppo: number }>) => {
  const { id, base, fen, eloSelf, eloOppo } = e.data;
  try {
    session ??= load(base);
    const s = await session;
    if (!fen) { self.postMessage({ id }); return; }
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
