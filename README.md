# Improve Your Chess — treino de aberturas

PWA (Android) para treinar um repertório de aberturas com repetição espaçada (FSRS).
Sem servidor: alojamento estático + dados locais (IndexedDB). Custo 0 €.

## Correr localmente

```bash
npm install
npm run dev      # desenvolvimento
npm test         # testes (parser PGN, grafo, drill, FSRS, candidatos, Chess.com, IndexedDB)
npm run build    # gera dist/ (estático)
```

## Publicar (GitHub Pages)

1. Settings → Pages → Source: **GitHub Actions**.
2. Push para `main` → o workflow `.github/workflows/deploy.yml` testa, compila e publica.
3. No Android (Chrome), abrir o URL → menu → **Instalar app**.

`base: './'` no Vite: funciona também em Cloudflare Pages (pasta `dist`, comando `npm run build`).

## Arquitetura

| Pasta | Conteúdo |
|---|---|
| `src/lib/pgn.ts` | Parser PGN próprio: vários jogos, variantes (RAV), comentários `{}`/`;`, NAGs, `[%w N]`, FEN inicial |
| `src/lib/fen.ts` | FEN normalizada (sem contadores; en passant só se capturável) |
| `src/lib/repertoire.ts` | Arestas por FEN (transposições partilham nó), conflitos, grafo, exportação PGN |
| `src/lib/srs.ts` | FSRS (`ts-fsrs`), fila diária, limite de novos, prioridades |
| `src/lib/drill.ts` | Motor de linhas: caminho até ao alvo, exploração ponderada |
| `src/lib/candidates.ts` | Junta Explorer + cloud eval, lance prático, erros comuns |
| `src/lib/lichess.ts` / `chesscom.ts` | APIs públicas + cache em IndexedDB |
| `src/lib/store.ts` / `db.ts` / `backup.ts` | IndexedDB, importação/reimportação, backup JSON |
| `src/views/*` | Treino, Repertório, Construir, Partidas, Stats, Definições |

Bibliotecas: `chess.js` (regras), `chessground` (tabuleiro do Lichess, GPL-3.0), `ts-fsrs`, `idb`, `preact`, `vite-plugin-pwa`.

## Como funciona o treino

- Cada decisão tua numa posição = um cartão com chave estável `(FEN normalizada, lance UCI)`.
  Reimportar um PGN mantém o histórico de tudo o que não mudou; lances removidos ficam inativos (histórico guardado).
- A sessão escolhe o cartão mais urgente (prioridades do Chess.com → em atraso → novos até ao limite diário),
  joga automaticamente o caminho até lá e pergunta. Cartões em fila no caminho também são perguntados.
  Depois do alvo continua enquanto houver cartões em fila mais abaixo.
- Lance novo: mostrado com seta; joga-o. Erro: mostra o correto, obriga a jogá-lo, cartão → *Again*.
- Cartões em aprendizagem que vencem nos próximos 20 min voltam na mesma sessão.
- Lances do adversário: peso = frequência no Explorer (cache offline) ou, sem dados, peso do PGN
  (`{[%w 30]}` no comentário; por omissão linha principal 3, variantes 1).

## Estado dos requisitos

| Req. | Estado |
|---|---|
| RF-01..05 | ✅ |
| RF-06 (C) | ✅ parcial: adicionar/remover lances e editar comentários no ecrã Construir |
| RF-10..17 | ✅ (RF-17: modo cego nas Definições) |
| RF-20..24 | ✅ (RF-24 usa o nome de abertura do Chess.com/ECO) |
| RF-30, RF-31 | ✅ |
| RF-40..44, RF-46 | ✅ (avaliação de lances fora do multiPv via cloud eval da posição seguinte, até 6 por posição) |
| RF-45 (C) | ❌ Stockfish WASM não implementado |
| RNF-01..05 | ✅ |

### Limitações conhecidas

- O Opening Explorer do Lichess pode exigir autenticação: se responder 401, cria um token pessoal
  (sem permissões) e cola-o em Definições. Fica só no dispositivo e não vai para o backup.
- A cloud eval só cobre posições já analisadas no Lichess; sem ela, não há avaliação nem sugestão "prática".
- Frequências do Explorer offline só existem para posições já consultadas online (cache de 30 dias).
