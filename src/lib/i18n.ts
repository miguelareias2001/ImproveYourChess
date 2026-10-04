import type { Settings } from './types';

/**
 * Textos da app em português e inglês. `t('chave', { n: 3 })` devolve o texto na língua ativa;
 * `{nome}` é substituído pelo parâmetro e "um|vários" escolhe pelo `n` (1 → o primeiro).
 */
const pt = {
  // app
  'app.loading': 'A carregar…',
  'app.offline': 'Sem internet — o treino funciona; montar aberturas precisa de rede.',
  'app.tab.home': 'Aberturas',
  'app.tab.games': 'Partidas',
  'app.tab.stats': 'Estatísticas',
  'app.tab.profile': 'Perfil',
  'app.back': 'Voltar',
  'app.searchingMistakes': 'A procurar erros nas partidas… {n}/{total}',
  'app.newMistakes': '{n} erro novo para treinar|{n} erros novos para treinar',
  'app.lichessConnected': 'Lichess ligado ✓',
  'app.updatingGames': 'A atualizar partidas…',
  'app.newGames': '{n} partida nova|{n} partidas novas',
  'app.jobBusy': 'Espera que acabe a montagem em curso.',
  'app.jobStarting': 'A começar…',
  'app.jobDone': '{label}: pronto ✓',
  'app.error': 'Erro: {msg}',

  // perfil
  'profile.title': 'Perfil',
  'profile.speed.fast': 'Rápido',
  'profile.speed.normal': 'Normal',
  'profile.speed.slow': 'Lento',
  'profile.restoreConfirm': 'Substituir TODOS os dados atuais pelo backup?',
  'profile.restored': 'Backup restaurado. A recarregar…',
  'profile.analyseBusy': 'Já está a analisar, ou o motor não carregou.',
  'profile.nothingToAnalyse': 'Não há partidas por analisar.',
  'profile.deleteEnginesConfirm': 'Apagar os motores deste dispositivo? Voltam a descarregar-se quando forem precisos.',
  'profile.enginesDeleted': 'Motores apagados.',
  'profile.accounts': 'Contas',
  'profile.lichessOn': 'Ligado — base de dados e avaliações',
  'profile.lichessOff': 'Necessário para montar aberturas',
  'profile.disconnectConfirm': 'Desligar o Lichess?',
  'profile.disconnect': 'Desligar',
  'profile.signIn': 'Entrar',
  'profile.games': 'Partidas',
  'profile.noAccount': 'Nenhuma conta',
  'profile.training': 'Treino',
  'profile.newPerDay': 'Lances novos por dia',
  'profile.newPerDayHint': 'Quantos lances aprendes no treino de hoje',
  'profile.opponentSpeed': 'Velocidade do adversário',
  'profile.blindMode': 'Modo cego',
  'profile.blindModeHint': 'Sem destaque do último lance',
  'profile.language': 'Língua / Language',
  'profile.language.auto': 'Automática',
  'profile.data': 'Dados',
  'profile.export': 'Exportar backup',
  'profile.restore': 'Restaurar backup',
  'profile.advanced': 'Avançado',
  'profile.explorer': 'Explorador de lances',
  'profile.explorerHint': 'Ver e editar a árvore com dados do Lichess',
  'profile.pgn': 'Importar PGN',
  'profile.pgnHint': 'Repertórios teus em PGN',
  'profile.params': 'Parâmetros',
  'profile.paramsHint': 'Ratings do Explorer, FSRS…',
  'profile.mistakesPerDay': 'Exercícios novos por dia',
  'profile.mistakesPerDayHint': 'Erros das tuas partidas que entram no treino',
  'profile.analyseNow': 'Analisar partidas agora',
  'profile.analyseNowHint': 'Procura os teus erros com o Stockfish, no dispositivo',
  'profile.deleteEngines': 'Apagar motores',
  'profile.deleteEnginesHint': 'Liberta ~25 MB; voltam a descarregar-se quando forem precisos',
  'profile.localOnly': 'Os teus dados ficam só neste dispositivo.',
};

export type Key = keyof typeof pt;

