import type { Card } from 'ts-fsrs';
import type { Color } from './fen';
import type { Skill } from './puzzles';

export interface Repertoire {
  id: string;
  name: string;
  color: Color;
  source: 'pgn' | 'built' | 'auto' | 'catalog'; // auto: das partidas do Chess.com; catalog: abertura do catálogo
  pgn?: string; // texto original (para referência/reimportação)
  rootFen: string;
  createdAt: number;
  updatedAt: number;
  variants?: Variant[];
  level?: number; // níveis de teoria já acrescentados (auto/catálogo crescem à medida que aprendes)
}

/** Variante com nome (Opening Explorer) dentro de um repertório: treina-se o ramo a partir de `fen`. */
export interface Variant {
  fen: string;
  name: string;
  line: string;
}

/** Aresta do repertório: um lance numa posição, pertencente a um repertório. */
export interface RepMove {
  key: string; // `${repId}|${fen}|${uci}`
  repId: string;
  fen: string;
  uci: string;
  san: string;
  toFen: string;
  comment: string;
  nags: number[];
  weight?: number; // peso explícito do PGN
  main: boolean;
  ply: number;
  line: string;
  mine: boolean; // lance do próprio (a cor do repertório joga nesta posição)
  level?: number; // nível de teoria em que entrou (0 = montagem inicial)
}

/** Cartão FSRS: uma decisão própria (FEN, lance). Chave estável (RF-11). */
export interface SrsCard {
  key: string; // `${fen}|${uci}`
  fen: string;
  uci: string;
  card: Card;
  errors: number; // total de erros (RF-31)
  priority: number; // >0 = prioridade (desvio detetado no Chess.com, RF-22)
  introducedAt?: number; // quando saiu de "novo"
}

export interface ReviewLogEntry {
  id?: number;
  cardKey: string;
  ts: number;
  correct: boolean;
  wasNew: boolean;
  kind?: 'mistake' | 'play' | 'puzzle'; // sem kind: aberturas
}

export interface Gap {
  key: string; // `${fen}|${uci}`
  fen: string;
  uci: string;
  san: string;
  color: Color; // cor do repertório
  line: string;
  count: number;
  lastSeen: number;
  gameUrl?: string;
}

export interface ExplorerMove {
  uci: string;
  san: string;
  white: number;
  draws: number;
  black: number;
}

export interface ExplorerData {
  white: number;
  draws: number;
  black: number;
  moves: ExplorerMove[];
  opening?: { eco: string; name: string } | null;
}

export interface CloudPv {
  moves: string; // UCI separado por espaços
  cp?: number;
  mate?: number;
}

export interface CloudEval {
  depth: number;
  pvs: CloudPv[];
}

export interface CacheEntry<T> {
  key: string;
  ts: number;
  data: T | null; // null = sem dados (404)
}

export interface ChessComGameRecord {
  url: string;
  endTime: number;
  color: Color;
  result: 'win' | 'loss' | 'draw';
  opening: string;
  deviation?: { fen: string; played: string; expected: string[]; line: string };
  gap?: { fen: string; played: string; line: string };
  lastBookLine: string;
  rating?: number; // o teu rating depois da partida
  timeClass?: string; // bullet, blitz, rapid, classical, daily
  oppMoves?: string[]; // `${fen}|${uci}` dos lances do adversário na abertura; só durante a importação (gravado resumido em GameStats)
  oppRating?: number;
  moves?: string[]; // UCI da partida inteira (para o diagnóstico)
  clocks?: number[]; // segundos no relógio de quem jogou, depois de cada meio-lance
  baseTime?: number; // tempo inicial (segundos); sem ele (partidas por correspondência) não há "apuros de tempo"
  analysed?: number; // versão do diagnóstico que já correu nesta partida
  site?: 'lichess'; // sem site: Chess.com (o rating do Lichess é de outra escala)
}

export type MistakeCategory = 'tactic' | 'hanging' | 'opening' | 'endgame' | 'time' | 'middlegame';

/** Erro de uma partida tua, guardado como exercício "encontra o lance" (cartão FSRS próprio). */
export interface Mistake {
  key: string; // `${gameUrl}|${ply}`
  fen: string; // posição antes do teu lance
  lastMove?: string; // UCI do lance anterior do adversário (para mostrar no tabuleiro)
  played: string; // UCI do teu lance
  best: string[]; // lances aceites (o melhor e os quase tão bons), o primeiro é o melhor
  pv: string[]; // melhor linha a partir de `fen`
  reply: string[]; // melhor resposta do adversário ao teu lance
  category: MistakeCategory;
  loss: number; // probabilidade de ganhar perdida (0..2, escala do Lichess)
  hard?: boolean; // o lance certo é raro para o teu nível (Maia/Explorer)
  gameUrl: string;
  ply: number; // meio-lance (0 = primeiro lance das brancas)
  endTime: number;
  opening: string;
  color: Color;
  card: Card;
  errors: number;
}

/** Um problema do Lichess que já resolveste (ou falhaste): a ficha de competências sai das primeiras tentativas. */
export interface PuzzleRecord {
  id: string; // do Lichess
  skill: Skill; // a competência medida ('time': um de tática com relógio)
  rating: number; // do problema
  ts: number; // primeira tentativa
  ok: boolean; // resolvido à primeira (e a tempo)
  placement?: boolean; // do teste de nível: não conta para a ficha
  card?: Card; // só os falhados voltam para revisão
}

export interface Settings {
  newPerDay: number;
  mistakesPerDay: number; // exercícios novos das tuas partidas por dia
  desiredRetention: number;
  opponentWeighting: 'explorer' | 'pgn';
  blindMode: boolean;
  autoplayDelayMs: number;
  ratings: number[];
  speeds: string[];
  practicalMaxLossCp: number;
  practicalMinGames: number;
  punishMinLossCp: number;
  punishMinShare: number; // fração (0.05 = 5%)
  lichessToken: string;
  chesscomUsername: string;
  lichessUsername: string;
  chesscomSyncedAt?: number; // última sincronização das partidas (automática ou o botão)
  onboarded: boolean;
  focusRepId?: string; // abertura de onde vem a lição do "Treino de hoje"
  language: 'auto' | 'pt' | 'en'; // auto: a língua do navegador
  licenceKey: string; // chave do Pro (Polar); viaja na sincronização para os outros aparelhos ativarem sozinhos
  updatedAt?: number; // última mudança de uma definição partilhada entre aparelhos
}

export const DEFAULT_SETTINGS: Settings = {
  newPerDay: 10,
  mistakesPerDay: 5,
  desiredRetention: 0.9,
  opponentWeighting: 'explorer',
  blindMode: false,
  autoplayDelayMs: 350,
  ratings: [1600, 1800, 2000],
  speeds: ['blitz', 'rapid', 'classical'],
  practicalMaxLossCp: 30,
  practicalMinGames: 200,
  punishMinLossCp: 100,
  punishMinShare: 0.05,
  lichessToken: '',
  chesscomUsername: '',
  lichessUsername: '',
  onboarded: false,
  language: 'auto',
  licenceKey: '',
};
