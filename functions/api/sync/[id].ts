/**
 * Cloudflare Pages Function: guarda e devolve os dados cifrados da sincronização entre aparelhos.
 * O id é um hash do código de sincronização; o servidor nunca vê o código nem consegue ler os dados.
 * Precisa de um KV namespace ligado ao projeto com o nome SYNC.
 *
 * GET: livre. PUT: com SYNC_REQUIRES_PRO=1 (e POLAR_ORG_ID), só com uma chave Pro no cabeçalho X-Licence-Key; sem
 * essa variável, livre. Liga-se por último, depois de publicado o build com VITE_CHECKOUT_URL: as apps antigas não
 * enviam a chave. Se a Polar não responder (em baixo, 429, outro 4xx), só passa uma chave já confirmada como Pro nos
 * últimos 30 dias (não se bloqueia quem pagou; uma chave inventada não aproveita a falha).
 * DELETE: apaga os dados (pedido de eliminação). Fica no lugar um registo vazio: o código deixa de funcionar
 * (410) em todos os aparelhos, para que outro aparelho ligado não volte a enviar os dados apagados.
 */
import { KEY_RE, lastKnownPro, validateKey, type LicenceEnv } from '../licence';

interface KV {
  get(key: string, type: 'arrayBuffer'): Promise<ArrayBuffer | null>;
  put(key: string, value: ArrayBuffer): Promise<void>;
}
interface Ctx { request: Request; env: LicenceEnv & { SYNC?: KV }; params: { id: string } }

const MAX = 20 * 1024 * 1024; // o KV aceita até 25 MB por valor
const GONE = new ArrayBuffer(0);

const isGone = (data: ArrayBuffer | null) => data !== null && data.byteLength === 0;
const gone = () => new Response('deleted', { status: 410 });

export async function onRequest({ request, env, params }: Ctx): Promise<Response> {
  if (!/^[0-9a-f]{64}$/.test(params.id)) return new Response('bad id', { status: 400 });
  if (!env.SYNC) return new Response('sync not configured', { status: 503 });
  if (request.method === 'GET') {
    const data = await env.SYNC.get(params.id, 'arrayBuffer');
    if (isGone(data)) return gone();
    return data ? new Response(data, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } }) : new Response('not found', { status: 404 });
  }
  if (request.method === 'PUT') {
    if (Number(request.headers.get('Content-Length') ?? 0) > MAX) return new Response('too large', { status: 413 });
    if (env.SYNC_REQUIRES_PRO === '1' && env.POLAR_ORG_ID) {
      const key = request.headers.get('X-Licence-Key')?.trim() ?? '';
      if (!KEY_RE.test(key)) return new Response('pro required', { status: 402 });
      const v = await validateKey(env, key);
      if (v ? !v.pro : !(await lastKnownPro(key))) return new Response(v ? 'pro required' : 'licence server unavailable', { status: v ? 402 : 503 });
    }
    const body = await request.arrayBuffer();
    if (body.byteLength > MAX) return new Response('too large', { status: 413 });
    if (!body.byteLength) return new Response('empty', { status: 400 });
    if (isGone(await env.SYNC.get(params.id, 'arrayBuffer'))) return gone();
    await env.SYNC.put(params.id, body);
    return new Response(null, { status: 204 });
  }
  if (request.method === 'DELETE') {
    await env.SYNC.put(params.id, GONE);
    return new Response(null, { status: 204 });
  }
  return new Response('method not allowed', { status: 405, headers: { Allow: 'GET, PUT, DELETE' } });
}
