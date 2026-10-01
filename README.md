# Improve Your Chess — treino de aberturas

PWA (Android) para treinar um repertório de aberturas com repetição espaçada (FSRS).
Sem servidor: alojamento estático + dados locais (IndexedDB). Custo 0 €.

## Correr localmente

```bash
npm install
npm run dev      # desenvolvimento
npm test         # testes unitários da lógica (src/lib) — RNF-07
npm run build    # gera dist/ (estático)
```

## Publicar (Cloudflare Pages)

1. Cloudflare → Workers & Pages → Create → Pages → ligar ao repositório GitHub.
2. Branch de produção `main`, comando `npm run build`, pasta `dist`. Cada push para `main` publica.
3. No Android (Chrome), abrir o URL → menu → **Instalar app**.

O workflow `.github/workflows/ci.yml` corre os testes e o build em cada push.

## Arquitetura

| Pasta | Conteúdo |
|---|---|
| `src/lib/pgn.ts` | Parser PGN próprio: vários jogos, variantes (RAV), comentários `{}`/`;`, NAGs, `[%w N]`, FEN inicial |
| `src/lib/fen.ts` | Regras (chessops): FEN normalizada (sem contadores; en passant só se capturável), SAN/UCI |
| `src/lib/repertoire.ts` | Arestas por FEN (transposições partilham nó), conflitos, grafo, exportação PGN |
| `src/lib/srs.ts` | FSRS (`ts-fsrs`), fila diária, limite de novos, prioridades |
| `src/lib/drill.ts` | Motor de linhas: caminho até ao alvo, exploração ponderada |
| `src/lib/session.ts` | Sessão de drill sem UI: fila, respostas, FSRS, aviso de erros do adversário |
| `src/lib/analysis.ts` / `stats.ts` | Análise de candidatos; contadores e piores posições |
| `src/lib/http.ts` | Fila de pedidos por serviço (1 de cada vez, intervalo mínimo, pausa em 429) + cache |
| `src/lib/autorep.ts` | Repertórios automáticos a partir de todas as partidas do Chess.com (melhor lance da cloud eval, adversário pelas tuas partidas/Explorer, variantes com nome do Explorer) |
| `src/lib/candidates.ts` | Junta Explorer + cloud eval, lance prático, erros comuns |
| `src/lib/lichess.ts` / `chesscom.ts` | APIs públicas + cache em IndexedDB |
| `src/lib/store.ts` / `db.ts` / `backup.ts` | IndexedDB, importação/reimportação, backup JSON |
| `src/views/*` | Treino, Repertório, Construir, Partidas, Stats, Definições |

Bibliotecas: `chessops` (regras, GPL-3.0), `chessground` (tabuleiro, GPL-3.0) — ambas do Lichess; `ts-fsrs`, `idb`, `preact`, `vite-plugin-pwa`.

## Repertórios automáticos (Partidas → Importar todas as partidas)

- Descarrega todas as partidas do Chess.com e monta, por cor, uma árvore: nas tuas posições o **melhor lance** da cloud eval
  do Lichess (sem eval: o mais jogado no Explorer); nas do adversário, os lances que os teus adversários jogaram
  (fora das tuas partidas, o Explorer).
- Uma posição entra se for esperada em ≥ 3 partidas (ou 1% das partidas dessa cor); até 20 meios-lances.
  Cada abertura (posição após 2 meios-lances) com ≥ 5% das partidas vira um repertório com o nome do Explorer.
- Variantes = nomes de abertura do Explorer dentro do repertório; cada uma mostra a % dominada (cartões em revisão)
  e tem botão **Treinar** só desse ramo. Reimportar reconstrói os repertórios e mantém o histórico dos cartões.
- Precisa do token do Lichess nas Definições. A primeira montagem faz centenas de pedidos (minutos); depois fica em cache.

## Como funciona o treino

- Cada decisão tua numa posição = um cartão com chave estável `(FEN normalizada, lance UCI)`.
  Reimportar um PGN mantém o histórico de tudo o que não mudou; lances removidos ficam inativos (histórico guardado).
- A sessão escolhe o cartão mais urgente (prioridades do Chess.com → em atraso → novos até ao limite diário),
  joga automaticamente o caminho até lá e pergunta. Cartões em fila no caminho também são perguntados.
  Depois do alvo continua enquanto houver cartões em fila mais abaixo.
- Lance novo: mostrado com seta; joga-o. Erro: mostra o correto, obriga a jogá-lo, cartão → *Again*.
- Cartões em aprendizagem que vencem nos próximos 20 min voltam na mesma sessão.
- Lance do adversário anotado com `?` ou `??` no PGN: o treino avisa "é um erro — pune-o!" e o Construir marca-o a vermelho.
- Lances do adversário: peso = quantas vezes os teus adversários os jogaram nas partidas importadas do Chess.com;
  sem partidas nessa posição, frequência no Explorer (cache offline); sem dados, peso do PGN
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
| RNF-06 | ✅ ~2000 posições: importar ≈ 170 ms (desktop) / ≈ 600 ms (CPU 4× mais lento, telemóvel médio); o ecrã de importação mostra o tempo medido |
| RNF-07 | ✅ toda a lógica em `src/lib` (sem Preact); ecrãs só apresentam. 42 testes |
| RNF-08 | ✅ Lichess: 1 pedido de cada vez, ≥250 ms entre pedidos, pausa de 60 s após 429; cache 30 dias. Chess.com: pedidos em série, todos os meses, passados em cache permanente, mês atual 10 min |

### Limitações conhecidas

- O Opening Explorer do Lichess pode exigir autenticação: se responder 401, cria um token pessoal
  (sem permissões) e cola-o em Definições. Fica só no dispositivo e não vai para o backup.
- A cloud eval só cobre posições já analisadas no Lichess; sem ela, não há avaliação nem sugestão "prática".
- Frequências do Explorer offline só existem para posições já consultadas online (cache de 30 dias).
