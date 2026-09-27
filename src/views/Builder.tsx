import { useEffect, useMemo, useState } from 'preact/hooks';
import { useApp } from '../app';
import { Board, type Arrow } from '../components/Board';
import { fmtEval, markPunishable, mergeCandidates, pickPractical, type Candidate } from '../lib/candidates';
import { db } from '../lib/db';
import { applyMove, START, turnOf } from '../lib/fen';
import { cloudEval, explorer } from '../lib/lichess';
import { moveKey, type RepGraph } from '../lib/repertoire';
import { addMove, listRepertoires, loadGraph, removeMoveSubtree } from '../lib/store';
import type { CloudEval, Repertoire } from '../lib/types';

interface Hist { fen: string; san: string; uci: string }

function formatLine(rootFen: string, sans: string[]): string {
  const blackFirst = rootFen.split(' ')[1] === 'b';
  return sans
    .map((s, i) => {
      const abs = i + (blackFirst ? 1 : 0);
      const n = Math.floor(abs / 2) + 1;
      if (abs % 2 === 0) return `${n}. ${s}`;
      return i === 0 ? `${n}... ${s}` : s;
    })
    .join(' ');
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

export function BuilderView() {
  const { settings, nav, go, bump, dataVersion, toast } = useApp();
  const [reps, setReps] = useState<Repertoire[]>([]);
  const [repId, setRepId] = useState<string | undefined>(nav.builder?.repId);
  const [root, setRoot] = useState(nav.builder?.fen ?? START);
  const [hist, setHist] = useState<Hist[]>([]);
  const [graph, setGraph] = useState<RepGraph | null>(null);
  const [cands, setCands] = useState<Candidate[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const rep = reps.find((r) => r.id === repId);
  const fen = hist.length ? hist[hist.length - 1].fen : root;
  const color = rep?.color ?? 'white';
  const myTurn = turnOf(fen) === color;
  const line = formatLine(root, hist.map((h) => h.san));

  useEffect(() => {
    listRepertoires().then((rs) => {
      setReps(rs);
      if (!repId && rs.length) setRepId(rs[0].id);
    });
  }, [dataVersion]);

  useEffect(() => {
    if (!rep) { setGraph(null); return; }
    loadGraph(rep.color).then(setGraph);
  }, [rep?.id, rep?.color, dataVersion]);

  // navegação vinda de outros ecrãs: reconstrói o caminho a partir do repertório
  useEffect(() => {
    const target = nav.builder?.fen;
    if (!target || !graph) return;
    const path = graph.pathTo(target);
    if (path) {
      setRoot(path.length ? path[0].fen : target);
      setHist(path.map((e) => ({ fen: e.toFen, san: e.san, uci: e.uci })));
    } else {
      setRoot(target);
      setHist([]);
    }
  }, [nav.builder?.fen, graph === null]);

  // candidatos online (RF-40, RF-41, RF-43)
  useEffect(() => {
    setCands(null);
    setErr(null);
    if (!navigator.onLine) return;
    let alive = true;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const [ex, ev] = await Promise.all([explorer(fen, settings), cloudEval(fen, settings)]);
        if (!alive) return;
        let merged = mergeCandidates(fen, ex, ev);
        setCands(merged);
        // avalia as posições filhas dos lances frequentes sem eval (sequencial, com cache)
        const child = new Map<string, CloudEval | null | undefined>();
        const need = merged.filter((c) => c.evalCp === undefined && c.games > 0 && (myTurn ? c.games >= settings.practicalMinGames : c.share >= settings.punishMinShare)).slice(0, 6);
        for (const c of need) {
          if (!alive) return;
          const to = applyMove(fen, c.uci);
          if (!to) continue;
          try { child.set(c.uci, await cloudEval(to.toFen, settings, 1)); } catch { /* ignora */ }
        }
        if (!alive) return;
        merged = mergeCandidates(fen, ex, ev, child);
        if (myTurn) pickPractical(merged, settings.practicalMaxLossCp, settings.practicalMinGames);
        else markPunishable(merged, settings.punishMinLossCp, settings.punishMinShare);
        setCands(merged);
      } catch (e) {
        if (alive) setErr((e as Error).message);
      } finally {
        if (alive) setLoading(false);
      }
    }, 350);
    return () => { alive = false; clearTimeout(t); };
  }, [fen, myTurn, settings]);

  const inRep = useMemo(() => (graph ? graph.edges(fen) : []), [graph, fen]);
  const arrows: Arrow[] = useMemo(() => {
    const a: Arrow[] = inRep.map((e) => ({ uci: e.uci, brush: e.repIds.includes(repId ?? '') ? 'green' : 'blue' }));
    const pr = cands?.find((c) => c.practical);
    if (pr && !inRep.some((e) => e.uci === pr.uci)) a.push({ uci: pr.uci, brush: 'yellow' });
    for (const c of cands ?? []) if (c.punish) a.push({ uci: c.uci, brush: 'red' });
    return a;
  }, [inRep, cands, repId]);

  function play(uci: string) {
    const m = applyMove(fen, uci);
    if (!m) return;
    setHist([...hist, { fen: m.toFen, san: m.san, uci: m.uci }]);
  }

  async function add(uci: string, navigate = true) {
    if (!rep) { toast('Escolhe ou cria um repertório primeiro.'); return; }
    const m = applyMove(fen, uci);
    if (!m) return;
    const already = inRep.some((e) => e.uci === uci && e.repIds.includes(rep.id));
    if (!already) {
      const main = !inRep.some((e) => e.repIds.includes(rep.id));
      const { conflict } = await addMove(rep, { fen, uci: m.uci, san: m.san, toFen: m.toFen, comment: '', nags: [], main, ply: hist.length + 1, line: formatLine(root, [...hist.map((h) => h.san), m.san]) });
      toast(conflict ? `⚠ ${m.san} adicionado, mas já tinhas outra resposta nesta posição.` : `${m.san} adicionado a ${rep.name}`);
      bump();
    }
    if (navigate) play(uci);
  }

  async function remove(uci: string) {
    if (!rep) return;
    const e = inRep.find((x) => x.uci === uci);
    if (!e || !confirm(`Remover ${e.san} e o que só é alcançável por ele em "${rep.name}"?`)) return;
    const n = await removeMoveSubtree(rep.id, fen, uci);
    toast(`${n} lance(s) removidos`);
    bump();
  }

  async function editComment(uci: string) {
    if (!rep) return;
    const d = await db();
    const k = moveKey(rep.id, fen, uci);
    const mv = await d.get('moves', k);
    if (!mv) return;
    const c = prompt(`Comentário para ${mv.san}:`, mv.comment);
    if (c === null) return;
    await d.put('moves', { ...mv, comment: c.trim() });
    bump();
  }

  const lastEdge = hist.length && graph ? graph.edges(hist.length > 1 ? hist[hist.length - 2].fen : root).find((e) => e.uci === hist[hist.length - 1].uci) : undefined;

  return (
    <div class="page">
      <div class="builder-top">
        <select value={repId ?? ''} onChange={(e) => setRepId((e.target as HTMLSelectElement).value || undefined)}>
          {!reps.length && <option value="">— sem repertórios —</option>}
          {reps.map((r) => <option key={r.id} value={r.id}>{r.color === 'white' ? '⚪' : '⚫'} {r.name}</option>)}
        </select>
      </div>
      <Board fen={fen} orientation={color} interactive onMove={play} lastMove={hist[hist.length - 1]?.uci} arrows={arrows} />
      <div class="nav-btns">
        <button onClick={() => setHist([])} disabled={!hist.length}>⏮</button>
        <button onClick={() => setHist(hist.slice(0, -1))} disabled={!hist.length}>◀</button>
        <button onClick={() => go({ tab: 'drill', drill: { repId: rep?.id, color, rootFen: fen, label: line || 'início' } })} disabled={!rep}>🎯 Treinar ramo</button>
      </div>
      <div class="line">{line || '(posição inicial)'} {myTurn ? '— a tua vez' : '— vez do adversário'}</div>
      {lastEdge?.comment && <div class="comment">💡 {lastEdge.comment}</div>}

      <div class="card">
        <h2>No repertório</h2>
        {!inRep.length && <p class="muted">Nenhum lance nesta posição.</p>}
        <ul class="moves">
          {inRep.map((e) => (
            <li key={e.uci}>
              <button class="san" onClick={() => play(e.uci)}>{e.san}</button>
              {!e.repIds.includes(repId ?? '') && <span class="tag">outro rep.</span>}
              {myTurn && inRep.length > 1 && <span class="tag warn">conflito</span>}
              <span class="muted small">{e.comment}</span>
              {e.repIds.includes(repId ?? '') && (
                <span class="acts">
                  <button onClick={() => editComment(e.uci)}>✎</button>
                  <button onClick={() => remove(e.uci)}>✕</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>

      <div class="card">
        <h2>{myTurn ? 'Candidatos' : 'Respostas do adversário'} <span class="muted small">Lichess {settings.ratings.join('/')}</span></h2>
        {!navigator.onLine && <p class="muted">Sem internet.</p>}
        {loading && <p class="muted">A consultar Lichess…</p>}
        {err && <p class="error">{err}</p>}
        {cands && cands.length === 0 && <p class="muted">Sem dados para esta posição.</p>}
        {cands && cands.length > 0 && (
          <table class="cands">
            <thead><tr><th>Lance</th><th>Partidas</th><th>Pont.</th><th>Aval.</th><th></th></tr></thead>
            <tbody>
              {cands.slice(0, 12).map((c) => (
                <tr key={c.uci} class={c.practical ? 'practical' : c.punish ? 'punish' : ''}>
                  <td><button class="san" onClick={() => play(c.uci)}>{c.san}</button>{c.practical && ' ★'}{c.punish && ' ⚠'}</td>
                  <td>{c.games.toLocaleString('pt-PT')}<span class="muted small"> {pct(c.share)}</span></td>
                  <td>{c.games ? pct(c.winRate) : '—'}</td>
                  <td title={c.lossCp !== undefined ? `-${c.lossCp}cp vs melhor` : ''}>{fmtEval(c)}</td>
                  <td><button class="add" onClick={() => add(c.uci)} disabled={!rep}>+</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p class="muted small">
          Pont. = pontuação de quem joga. Aval. = cloud eval (cp) do ponto de vista de quem joga.
          {myTurn ? ` ★ prático: ≤${settings.practicalMaxLossCp}cp do melhor, ≥${settings.practicalMinGames} partidas, melhor pontuação.` : ` ⚠ erro comum: perde ≥${settings.punishMinLossCp}cp e é jogado em ≥${Math.round(settings.punishMinShare * 100)}% das partidas — prepara a punição.`}
        </p>
      </div>
    </div>
  );
}
