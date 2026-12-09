import { db, getSettings } from './db';
import { DIAGNOSIS_V } from './diagnose';
import type { ChessComGameRecord, Mistake } from './types';

/**
 * Plano Pro: o único sítio que decide o que está livre. Sem `VITE_CHECKOUT_URL` no build o paywall está
 * desligado e tudo funciona como sempre. Com ele: 14 dias de experiência a contar da primeira análise de
 * partidas; depois, Pro com uma chave de licença válida (Polar) ou o plano grátis.
 * Perder o Pro nunca apaga dados: só deixam de entrar exercícios novos e de correr as funções Pro.
 */

export const TRIAL_DAYS = 14;
/** Uma chave confirmada continua válida sem rede durante 30 dias depois da última validação. */
export const OFFLINE_DAYS = 30;
/** Plano grátis: diagnóstico das 20 partidas mais recentes e treino de até 10 exercícios dos teus erros. */
export const FREE_GAMES = 20;
export const FREE_MISTAKES = 10;
const DAY = 86_400_000;

/** Última validação da chave neste aparelho (não se sincroniza: cada aparelho valida a sua). */
export interface LicenceCheck { key: string; pro: boolean; until: number; checkedAt: number }

export type Plan =
  | { kind: 'off' } // paywall desligado: tudo como sempre
  | { kind: 'trial'; daysLeft: number; started: boolean }
  | { kind: 'pro'; until: number }
  /**
   * key: 'lapsed' = a chave deste aparelho deixou de estar ativa (ou ficou 30 dias sem validar);
   * 'unconfirmed' = há uma chave que ainda não se conseguiu confirmar (sem rede, Polar em baixo).
   */
  | { kind: 'free'; key: 'none' | 'lapsed' | 'unconfirmed' };

export const checkoutUrl = () => (import.meta.env.VITE_CHECKOUT_URL as string | undefined) || '';
export const portalUrl = () => (import.meta.env.VITE_PORTAL_URL as string | undefined) || '';
export const paywallOn = () => !!checkoutUrl();

/** O estado do plano a partir dos dados guardados (puro: os testes chamam-no diretamente). */
export function planFor(x: { paywall: boolean; key: string; trialStart?: number; check?: LicenceCheck; now: number }): Plan {
  if (!x.paywall) return { kind: 'off' };
  const key = x.key.trim();
  if (key && x.check?.key === key && x.check.pro && x.now < x.check.until) return { kind: 'pro', until: x.check.until };
  if (x.trialStart === undefined) return { kind: 'trial', daysLeft: TRIAL_DAYS, started: false };
  const left = Math.ceil((x.trialStart + TRIAL_DAYS * DAY - x.now) / DAY);
  if (left > 0) return { kind: 'trial', daysLeft: Math.min(TRIAL_DAYS, left), started: true };
  return { kind: 'free', key: !key ? 'none' : x.check?.key === key ? 'lapsed' : 'unconfirmed' };
}

/** As funções Pro estão disponíveis (paywall desligado, experiência ou Pro)? */
export const proAllowed = (p: Plan) => p.kind !== 'free';
/**
 * Enviar dados para a sincronização: só com uma chave Pro (o servidor confirma-a). Na experiência não há chave
 * que o servidor possa verificar, por isso um aparelho sem Pro só recebe (lê) os dados de outro.
 */
export const syncUploadAllowed = (p: Plan) => p.kind === 'off' || p.kind === 'pro';

async function kvGet<T>(k: string): Promise<T | undefined> {
  return (await (await db()).get('kv', k)) as T | undefined;
}

export async function currentPlan(now = Date.now()): Promise<Plan> {
  if (!paywallOn()) return { kind: 'off' };
  const [s, trialStart, check] = await Promise.all([getSettings(), kvGet<number>('trialStart'), kvGet<LicenceCheck>('licence')]);
  return planFor({ paywall: true, key: s.licenceKey, trialStart, check, now });
}

export async function isPro(now = Date.now()): Promise<boolean> {
  return proAllowed(await currentPlan(now));
}

// ---- avisos aos ecrãs quando o plano muda

const listeners = new Set<() => void>();
export function onPlanChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export const planChanged = () => listeners.forEach((fn) => fn());

