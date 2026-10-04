import { epd, parseMove, playMove, posFromFen, START_FEN, type Position } from './fen';
import { t } from './i18n';

export interface ParsedMove {
  fen: string; // posição normalizada antes do lance
  toFen: string; // posição normalizada depois do lance
  san: string;
  uci: string;
  comment: string;
  nags: number[];
  weight?: number; // peso explícito: [%w N] ou [%weight N] num comentário
  main: boolean; // primeira continuação (não é o 1.º lance de uma variante)
  ply: number; // meio-lance a contar da posição inicial do jogo (1 = primeiro)
  line: string; // lances até aqui, p.ex. "1. e4 e5 2. Nf3"
}

export interface ParsedGame {
  headers: Record<string, string>;
  rootFen: string;
  moves: ParsedMove[];
  errors: string[];
}

type Tok =
  | { t: 'header'; key: string; value: string }
  | { t: 'comment'; v: string }
  | { t: 'open' }
  | { t: 'close' }
  | { t: 'nag'; v: number }
  | { t: 'result' }
  | { t: 'move'; v: string };

const SUFFIX_NAGS: Record<string, number> = { '!': 1, '?': 2, '!!': 3, '??': 4, '!?': 5, '?!': 6 };

function tokenize(text: string): Tok[] {
  const toks: Tok[] = [];
  const s = text.replace(/^﻿/, '');
  let i = 0;
  const n = s.length;
  while (i < n) {
    const c = s[i];
    if (c === ' ' || c === '\n' || c === '\r' || c === '\t') { i++; continue; }
    if (c === '%' && (i === 0 || s[i - 1] === '\n')) { while (i < n && s[i] !== '\n') i++; continue; }
    if (c === '[') {
      const end = s.indexOf(']', i);
      const body = s.slice(i + 1, end < 0 ? n : end);
      const m = body.match(/^\s*(\w+)\s+"((?:[^"\\]|\\.)*)"/);
      if (m) toks.push({ t: 'header', key: m[1], value: m[2].replace(/\\(.)/g, '$1') });
      i = end < 0 ? n : end + 1;
      continue;
    }
    if (c === '{') {
      const end = s.indexOf('}', i);
      toks.push({ t: 'comment', v: s.slice(i + 1, end < 0 ? n : end) });
      i = end < 0 ? n : end + 1;
      continue;
    }
    if (c === ';') {
      const end = s.indexOf('\n', i);
      toks.push({ t: 'comment', v: s.slice(i + 1, end < 0 ? n : end) });
      i = end < 0 ? n : end + 1;
      continue;
    }
    if (c === '(') { toks.push({ t: 'open' }); i++; continue; }
    if (c === ')') { toks.push({ t: 'close' }); i++; continue; }
    if (c === '$') {
      let j = i + 1;
      while (j < n && s[j] >= '0' && s[j] <= '9') j++;
      toks.push({ t: 'nag', v: Number(s.slice(i + 1, j)) });
      i = j;
      continue;
    }
    // palavra
    let j = i;
    while (j < n && !' \n\r\t{}();[$'.includes(s[j])) j++;
    if (j === i) { i++; continue; }
    let w = s.slice(i, j);
    i = j;
    if (w === '1-0' || w === '0-1' || w === '1/2-1/2' || w === '½-½' || w === '*') { toks.push({ t: 'result' }); continue; }
    // retira números de lance ("12." "12..." "12...Nf3")
    w = w.replace(/^\d+\.+/, '');
    if (!w || /^\.+$/.test(w)) continue;
    const suf = w.match(/[!?]+$/);
    if (suf) {
      w = w.slice(0, -suf[0].length);
      if (w) toks.push({ t: 'move', v: w });
      const nag = SUFFIX_NAGS[suf[0]];
      if (nag) toks.push({ t: 'nag', v: nag });
      continue;
    }
    toks.push({ t: 'move', v: w });
  }
  return toks;
}

const WEIGHT_RE = /\[%(?:w|weight)\s+(\d+(?:\.\d+)?)\]/i;

function cleanComment(raw: string): { text: string; weight?: number } {
  const wm = raw.match(WEIGHT_RE);
  const text = raw
    .replace(WEIGHT_RE, '')
    .replace(/\[%[^\]]*\]/g, '') // outras anotações (%clk, %eval, %cal, %csl)
    .replace(/\s+/g, ' ')
    .trim();
  return { text, weight: wm ? Number(wm[1]) : undefined };
}

export function lineLabel(prev: string, ply0: number, ply: number, san: string): string {
  // ply0: meio-lance da raiz (0 se começa nas brancas); ply: índice deste lance
  const abs = ply0 + ply; // 1-based absoluto
  const moveNo = Math.ceil(abs / 2);
  const white = abs % 2 === 1;
  const prefix = white ? `${moveNo}. ` : !prev ? `${moveNo}... ` : '';
  return (prev ? prev + ' ' : '') + prefix + san;
}

