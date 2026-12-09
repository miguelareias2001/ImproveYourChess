import { createContext } from 'preact';
import { lazy, Suspense } from 'preact/compat';
import { registerSW } from 'virtual:pwa-register';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { getSettings, saveSettings } from './lib/db';
import type { Color } from './lib/fen';
import { autoSync } from './lib/autosync';
import { autoCloudSync, getSyncState, joinSync, parseSyncCode } from './lib/cloudsync';
import { analyseGames } from './lib/diagnosis';
import { onPlanChange, refreshLicence } from './lib/licence';
import { UnauthorizedError } from './lib/http';
import { pruneLichessCache } from './lib/lichess';
import type { PatternFilter } from './lib/patterns';
import { finishLichessLogin } from './lib/oauth';
import { resolveLang, setLang, t, type Key } from './lib/i18n';
import { listRepertoires } from './lib/store';
import type { Settings } from './lib/types';
import { HomeView } from './views/Home';

// The service worker caches every chunk for offline use; screens execute only when opened.
const OpeningsView = lazy(() => import('./views/Openings').then((m) => ({ default: m.OpeningsView })));
const OpeningView = lazy(() => import('./views/Opening').then((m) => ({ default: m.OpeningView })));
const TrainView = lazy(() => import('./views/Train').then((m) => ({ default: m.TrainView })));
const PlayView = lazy(() => import('./views/Play').then((m) => ({ default: m.PlayView })));
const AddOpeningView = lazy(() => import('./views/AddOpening').then((m) => ({ default: m.AddOpeningView })));
const GamesView = lazy(() => import('./views/Games').then((m) => ({ default: m.GamesView })));
const ProfileView = lazy(() => import('./views/Profile').then((m) => ({ default: m.ProfileView })));
const OnboardingView = lazy(() => import('./views/Onboarding').then((m) => ({ default: m.OnboardingView })));
const BuilderView = lazy(() => import('./views/Builder').then((m) => ({ default: m.BuilderView })));
const PgnView = lazy(() => import('./views/Pgn').then((m) => ({ default: m.PgnView })));
const ParamsView = lazy(() => import('./views/Params').then((m) => ({ default: m.ParamsView })));

/** O que treinar: uma lição, uma revisão (FSRS), praticar linhas já aprendidas ou os erros de um padrão (o treino do dia é o feed do Hoje). */
export type TrainPlan =
  | { kind: 'lesson'; repId: string; lessonId?: string } // sem lessonId: a próxima
  | { kind: 'review'; color?: Color; repId?: string; rootFen?: string; label?: string }
  | { kind: 'practice'; repId: string; lessonIds: string[]; label: string }
  | { kind: 'mistakes'; pattern: PatternFilter }; // exercícios dos erros de um padrão das tuas partidas

export type Route =
  | { name: 'home' }
  | { name: 'openings' }
  | { name: 'games' }
  | { name: 'profile' }
  | { name: 'opening'; repId: string }
  | { name: 'train'; plan: TrainPlan }
  | { name: 'play'; fen: string; color: Color; ply: number } // contra o Maia a partir desta posição
  | { name: 'add'; color?: Color }
  | { name: 'builder'; repId?: string; fen?: string }
  | { name: 'pgn' }
  | { name: 'params' };

export interface Job {
  label: string;
  msg: string;
}

interface Ctx {
  settings: Settings;
  setSettings: (s: Settings) => Promise<void>;
  route: Route;
  go: (r: Route) => void; // empilha (o botão "voltar" do telemóvel regressa)
  replace: (r: Route) => void;
  back: () => void;
  tab: (r: Route) => void; // muda de separador (limpa a pilha)
  dataVersion: number; // incrementa quando repertório/cartões mudam
  bump: () => void;
  toast: (msg: string) => void;
  job: Job | null; // montagem de repertório em curso (continua enquanto navegas)
  runJob: (label: string, fn: (progress: (msg: string) => void) => Promise<string | void>) => Promise<void>;
  diagnose: () => Promise<{ games: number; found: number } | null>; // procura erros nas partidas por analisar
  setBusy: (b: boolean) => void; // a meio de uma ronda do feed: a atualização da app espera (a análise não: o feed não usa os motores)
}

