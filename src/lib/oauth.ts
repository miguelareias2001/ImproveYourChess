import { LICHESS_EXPIRED, UnauthorizedError } from './http';

/**
 * "Entrar com Lichess": OAuth2 com PKCE (cliente público, sem registo nem segredo).
 * O token (sem permissões) só serve para o Opening Explorer, que exige autenticação.
 */
const CLIENT_ID = 'improveyourchess';
const KEY = 'lichess-oauth';

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const redirectUri = () => location.origin + location.pathname;

export async function startLichessLogin() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  localStorage.setItem(KEY, JSON.stringify({ verifier, state }));
  const q = new URLSearchParams({ response_type: 'code', client_id: CLIENT_ID, redirect_uri: redirectUri(), code_challenge_method: 'S256', code_challenge: challenge, state });
  location.href = `https://lichess.org/oauth?${q}`;
}

/** No regresso do Lichess (`?code=…&state=…`): troca o código pelo token (e lê o username). null se não for um regresso. */
export async function finishLichessLogin(): Promise<{ token: string; username?: string } | null> {
  const q = new URLSearchParams(location.search);
  const code = q.get('code');
  const state = q.get('state');
  const error = q.get('error');
  if (!code && !error) return null;
  history.replaceState(null, '', redirectUri());
  const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { verifier: string; state: string } | null;
  localStorage.removeItem(KEY);
  if (error) throw new Error('Ligação ao Lichess cancelada.');
  if (!saved || saved.state !== state) throw new Error('Ligação ao Lichess inválida — tenta outra vez.');
  const r = await fetch('https://lichess.org/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: code!, code_verifier: saved.verifier, redirect_uri: redirectUri(), client_id: CLIENT_ID }),
  });
  if (!r.ok) throw new Error(`Lichess recusou a ligação (HTTP ${r.status}).`);
  const token = ((await r.json()) as { access_token: string }).access_token;
  // o username serve para importar as partidas do Lichess; sem ele, a ligação vale na mesma
  const acc = await fetch('https://lichess.org/api/account', { headers: { Authorization: `Bearer ${token}` } }).then((a) => (a.ok ? a.json() : null)).catch(() => null) as { username?: string } | null;
  return { token, username: acc?.username };
}

/** "Desligar": revoga o token no próprio Lichess (apagá-lo só daqui deixava-o válido). Sem rede, fica só apagado aqui. */
export function revokeLichessToken(token: string) {
  return fetch('https://lichess.org/api/token', { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }).catch(() => undefined);
}

/** Antes de trabalho longo: um token expirado ou revogado lança UnauthorizedError já, não no fim. Sem rede, deixa seguir. */
export async function checkLichessToken(token: string) {
  const r = await fetch('https://lichess.org/api/account', { headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
  if (r?.status === 401) throw new UnauthorizedError(LICHESS_EXPIRED);
}