/** Começa a experiência (primeira análise de partidas). Não recomeça: a data também viaja na sincronização. */
export async function startTrial(now = Date.now()) {
  if (!paywallOn() || (await kvGet('trialStart')) !== undefined) return;
  await (await db()).put('kv', now, 'trialStart');
  planChanged();
}

/** Formato das chaves aceites (o mesmo que a Function verifica). */
export const KEY_RE = /^[A-Za-z0-9_-]{8,100}$/;

export class LicenceServerError extends Error {}

/**
 * Confirma a chave na nossa Function (`api/licence`, que pergunta à Polar) e guarda o resultado.
 * Lança LicenceServerError se o servidor não responder (sem rede, Polar em baixo): o estado guardado fica.
 */
export async function checkLicence(key: string, now = Date.now(), f: typeof fetch = fetch): Promise<LicenceCheck> {
  key = key.trim();
  let res: Response;
  try {
    res = await f('api/licence', { method: 'POST', body: JSON.stringify({ key }), headers: { 'Content-Type': 'application/json' }, cache: 'no-store' });
  } catch (e) {
    throw new LicenceServerError((e as Error).message);
  }
  // sem a Function (p. ex. vite preview) o pedido cai na página da app
  if (!res.ok || !res.headers.get('Content-Type')?.includes('application/json')) throw new LicenceServerError(String(res.ok ? 503 : res.status));
  const r = (await res.json()) as { pro?: unknown; until?: unknown };
  const check: LicenceCheck = { key, pro: r.pro === true, until: r.pro === true && typeof r.until === 'number' ? r.until : 0, checkedAt: now };
  await (await db()).put('kv', check, 'licence');
  planChanged();
  return check;
}

/** Revalida a chave das definições no máximo uma vez por dia, com rede. Falha em silêncio (fica o estado guardado). */
export async function refreshLicence(now = Date.now(), f: typeof fetch = fetch): Promise<void> {
  if (!paywallOn()) return;
  const key = (await getSettings()).licenceKey.trim();
  if (!key || !KEY_RE.test(key) || !navigator.onLine) return;
  const prev = await kvGet<LicenceCheck>('licence');
  if (prev?.key === key && now - prev.checkedAt < DAY) return;
  try {
    await checkLicence(key, now, f);
  } catch (e) {
    console.warn('Validação da licença falhou:', (e as Error).message);
  }
}

// ---- limites do plano grátis

/** Quantas partidas ainda se podem analisar (das mais recentes): todas com Pro, até 20 no total no plano grátis. */
export function diagnosisLimit(limit: number, analysed: number, pro: boolean): number {
  return pro ? limit : Math.min(limit, Math.max(0, FREE_GAMES - analysed));
}

/**
 * O limite do plano grátis está a travar a análise da tua partida mais recente? (para o dizer no Hoje, em vez de silêncio)
 */
export function analysisLocked(games: ChessComGameRecord[], pro: boolean): boolean {
  if (pro) return false;
  const withMoves = games.filter((g) => g.moves);
  const newest = withMoves.reduce<ChessComGameRecord | undefined>((a, g) => (!a || g.endTime > a.endTime ? g : a), undefined);
  return !!newest && (newest.analysed ?? 0) < DIAGNOSIS_V && diagnosisLimit(1, withMoves.filter((g) => (g.analysed ?? 0) >= DIAGNOSIS_V).length, false) === 0;
}

/**
 * Exercícios dos teus erros que se podem treinar: todos com Pro. No plano grátis, os já começados continuam
 * (nunca se perde o que se fez) e entram novos só até haver 10 começados; os novos, pelos mais caros primeiro.
 */
export function trainable(mistakes: Mistake[], pro: boolean): Mistake[] {
  if (pro) return mistakes;
  const started = mistakes.filter((m) => m.card.reps > 0);
  const room = Math.max(0, FREE_MISTAKES - started.length);
  const fresh = mistakes.filter((m) => m.card.reps === 0).sort((a, b) => b.loss - a.loss).slice(0, room);
  return [...started, ...fresh];
}

/** Pedido para abrir o Perfil já na secção Pro (os botões "Ver o Pro" dos ecrãs bloqueados). */
let focusPro = false;
export const requestProFocus = () => { focusPro = true; };
export const takeProFocus = () => { const f = focusPro; focusPro = false; return f; };