interface State {
  pos: Position;
  posBefore: Position | null; // posição antes do último lance
  fen: string | null; // FEN normalizada de `pos` (cache)
  fenBefore: string | null;
  last: ParsedMove | null;
  ply: number;
  line: string;
  lineBefore: string;
  dead: boolean; // variante com lance ilegal: ignorar até fechar
  pendingComment: string;
  firstInVariation: boolean;
}

/** Faz parse de um ou mais jogos PGN, com variantes (RAV), comentários e NAGs (RF-01). Lances depois de `maxPly` são ignorados. */
export function parsePgn(text: string, maxPly = Infinity): ParsedGame[] {
  const toks = tokenize(text);
  const games: ParsedGame[] = [];
  let game: ParsedGame | null = null;
  let st!: State;
  let stack: State[] = [];
  let rootPly0 = 0;

  const startGame = () => {
    game = { headers: {}, rootFen: '', moves: [], errors: [] };
    games.push(game);
    stack = [];
    st = null as unknown as State;
  };
  const ensureBody = () => {
    if (!game) startGame();
    if (!st) {
      const g = game!;
      let pos = posFromFen(START_FEN);
      if (g.headers.FEN) {
        try {
          pos = posFromFen(g.headers.FEN);
        } catch {
          g.errors.push(t('pgnLib.badHeaderFen', { fen: g.headers.FEN }));
        }
      }
      g.rootFen = epd(pos);
      rootPly0 = pos.turn === 'black' ? 1 : 0;
      st = { pos, posBefore: null, fen: null, fenBefore: null, last: null, ply: 0, line: '', lineBefore: '', dead: false, pendingComment: '', firstInVariation: true };
    }
  };

  for (const tok of toks) {
    if (tok.t === 'header') {
      if (!game || (game as ParsedGame).moves.length > 0 || st) startGame();
      game!.headers[tok.key] = tok.value;
      continue;
    }
    if (tok.t === 'result') {
      if (game) { game = null; }
      continue;
    }
    ensureBody();
    const g = game!;
    switch (tok.t) {
      case 'comment': {
        const { text, weight } = cleanComment(tok.v);
        if (st.dead) break;
        if (st.last && !st.firstInVariation) {
          st.last.comment = [st.last.comment, text].filter(Boolean).join(' ');
          if (weight !== undefined) st.last.weight = weight;
        } else {
          st.pendingComment = [st.pendingComment, text].filter(Boolean).join(' ');
        }
        break;
      }
      case 'nag':
        if (st.last && !st.dead) st.last.nags.push(tok.v);
        break;
      case 'open': {
        stack.push(st);
        if (st.posBefore === null) {
          g.errors.push(t('pgnLib.variationFirst'));
          st = { ...st, dead: true, pos: st.pos.clone() };
        } else {
          st = {
            pos: st.posBefore.clone(),
            posBefore: null,
            fen: st.fenBefore,
            fenBefore: null,
            last: null,
            ply: st.ply - 1,
            line: st.lineBefore,
            lineBefore: '',
            dead: st.dead,
            pendingComment: '',
            firstInVariation: true,
          };
        }
        break;
      }
      case 'close':
        if (stack.length) st = stack.pop()!;
        break;
      case 'move': {
        if (st.dead) break;
        if (tok.v === '--' || tok.v === 'Z0' || st.ply >= maxPly) { st.dead = true; break; }
        const mv = parseMove(st.pos, tok.v);
        if (!mv) {
          g.errors.push(t('pgnLib.illegalMove', { move: tok.v, line: st.line || t('pgnLib.start') }));
          st.dead = true;
          break;
        }
        const before = st.pos.clone();
        const fen = st.fen ?? epd(st.pos);
        const { san, uci } = playMove(st.pos, mv);
        const toFen = epd(st.pos);
        const ply = st.ply + 1;
        const line = lineLabel(st.line, rootPly0, ply, san);
        const pm: ParsedMove = {
          fen,
          toFen,
          san,
          uci,
          comment: st.pendingComment,
          nags: [],
          main: !(st.firstInVariation && stack.length > 0),
          ply,
          line,
        };
        g.moves.push(pm);
        st.posBefore = before;
        st.fenBefore = fen;
        st.fen = toFen;
        st.lineBefore = st.line;
        st.line = line;
        st.last = pm;
        st.ply = ply;
        st.pendingComment = '';
        st.firstInVariation = false;
        break;
      }
    }
  }
  return games.filter((gm) => gm.moves.length > 0 || gm.errors.length > 0);
}
