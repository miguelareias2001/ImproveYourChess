/**
 * Cloudflare Pages Function: guarda e devolve os dados cifrados da sincronização entre aparelhos.
 * O id é um hash do código de sincronização; o servidor nunca vê o código nem consegue ler os dados.
 * Precisa de um KV namespace ligado ao projeto com o nome SYNC.
 */
interface KV {
  get(key: string, type: 'arrayBuffer'): Promise<ArrayBuffer | null>;
  put(key: string, value: ArrayBuffer): Promise<void>;
}
interface Ctx { request: Request; env: { SYNC?: KV }; params: { id: string } }

const MAX = 20 * 1024 * 1024; // o KV aceita até 25 MB por valor

export async function onRequest({ request, env, params }: Ctx): Promise<Response> {
  if (!/^[0-9a-f]{64}$/.test(params.id)) return new Response('bad id', { status: 400 });
  if (!env.SYNC) return new Response('sync not configured', { status: 503 });
  if (request.method === 'GET') {
    const data = await env.SYNC.get(params.id, 'arrayBuffer');
    return data ? new Response(data, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } }) : new Response('not found', { status: 404 });
  }
  if (request.method === 'PUT') {
    const body = await request.arrayBuffer();
    if (body.byteLength > MAX) return new Response('too large', { status: 413 });
    await env.SYNC.put(params.id, body);
    return new Response(null, { status: 204 });
  }
  return new Response('method not allowed', { status: 405, headers: { Allow: 'GET, PUT' } });
}