const en: Record<Key, string> = {
  // app
  'app.loading': 'Loading…',
  'app.offline': 'No internet — training still works; building openings needs a connection.',
  'app.tab.home': 'Openings',
  'app.tab.games': 'Games',
  'app.tab.stats': 'Stats',
  'app.tab.profile': 'Profile',
  'app.back': 'Back',
  'app.searchingMistakes': 'Looking for mistakes in your games… {n}/{total}',
  'app.newMistakes': '{n} new mistake to train|{n} new mistakes to train',
  'app.lichessConnected': 'Lichess connected ✓',
  'app.updatingGames': 'Updating games…',
  'app.newGames': '{n} new game|{n} new games',
  'app.jobBusy': 'Wait for the current build to finish.',
  'app.jobStarting': 'Starting…',
  'app.jobDone': '{label}: done ✓',
  'app.error': 'Error: {msg}',

  // perfil
  'profile.title': 'Profile',
  'profile.speed.fast': 'Fast',
  'profile.speed.normal': 'Normal',
  'profile.speed.slow': 'Slow',
  'profile.restoreConfirm': 'Replace ALL current data with the backup?',
  'profile.restored': 'Backup restored. Reloading…',
  'profile.analyseBusy': 'Already analysing, or the engine failed to load.',
  'profile.nothingToAnalyse': 'No games left to analyse.',
  'profile.deleteEnginesConfirm': 'Delete the engines from this device? They download again when needed.',
  'profile.enginesDeleted': 'Engines deleted.',
  'profile.accounts': 'Accounts',
  'profile.lichessOn': 'Connected — database and evaluations',
  'profile.lichessOff': 'Needed to build openings',
  'profile.disconnectConfirm': 'Disconnect Lichess?',
  'profile.disconnect': 'Disconnect',
  'profile.signIn': 'Sign in',
  'profile.games': 'Games',
  'profile.noAccount': 'No account',
  'profile.training': 'Training',
  'profile.newPerDay': 'New moves per day',
  'profile.newPerDayHint': 'How many moves you learn in today’s training',
  'profile.opponentSpeed': 'Opponent speed',
  'profile.blindMode': 'Blind mode',
  'profile.blindModeHint': 'No last-move highlight',
  'profile.language': 'Língua / Language',
  'profile.language.auto': 'Automatic',
  'profile.data': 'Data',
  'profile.export': 'Export backup',
  'profile.restore': 'Restore backup',
  'profile.advanced': 'Advanced',
  'profile.explorer': 'Move explorer',
  'profile.explorerHint': 'View and edit the tree with Lichess data',
  'profile.pgn': 'Import PGN',
  'profile.pgnHint': 'Your own repertoires in PGN',
  'profile.params': 'Parameters',
  'profile.paramsHint': 'Explorer ratings, FSRS…',
  'profile.mistakesPerDay': 'New puzzles per day',
  'profile.mistakesPerDayHint': 'Mistakes from your games added to training',
  'profile.analyseNow': 'Analyse games now',
  'profile.analyseNowHint': 'Finds your mistakes with Stockfish, on this device',
  'profile.deleteEngines': 'Delete engines',
  'profile.deleteEnginesHint': 'Frees ~25 MB; they download again when needed',
  'profile.localOnly': 'Your data stays on this device only.',
};

export type Lang = 'pt' | 'en';
export const DICTS: Record<Lang, Record<Key, string>> = { pt, en };

/** 'auto' (ou valor desconhecido): português se o navegador estiver em português, senão inglês. */
export function resolveLang(pref: Settings['language'], nav = typeof navigator === 'undefined' ? '' : navigator.language): Lang {
  if (pref === 'pt' || pref === 'en') return pref;
  return nav.toLowerCase().startsWith('pt') ? 'pt' : 'en';
}

let lang: Lang = resolveLang('auto');

export const getLang = () => lang;
export const locale = () => (lang === 'pt' ? 'pt-PT' : 'en-GB');

export function setLang(l: Lang) {
  lang = l;
  if (typeof document !== 'undefined') document.documentElement.lang = locale();
}

export function t(key: Key, params?: Record<string, string | number>): string {
  let s = DICTS[lang][key];
  if (params?.n !== undefined && s.includes('|')) s = s.split('|')[params.n === 1 ? 0 : 1];
  return params ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m)) : s;
}

/** Número formatado na língua ativa (separador decimal, milhares). */
export const num = (x: number, opts?: Intl.NumberFormatOptions) => x.toLocaleString(locale(), opts);

/** Data formatada na língua ativa. */
export const date = (ts: number, opts?: Intl.DateTimeFormatOptions) => new Date(ts).toLocaleDateString(locale(), opts);
