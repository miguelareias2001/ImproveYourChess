import { useEffect, useState } from 'preact/hooks';

// Safari (iPad) ainda só tem as versões com prefixo webkit
type Doc = Document & { webkitFullscreenEnabled?: boolean; webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void };
type El = HTMLElement & { webkitRequestFullscreen?: () => void };

const doc = document as Doc;
const canFullscreen = !!(doc.fullscreenEnabled || doc.webkitFullscreenEnabled);
const isFullscreen = () => !!(doc.fullscreenElement || doc.webkitFullscreenElement);
// aberta a partir do ecrã principal: já não há barras do browser
const installed = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

/** Ecrã inteiro com um clique; no iPhone (sem esta função no Safari) explica como pôr a app no ecrã principal. */
export function FullscreenButton({ tab }: { tab?: boolean }) {
  const [full, setFull] = useState(isFullscreen);
  const [help, setHelp] = useState(false);

  useEffect(() => {
    const on = () => setFull(isFullscreen());
    document.addEventListener('fullscreenchange', on);
    document.addEventListener('webkitfullscreenchange', on);
    return () => { document.removeEventListener('fullscreenchange', on); document.removeEventListener('webkitfullscreenchange', on); };
  }, []);

  if (!canFullscreen && installed) return null;

  const toggle = () => {
    if (!canFullscreen) return setHelp(true);
    if (isFullscreen()) return void (document.exitFullscreen ? document.exitFullscreen() : doc.webkitExitFullscreen?.());
    const el = document.documentElement as El;
    if (el.requestFullscreen) el.requestFullscreen({ navigationUI: 'hide' }).catch(() => undefined);
    else el.webkitRequestFullscreen?.();
  };

  return (
    <>
      <button class={tab ? 'fs' : 'icon fs'} onClick={toggle} aria-label={full ? 'Sair do ecrã inteiro' : 'Ecrã inteiro'}>
        <svg class={tab ? 'ico' : undefined} viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <path d={full ? 'M9 3v6H3M15 3v6h6M9 21v-6H3M15 21v-6h6' : 'M3 9V3h6M21 9V3h-6M3 15v6h6M21 15v6h-6'} />
        </svg>
        {tab && <span>{full ? 'Sair' : 'Ecrã inteiro'}</span>}
      </button>
      {help && (
        <div class="sheet-bg" onClick={() => setHelp(false)}>
          <div class="sheet" onClick={(e) => e.stopPropagation()}>
            <h2>Ecrã inteiro no iPhone</h2>
            <p class="muted">O Safari do iPhone não deixa as páginas ocuparem o ecrã todo. Põe a app no ecrã principal e abre-a por lá — fica sem barras do browser:</p>
            <ol class="steps">
              <li>Toca em <b>Partilhar</b> (o quadrado com a seta, em baixo)</li>
              <li>Escolhe <b>Adicionar ao ecrã principal</b></li>
              <li>Abre a app pelo ícone <b>Aberturas</b></li>
            </ol>
            <button class="cta big" onClick={() => setHelp(false)}>Percebi</button>
          </div>
        </div>
      )}
    </>
  );
}
