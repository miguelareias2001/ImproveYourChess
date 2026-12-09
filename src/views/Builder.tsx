import { useEffect, useMemo, useState } from 'preact/hooks';
import { TopBar, useApp } from '../app';
import { Board, type Arrow } from '../components/Board';
import { analyzePosition, isBlunderNag, isDubiousNag } from '../lib/analysis';
import { fmtEval, type Candidate } from '../lib/candidates';
import { num, san, t } from '../lib/i18n';
import { applyMove, START, turnOf } from '../lib/fen';
import { moveKey, type RepGraph } from '../lib/repertoire';
import { addMove, getRepMoves, listRepertoires, loadGraph, removeMoveSubtree, setMoveComment } from '../lib/store';
import type { Repertoire } from '../lib/types';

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

export function BuilderView(props: { repId?: string; fen?: string }) {
  const { settings, go, bump, dataVersion, toast } = useApp();
  const [reps, setReps] = useState<Repertoire[]>([]);
  const [repId, setRepId] = useState<string | undefined>(props.repId);
  const [root, setRoot] = useState(props.fen ?? START);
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
    const target = props.fen;
    if (!target || !graph) return;
    const path = graph.pathTo(target);
    if (path) {
      setRoot(path.length ? path[0].fen : target);
      setHist(path.map((e) => ({ fen: e.toFen, san: e.san, uci: e.uci })));
    } else {
      setRoot(target);
      setHist([]);
    }
  }, [props.fen, graph === null]);

  // candidatos online (RF-40, RF-41, RF-43)
  useEffect(() => {
    setCands(null);
    setErr(null);
    if (!navigator.onLine) return;
    let alive = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const r = await analyzePosition(fen, settings, myTurn, { onPartial: (c) => alive && setCands(c), cancelled: () => !alive });
        if (alive && r) setCands(r);
      } catch (e) {
        if (alive) setErr((e as Error).message);
      } finally {
        if (alive) setLoading(false);
      }
    }, 350);
    return () => { alive = false; clearTimeout(timer); };
  }, [fen, myTurn, settings]);

  const inRep = useMemo(() => (graph ? graph.edges(fen) : []), [graph, fen]);
  const arrows: Arrow[] = useMemo(() => {
    const a: Arrow[] = inRep.map((e) => ({ uci: e.uci, brush: !e.mine && isBlunderNag(e.nags) ? 'red' : e.repIds.includes(repId ?? '') ? 'green' : 'blue' }));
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
    if (!rep) { toast(t('builder.pickRep')); return; }
    const m = applyMove(fen, uci);
    if (!m) return;
    const already = inRep.some((e) => e.uci === uci && e.repIds.includes(rep.id));
    if (!already) {
      const main = !inRep.some((e) => e.repIds.includes(rep.id));
      const { conflict } = await addMove(rep, { fen, uci: m.uci, san: m.san, toFen: m.toFen, comment: '', nags: [], main, ply: hist.length + 1, line: formatLine(root, [...hist.map((h) => h.san), m.san]) });
      toast(conflict ? t('builder.addedConflict', { san: san(m.san) }) : t('builder.added', { san: san(m.san), rep: rep.name }));
      bump();
    }
    if (navigate) play(uci);
  }

  async function remove(uci: string) {
    if (!rep) return;
    const e = inRep.find((x) => x.uci === uci);
    if (!e || !confirm(t('builder.removeConfirm', { san: san(e.san), rep: rep.name }))) return;
    const n = await removeMoveSubtree(rep.id, fen, uci);
    toast(t('builder.removed', { n }));
    bump();
  }

  async function editComment(uci: string) {
    if (!rep) return;
    const mv = (await getRepMoves(rep.id)).find((m) => m.key === moveKey(rep.id, fen, uci));
    if (!mv) return;
    const c = prompt(t('builder.commentPrompt', { san: san(mv.san) }), mv.comment);
    if (c === null) return;
    await setMoveComment(rep.id, fen, uci, c.trim());
    bump();
  }

  const lastEdge = hist.length && graph ? graph.edges(hist.length > 1 ? hist[hist.length - 2].fen : root).find((e) => e.uci === hist[hist.length - 1].uci) : undefined;

  return (
    <div class="page">
      <TopBar title={t('builder.title')} />
      <div class="builder-top">
        <select value={repId ?? ''} onChange={(e) => setRepId((e.target as HTMLSelectElement).value || undefined)}>
          {!reps.length && <option value="">{t('builder.noReps')}</option>}
          {reps.map((r) => <option key={r.id} value={r.id}>{r.color === 'white' ? '⚪' : '⚫'} {r.name}</option>)}
        </select>
      </div>
      <Board fen={fen} orientation={color} interactive onMove={play} lastMove={hist[hist.length - 1]?.uci} arrows={arrows} />
      <div class="nav-btns">
        <button onClick={() => setHist([])} disabled={!hist.length}>⏮</button>
        <button onClick={() => setHist(hist.slice(0, -1))} disabled={!hist.length}>◀</button>
        <button onClick={() => go({ name: 'train', plan: { kind: 'review', repId: rep?.id, color, rootFen: fen, label: line ? san(line) : t('builder.start') } })} disabled={!rep}>{t('builder.reviewBranch')}</button>
      </div>
      <div class="line">{line ? san(line) : t('builder.startPos')} {myTurn ? t('builder.yourTurn') : t('builder.oppTurn')}</div>
      {lastEdge?.comment && <div class="comment">💡 {lastEdge.comment}</div>}

      <div class="card">
        <h2>{t('builder.inRep')}</h2>
        {!inRep.length && <p class="muted">{t('builder.noMoves')}</p>}
        <ul class="moves">
          {inRep.map((e) => (
            <li key={e.uci}>
              <button class="san" onClick={() => play(e.uci)}>{san(e.san)}</button>
              {!e.repIds.includes(repId ?? '') && <span class="tag">{t('builder.otherRep')}</span>}
              {myTurn && inRep.length > 1 && <span class="tag warn">{t('builder.conflict')}</span>}
              {!e.mine && isBlunderNag(e.nags) && <span class="tag bad">{t('builder.punish')}</span>}
              {!e.mine && isDubiousNag(e.nags) && <span class="tag">{t('builder.dubious')}</span>}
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
        <h2>{myTurn ? t('builder.candidates') : t('builder.replies')} <span class="muted small">Lichess {settings.ratings.join('/')}</span></h2>
        {!navigator.onLine && <p class="muted">{t('builder.offline')}</p>}
        {loading && <p class="muted">{t('builder.loading')}</p>}
        {err && <p class="error">{err}</p>}
        {cands && cands.length === 0 && <p class="muted">{t('builder.noData')}</p>}
        {cands && cands.length > 0 && (
          <table class="cands">
            <thead><tr><th>{t('builder.colMove')}</th><th>{t('builder.colGames')}</th><th>{t('builder.colScore')}</th><th>{t('builder.colEval')}</th><th></th></tr></thead>
            <tbody>
              {cands.slice(0, 12).map((c) => (
                <tr key={c.uci} class={c.practical ? 'practical' : c.punish ? 'punish' : ''}>
                  <td><button class="san" onClick={() => play(c.uci)}>{san(c.san)}</button>{c.practical && ' ★'}{c.punish && ' ⚠'}</td>
                  <td>{num(c.games)}<span class="muted small"> {pct(c.share)}</span></td>
                  <td>{c.games ? pct(c.winRate) : '—'}</td>
                  <td title={c.lossCp !== undefined ? t('builder.lossVsBest', { cp: c.lossCp }) : ''}>{fmtEval(c)}</td>
                  <td><button class="add" onClick={() => add(c.uci)} disabled={!rep}>+</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p class="muted small">
          {t('builder.legend')}
          {myTurn ? t('builder.legendPractical', { cp: settings.practicalMaxLossCp, games: settings.practicalMinGames }) : t('builder.legendPunish', { cp: settings.punishMinLossCp, pct: Math.round(settings.punishMinShare * 100) })}
        </p>
      </div>
    </div>
  );
}
