import { useEffect, useState } from 'preact/hooks';
import { TopBar, useApp } from '../app';
import { MiniBoard } from '../components/MiniBoard';
import { lichessLookup } from '../lib/autorep';
import { buildCatalogRepertoire, CATALOG, catalogPreview, catalogRepId, type CatalogEntry } from '../lib/catalog';
import type { Color } from '../lib/fen';
import { listRepertoires } from '../lib/store';

export function AddOpeningView(props: { color?: Color }) {
  const { settings, go, runJob, job, toast, dataVersion } = useApp();
  const [color, setColor] = useState<Color>(props.color ?? 'white');
  const [have, setHave] = useState(new Set<string>());

  useEffect(() => { listRepertoires().then((rs) => setHave(new Set(rs.map((r) => r.id)))); }, [dataVersion]);

  function add(e: CatalogEntry) {
    if (!settings.lichessToken) { toast('Para montar aberturas precisas de ligar o Lichess (Perfil).'); go({ name: 'profile' }); return; }
    if (!navigator.onLine) { toast('Sem internet.'); return; }
    runJob(`A montar ${e.name}`, async (p) => {
      await buildCatalogRepertoire(e, lichessLookup(settings), (n) => p(`${n} posições analisadas no Lichess…`));
      return `${e.name} pronta — já a podes treinar ✓`;
    });
  }

  return (
    <div class="page">
      <TopBar title="Adicionar abertura" />
      <p class="muted">A app monta a abertura com os melhores lances (Lichess) e as respostas mais comuns dos adversários. Demora cerca de 1 minuto.</p>
      <div class="seg">
        <button class={color === 'white' ? 'on' : ''} onClick={() => setColor('white')}>Brancas</button>
        <button class={color === 'black' ? 'on' : ''} onClick={() => setColor('black')}>Pretas</button>
      </div>
      <div class="catalog">
        {CATALOG.filter((e) => e.color === color).map((e) => {
          const id = catalogRepId(e);
          const building = job?.label === `A montar ${e.name}`;
          return (
            <div class="cat-card" key={e.id}>
              <MiniBoard fen={catalogPreview(e)} orientation={e.color} />
              <div class="cat-body">
                <b>{e.name}</b>
                <span class="muted small">{e.blurb}</span>
                {have.has(id) ? (
                  <button class="small-btn done" onClick={() => go({ name: 'opening', repId: id })}>✓ Abrir</button>
                ) : (
                  <button class="small-btn" disabled={!!job} onClick={() => add(e)}>{building ? job!.msg : 'Adicionar'}</button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <p class="muted small center">Tens um PGN teu? Perfil → Avançado → Importar PGN.</p>
    </div>
  );
}
