/**
 * Cloudflare Pages Function: confirma uma chave de licença do Pro na Polar.
 * POST {"key": "..."} → {"pro": true|false, "until": ms} (until: até quando a app pode confiar sem rede).
 * Precisa da variável de ambiente POLAR_ORG_ID (o id da organização na Polar); sem ela responde 503.
 * A chave nunca se regista: nem em logs, nem na cache (que usa o SHA-256 da chave).
 */
export interface LicenceEnv { POLAR_ORG_ID?: string; POLAR_API_URL?: string; SYNC_REQUIRES_PRO?: string }
interface Ctx { request: Request; env: LicenceEnv }

const DAY = 86_400_000;
const OFFLINE = 30 * DAY; // a app confia numa chave confirmada durante 30 dias sem rede
const CACHE_S = 24 * 3600; // uma chave ativa fica confirmada durante 24 h
const CACHE_NEG_S = 5 * 60; // uma chave inativa só 5 min: quem acabou de renovar não fica um dia no grátis
const MAX_BODY = 1024;
export const KEY_RE = /^[A-Za-z0-9_-]{8,100}$/;

export interface Verdict { pro: boolean; checkedAt: number }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const edgeCache = (): Cache | undefined => (globalThis as any).caches?.default;

async function cacheKey(key: string, kind = ''): Promise<Request> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`iyc-licence:${key}`)));
  return new Request(`https://licence.cache/${kind}${[...h].map((b) => b.toString(16).padStart(2, '0')).join('')}`);
}

/**
 * Esta chave foi confirmada como Pro nos últimos 30 dias? Serve só para não bloquear quem pagou quando a Polar não
 * responde: uma chave nunca confirmada (ou que a Polar deu como inativa depois) não passa assim.
 */
export async function lastKnownPro(key: string): Promise<boolean> {
  return !!(await edgeCache()?.match(await cacheKey(key, 'ok/')));
}

/**
 * A chave está ativa na Polar? (endpoint público de validação, sem token). null se a Polar não deu uma resposta
 * sobre a chave (em baixo, ou um 4xx que não é 404, quase sempre POLAR_ORG_ID errado): quem chama decide.
 * Só o 404 quer dizer chave inexistente. As respostas guardam-se na Cache API do Cloudflare (ativas 24 h, inativas 5 min).
 */
export async function validateKey(env: LicenceEnv, key: string, now = Date.now(), f: typeof fetch = fetch): Promise<Verdict | null> {
  const cache = edgeCache();
  const ck = await cacheKey(key);
  const hit = await cache?.match(ck);
  if (hit) return (await hit.json()) as Verdict;

  let res: Response;
  try {
    res = await f(`${env.POLAR_API_URL || 'https://api.polar.sh'}/v1/customer-portal/license-keys/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ key, organization_id: env.POLAR_ORG_ID }),
    });
  } catch {
    return null;
  }
  let pro: boolean;
  if (res.ok) {
    const j = (await res.json().catch(() => null)) as { status?: string; expires_at?: string | null } | null;
    pro = j?.status === 'granted' && (!j.expires_at || Date.parse(j.expires_at) > now);
  } else if (res.status === 404) {
    pro = false; // chave inexistente ou de outra organização
  } else {
    return null;
  }
  const v: Verdict = { pro, checkedAt: now };
  await cache?.put(ck, new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${pro ? CACHE_S : CACHE_NEG_S}` } }));
  const ok = await cacheKey(key, 'ok/');
  if (pro) await cache?.put(ok, new Response('1', { headers: { 'Cache-Control': `max-age=${OFFLINE / 1000}` } }));
  else await cache?.delete(ok);
  return v;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export async function onRequest({ request, env }: Ctx): Promise<Response> {
  if (request.method !== 'POST') return new Response('method not allowed', { status: 405, headers: { Allow: 'POST' } });
  if (!env.POLAR_ORG_ID) return json({ error: 'licences not configured' }, 503);
  if (Number(request.headers.get('Content-Length') ?? 0) > MAX_BODY) return json({ error: 'too large' }, 413);
  const text = await request.text();
  if (text.length > MAX_BODY) return json({ error: 'too large' }, 413);
  let key: unknown;
  try {
    key = (JSON.parse(text) as { key?: unknown })?.key;
  } catch {
    return json({ error: 'bad request' }, 400);
  }
  if (typeof key !== 'string' || !KEY_RE.test(key.trim())) return json({ error: 'bad key' }, 400);
  const v = await validateKey(env, key.trim());
  if (!v) return json({ error: 'licence server unavailable' }, 502);
  return json({ pro: v.pro, until: v.pro ? v.checkedAt + OFFLINE : 0 });
}
