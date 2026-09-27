import { createContext } from 'preact';
import { useCallback, useContext, useEffect, useState } from 'preact/hooks';
import { getSettings, saveSettings } from './lib/db';
import type { Color } from './lib/fen';
import type { Settings } from './lib/types';
import { DEFAULT_SETTINGS } from './lib/types';
import { DrillView } from './views/Drill';
import { RepertoireView } from './views/Repertoire';
import { BuilderView } from './views/Builder';
import { ChessComView } from './views/ChessCom';
import { StatsView } from './views/Stats';
import { SettingsView } from './views/Settings';

export type Tab = 'drill' | 'rep' | 'build' | 'chesscom' | 'stats' | 'settings';

export interface DrillScope {
  color?: Color;
  repId?: string;
  rootFen?: string; // RF-16: treinar só um ramo
  label?: string;
}

export interface Nav {
  tab: Tab;
  builder?: { fen?: string; repId?: string };
  drill?: DrillScope;
}

interface Ctx {
  settings: Settings;
  setSettings: (s: Settings) => Promise<void>;
  nav: Nav;
  go: (n: Nav) => void;
  dataVersion: number; // incrementa quando repertório/cartões mudam
  bump: () => void;
  toast: (msg: string) => void;
}

export const AppCtx = createContext<Ctx>(null as unknown as Ctx);
export const useApp = () => useContext(AppCtx);

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'drill', label: 'Treino', icon: '🎯' },
  { id: 'rep', label: 'Repertório', icon: '📚' },
  { id: 'build', label: 'Construir', icon: '🔍' },
  { id: 'chesscom', label: 'Partidas', icon: '♟' },
  { id: 'stats', label: 'Stats', icon: '📊' },
  { id: 'settings', label: 'Mais', icon: '⚙' },
];

export function App() {
  const [settings, setS] = useState<Settings>(DEFAULT_SETTINGS);
  const [ready, setReady] = useState(false);
  const [nav, setNav] = useState<Nav>({ tab: 'drill' });
  const [dataVersion, setDV] = useState(0);
  const [toastMsg, setToast] = useState<string | null>(null);
  const [online, setOnline] = useState(navigator.onLine);

  useEffect(() => {
    getSettings().then((s) => { setS(s); setReady(true); });
    const on = () => setOnline(navigator.onLine);
    window.addEventListener('online', on);
    window.addEventListener('offline', on);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', on); };
  }, []);

  const setSettings = useCallback(async (s: Settings) => { setS(s); await saveSettings(s); }, []);
  const toast = useCallback((m: string) => { setToast(m); setTimeout(() => setToast((x) => (x === m ? null : x)), 3500); }, []);
  const bump = useCallback(() => setDV((v) => v + 1), []);

  if (!ready) return <div class="loading">A carregar…</div>;

  const ctx: Ctx = { settings, setSettings, nav, go: setNav, dataVersion, bump, toast };
  return (
    <AppCtx.Provider value={ctx}>
      <div class="app">
        {!online && <div class="offline">Offline — o treino funciona; construção e Chess.com precisam de internet.</div>}
        <main class="content">
          {nav.tab === 'drill' && <DrillView />}
          {nav.tab === 'rep' && <RepertoireView />}
          {nav.tab === 'build' && <BuilderView />}
          {nav.tab === 'chesscom' && <ChessComView />}
          {nav.tab === 'stats' && <StatsView />}
          {nav.tab === 'settings' && <SettingsView />}
        </main>
        <nav class="tabs">
          {TABS.map((t) => (
            <button key={t.id} class={nav.tab === t.id ? 'active' : ''} onClick={() => setNav({ tab: t.id })}>
              <span class="ico">{t.icon}</span>
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
        {toastMsg && <div class="toast" onClick={() => setToast(null)}>{toastMsg}</div>}
      </div>
    </AppCtx.Provider>
  );
}