export const AppCtx = createContext<Ctx>(null as unknown as Ctx);
export const useApp = () => useContext(AppCtx);

const TABS: { route: Route; label: Key; icon: string }[] = [
  { route: { name: 'home' }, label: 'app.tab.home', icon: '☀️' },
  { route: { name: 'openings' }, label: 'app.tab.openings', icon: '♞' },
  { route: { name: 'games' }, label: 'app.tab.games', icon: '♟' },
  { route: { name: 'profile' }, label: 'app.tab.profile', icon: '👤' },
];

export function App() {
  const [settings, setS] = useState<Settings | null>(null);
  const [stack, setStack] = useState<Route[]>([{ name: 'home' }]);
  const [dataVersion, setDV] = useState(0);
  const [toastMsg, setToast] = useState<string | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [job, setJob] = useState<Job | null>(null);
  const [busy, setBusy] = useState(false); // ronda do feed a meio
  const [syncNote, setSyncNote] = useState<(() => string) | null>(null); // função: o texto segue a língua ativa
  const [syncError, setSyncError] = useState<string | null>(null); // a sincronização automática falhou: fica até lhe tocares
  const errorsShown = useRef(new Set<string>()); // o mesmo erro só aparece uma vez por sessão (tenta-se a cada regresso à app)
  const jobRef = useRef(false);
  const trainingRef = useRef(false); // a análise das partidas espera enquanto treinas ou jogas (o Stockfish e o Maia ficam para ti)
  const [updateReady, setUpdateReady] = useState(false);
  const [updateSW] = useState(() => registerSW({ immediate: true, onNeedRefresh: () => setUpdateReady(true) }));

  const toast = useCallback((m: string) => { setToast(m); setTimeout(() => setToast((x) => (x === m ? null : x)), 4000); }, []);
  const bump = useCallback(() => setDV((v) => v + 1), []);
  const flashNote = useCallback((note: (() => string) | null) => {
    setSyncNote(() => note);
    if (note) setTimeout(() => setSyncNote((x) => (x === note ? null : x)), 4000);
  }, []);

  const analysing = useRef(false);
  const analyseAgain = useRef(false);
  // erros das partidas em segundo plano (o Stockfish corre noutro fio); o progresso aparece na nota
  const analyseOnce = useCallback(async () => {
    try {
      let shown = 0;
      const r = await analyseGames((n, total, found) => {
        // a mais recente já está analisada, ou há erros novos: o Hoje mostra-os logo, sem esperar pelo fim da análise
        if (n === 1 || found > shown) { shown = found; bump(); }
        setSyncNote(() => () => t('app.searchingMistakes', { n, total }));
      }, undefined, () => trainingRef.current);
      if (!r?.games) return r;
      bump();
      flashNote(r.found ? () => t('app.newMistakes', { n: r.found }) : null);
      return r;
    } catch (e) {
      console.warn('Análise das partidas falhou:', e);
      setSyncNote(null);
      return null;
    }
  }, []);
  /**
   * Pedida a meio de outra (chegaram partidas novas, p. ex. o resto do histórico na primeira importação):
   * null já, e a que está a correr volta a procurar no fim, nas partidas que entretanto chegaram.
   */
  const diagnose = useCallback(async () => {
    if (analysing.current) { analyseAgain.current = true; return null; }
    analysing.current = true;
    try {
      let r;
      do {
        analyseAgain.current = false;
        r = await analyseOnce();
      } while (analyseAgain.current);
      return r;
    } finally {
      analysing.current = false;
    }
  }, []);

  useEffect(() => {
    (async () => {
      // link de sincronização de outro aparelho (QR): liga este antes de carregar os dados
      if (location.hash.includes('sync=')) {
        const code = parseSyncCode(location.hash);
        history.replaceState(null, '', location.pathname + location.search);
        if (code && (code === (await getSyncState())?.code || confirm(t('sync.linkConfirm')))) {
          try {
            await joinSync(code);
            toast(t('sync.done'));
          } catch (e) {
            toast(t('app.error', { msg: (e as Error).message }));
          }
        }
      }
      let s = await getSettings();
      setLang(resolveLang(s.language));
      // quem já tinha repertórios antes do novo ecrã inicial não repete a configuração
      if (!s.onboarded && (await listRepertoires()).length) s = { ...s, onboarded: true };
      try {
        const login = await finishLichessLogin();
        if (login) { s = { ...s, lichessToken: login.token, lichessUsername: s.lichessUsername || (login.username ?? '') }; toast(t('app.lichessConnected')); }
      } catch (e) {
        toast((e as Error).message);
      }
      await saveSettings(s);
      setS(s);
      pruneLichessCache().catch(() => undefined);
    })();
    const on = () => setOnline(navigator.onLine);
    const pop = () => setStack((st) => (st.length > 1 ? st.slice(0, -1) : st));
    window.addEventListener('online', on);
    window.addEventListener('offline', on);
    window.addEventListener('popstate', pop);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', on); window.removeEventListener('popstate', pop); };
  }, []);

  const setSettings = useCallback(async (x: Settings) => { setS(x); await saveSettings(x); }, []);

  // partidas do Chess.com em segundo plano ao abrir a app e ao voltar a ela (no máximo de 15 em 15 min)
  useEffect(() => {
    if (!settings?.onboarded) return;
    const run = async () => {
      let started = false;
      let last = 0;
      const r = await autoSync(() => { started = true; setSyncNote(() => () => t('app.updatingGames')); }, (msg) => {
        // a primeira importação demora minutos: mostra o passo (no máximo 4 vezes por segundo)
        const now = Date.now();
        if (now - last < 250) return;
        last = now;
        setSyncNote(() => () => msg);
      }, (msg) => {
        if (errorsShown.current.has(msg)) return;
        errorsShown.current.add(msg);
        setSyncError(msg);
      }, { onRecent: () => { diagnose(); } });
      if (started) { // senão: outra já em curso, ou ainda não passaram 15 min
        if (r) {
          setSyncError(null);
          setS(await getSettings()); // carimbo da sincronização
          bump();
        }
        flashNote(r?.fresh ? () => t('app.newGames', { n: r.fresh }) : null);
      }
      await diagnose(); // também retoma uma análise interrompida
    };
    const onVisible = () => { if (document.visibilityState === 'visible') run(); };
    run();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [settings?.onboarded]);

  // o plano mudou (chave ativada, experiência começou): a análise das partidas novas retoma já, sem esperar por reabrir a app
  useEffect(() => (settings?.onboarded ? onPlanChange(() => { diagnose(); }) : undefined), [settings?.onboarded]);

  // sincronização entre aparelhos ao abrir a app, ao voltar a ela e ao sair (para levar o treino feito);
  // antes, a chave do Pro revalida-se (no máximo uma vez por dia, só com o paywall ligado)
  useEffect(() => {
    const run = async () => {
      const hidden = document.visibilityState === 'hidden';
      if (!hidden) await refreshLicence();
      if (await autoCloudSync(hidden ? 0 : 30_000, hidden)) {
        setS(await getSettings());
        bump();
      }
    };
    run();
    document.addEventListener('visibilitychange', run);
    return () => document.removeEventListener('visibilitychange', run);
  }, []);

  const runJob = useCallback(async (label: string, fn: (p: (m: string) => void) => Promise<string | void>) => {
    if (jobRef.current) { toast(t('app.jobBusy')); return; }
    jobRef.current = true;
    setJob({ label, msg: t('app.jobStarting') });
    try {
      // no máximo 4 atualizações por segundo: cada uma volta a desenhar o ecrã aberto
      let last = 0;
      const done = await fn((msg) => { const t = Date.now(); if (t - last < 250) return; last = t; setJob({ label, msg }); });
      toast(done || t('app.jobDone', { label }));
    } catch (e) {
      // token inválido: deixa de aparecer "Ligado" e os ecrãs voltam a pedir para entrar no Lichess
      if (e instanceof UnauthorizedError) await setSettings({ ...(await getSettings()), lichessToken: '' });
      toast(t('app.error', { msg: (e as Error).message }));
    } finally {
      jobRef.current = false;
      setJob(null);
      setS(await getSettings()); // o job pode ter gravado definições (ex.: carimbo da sincronização)
      bump();
    }
  }, []);

  const route = stack[stack.length - 1];
  const training = route.name === 'train' || route.name === 'play';
  // não espera pela ronda do Hoje: senão quem fica no Hoje nunca via os erros das suas partidas
  trainingRef.current = training;
  // versão nova publicada: recarrega quando não estás a meio de um treino nem de uma montagem
  useEffect(() => { if (updateReady && !training && !busy && !job) updateSW(true); }, [updateReady, training, busy, job]);

  // o mesmo objeto enquanto nada do que tem muda: uma nota ou um aviso não voltam a desenhar os ecrãs
  const depth = stack.length;
  const ctx = useMemo<Ctx | null>(() => settings && {
    settings,
    setSettings,
    route,
    go: (r) => { setStack((st) => [...st, r]); history.pushState(null, ''); },
    replace: (r) => setStack((st) => [...st.slice(0, -1), r]),
    back: () => (depth > 1 ? history.back() : setStack([{ name: 'home' }])),
    tab: (r) => setStack([r]),
    dataVersion,
    bump,
    toast,
    job,
    runJob,
    diagnose,
    setBusy,
  }, [settings, route, depth, dataVersion, job]);
  const screen = useMemo(() => (
    <main class={training ? 'content full' : 'content'}>
      {route.name === 'home' && <HomeView />}
      {route.name === 'openings' && <OpeningsView />}
      {route.name === 'games' && <GamesView />}
      {route.name === 'profile' && <ProfileView />}
      {route.name === 'opening' && <OpeningView repId={route.repId} />}
      {route.name === 'train' && <TrainView key={route} plan={route.plan} />}
      {route.name === 'play' && <PlayView key={route} fen={route.fen} color={route.color} ply={route.ply} />}
      {route.name === 'add' && <AddOpeningView color={route.color} />}
      {route.name === 'builder' && <BuilderView repId={route.repId} fen={route.fen} />}
      {route.name === 'pgn' && <PgnView />}
      {route.name === 'params' && <ParamsView />}
    </main>
  ), [route]);

  if (!settings || !ctx) return <div class="loading">{t('app.loading')}</div>;
  // trocar de língua volta a montar os ecrãs (os textos que já carregaram também mudam)
  const lang = resolveLang(settings.language);
  setLang(lang);

  return (
    <AppCtx.Provider value={ctx}>
      <div class="app" key={lang}>
        {!online && <div class="offline">{t('app.offline')}</div>}
        {!settings.onboarded ? (
          <Suspense fallback={<div class="loading" role="status">{t('app.loading')}</div>}><OnboardingView /></Suspense>
        ) : (
          <>
            <Suspense fallback={<main class="content"><div class="loading" role="status">{t('app.loading')}</div></main>}>
              {screen}
            </Suspense>
            {!training && (
              <nav class="tabs">
                {TABS.map((tb) => (
                  <button key={tb.label} class={stack[0].name === tb.route.name ? 'active' : ''} onClick={() => ctx.tab(tb.route)}>
                    <span class="ico">{tb.icon}</span>
                    <span>{t(tb.label)}</span>
                  </button>
                ))}
              </nav>
            )}
          </>
        )}
        {!training && (syncError || syncNote) && (
          <div class="sync-notes">
            {syncError && settings.onboarded && (
              <button class="sync-note error" role="alert" onClick={() => { setSyncError(null); ctx.tab({ name: 'games' }); }}>{syncError}</button>
            )}
            {syncNote && <div class="sync-note" role="status">{syncNote()}</div>}
          </div>
        )}
        {toastMsg && <div class={training ? 'toast high' : 'toast'} onClick={() => setToast(null)}>{toastMsg}</div>}
      </div>
    </AppCtx.Provider>
  );
}

/** Cabeçalho de um ecrã secundário: voltar + título. */
export function TopBar({ title, right }: { title: string; right?: preact.ComponentChildren }) {
  const { back } = useApp();
  return (
    <header class="topbar">
      <button class="icon" onClick={back} aria-label={t('app.back')}>‹</button>
      <h1>{title}</h1>
      <div class="topbar-right">{right}</div>
    </header>
  );
}
