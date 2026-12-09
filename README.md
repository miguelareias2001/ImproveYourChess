# Improve Your Chess — treino de aberturas

PWA (Android) para treinar um repertório de aberturas com repetição espaçada (FSRS).
Alojamento estático + dados locais (IndexedDB). O único servidor é opcional: guarda, cifrados, os dados de quem
sincroniza aparelhos (Cloudflare Pages Function + KV, plano gratuito).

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
3. Sincronização de aparelhos: Workers & Pages → KV → criar um namespace (p. ex. `iyc-sync`); no projeto Pages →
   Settings → Bindings → adicionar **KV namespace** com o nome `SYNC` (em Production; Preview só se usares outros branches) e voltar a publicar.
   Sem isto a app funciona na mesma, só a sincronização responde 503.
4. No Android (Chrome), abrir o URL → menu → **Instalar app**.
5. Plano Pro (opcional, desligado por omissão): ver [Plano Pro](#plano-pro).

O workflow `.github/workflows/ci.yml` corre os testes e o build em cada push.
`public/_headers` aplica a CSP (só Lichess e Chess.com na rede; `wasm-unsafe-eval` para os motores) e os outros cabeçalhos de segurança no Cloudflare Pages.

### Motores no dispositivo

`scripts/engines.mjs` (corre antes de `dev`/`build`) copia o Stockfish de `node_modules` para `public/engine/`; o
WebAssembly do onnxruntime-web sai do build em `assets/`. O modelo Maia-2 rapid (`maia2-rapid.int8.onnx`, 24,2 MB, MIT, de github.com/CSSLab/maia2, exportado para ONNX com os pesos em int8 por `scripts/maia2-export.py`) está
no repositório. Abrir a app não descarrega nada disto: os ficheiros só são pedidos na primeira análise e depois ficam
na cache `engine-sf<versão>-ort<versão>` do service worker (funcionam offline); quando o Stockfish ou o onnxruntime mudam de
versão a cache muda de nome e a antiga apaga-se ao arrancar. Perfil → Avançado → **Apagar motores** limpa-as. Se um motor
não carregar ou o Stockfish ficar 60 s sem responder, o pedido falha e o próximo arranca o motor de novo.
Uma versão nova da app só entra (recarrega) fora do treino e de montagens em curso.

### Livro de aberturas

O Maia-2 não foi treinado nos 10 primeiros meios-lances (prevê lances como 1.Ch3). Aí, sem Explorer (sem rede ou sem
Lichess ligado), "o que um humano jogaria" vem de `public/opening-book.txt` (`src/lib/book.ts`): por posição (FEN normalizada) e
escalão de rating do Lichess de quem joga (<1400, 1400–1799, ≥1800), os lances com ≥ 2%, em posições com ≥ 150 partidas
nesse escalão (~9700 posições, ~300 KB comprimido; com 50 partidas seria ~1 MB para mais 6% dos lances); fora do livro, o Maia. Vem da [base de dados aberta do Lichess](https://database.lichess.org/) (licença
CC0): as primeiras 4 milhões de partidas rated blitz e rapid (sem bots) de setembro de 2026. Fica no precache do service
worker (funciona offline). Para gerar de novo (lê o ficheiro em stream, sem o guardar no disco):

```sh
curl -s https://database.lichess.org/standard/lichess_db_standard_rated_2026-09.pgn.zst | zstd -dc | node --max-old-space-size=8192 scripts/book.mjs 4000000
```

## Plano Pro

Desligado por omissão: sem `VITE_CHECKOUT_URL` no build, `isPro()` é sempre verdadeiro, nenhuma UI de Pro aparece e a
app funciona como sempre. Tudo o que decide o plano está em `src/lib/licence.ts`.

| Variável | Onde | Para quê |
|---|---|---|
| `VITE_CHECKOUT_URL` | build (Cloudflare Pages → Settings → Variables, tipo texto, em Production) | Liga o paywall. Ligação de checkout da Polar (Checkout Link do produto Pro) que o botão "Assinar o Pro" abre |
| `VITE_PORTAL_URL` | build | Portal de cliente da Polar (`https://polar.sh/<a-tua-org>/portal`): gerir/cancelar a subscrição e recuperar a chave |
| `POLAR_ORG_ID` | runtime das Functions (mesmo ecrã) | Id da organização na Polar. Sem ele `api/licence` responde 503 |
| `SYNC_REQUIRES_PRO` | runtime, **o último a ligar** | `1`: o `PUT` da sincronização exige uma chave Pro (precisa também de `POLAR_ORG_ID`). Liga-o só depois de o build com `VITE_CHECKOUT_URL` estar publicado e as apps dos utilizadores atualizadas: as versões antigas não enviam a chave e levariam 402 |
| `POLAR_API_URL` | runtime, opcional | Só para testar com a sandbox (`https://sandbox-api.polar.sh`); por omissão `https://api.polar.sh` |

As variáveis `VITE_*` entram no build: depois de as mudar é preciso voltar a publicar. Ordem para ligar:
1) `POLAR_ORG_ID`, `VITE_CHECKOUT_URL` e `VITE_PORTAL_URL`, e publicar; 2) uns dias depois (as apps instaladas
atualizam-se ao abrir), `SYNC_REQUIRES_PRO=1`. Para testar localmente: `VITE_CHECKOUT_URL=https://example.com npm run dev`.

**Estados** (`planFor`):

- **Experiência:** 14 dias a contar da primeira análise de partidas (`trialStart` no `kv`). A data viaja na sincronização
  (fica a mais antiga) e num backup restaurado não recua, para não recomeçar noutro aparelho. Antes da primeira análise
  a experiência ainda não começou.
- **Pro:** chave válida. A app pergunta à Function `api/licence` (que pergunta à Polar pelo endpoint público
  `POST /v1/customer-portal/license-keys/validate` com `key` e `organization_id`; ativa = `status: "granted"` e
  `expires_at` no futuro ou vazio) ao colar a chave e depois no máximo uma vez por dia com rede. A resposta traz
  `until` = validação + 30 dias: sem rede, o Pro dura até lá; uma falha de rede ou da Polar (502/503) nunca o tira.
  Só um 404 da Polar quer dizer chave inválida; outro 4xx (quase sempre `POLAR_ORG_ID` errado) ou 5xx conta como serviço
  indisponível. A Function guarda a resposta na Cache API do Cloudflare (chave da cache = SHA-256 da chave): ativa 24 h,
  inativa 5 min (quem renova não fica um dia no grátis). A chave fica nas definições e viaja na sincronização: os outros aparelhos validam-na
  sozinhos. Não vai nos backups exportados, e restaurar um backup mantém a chave deste aparelho. A última validação (`licence` no `kv`) é de cada aparelho.
- **Grátis:** a experiência acabou e não há chave ativa (ou a chave foi revogada, ou ficou 30 dias sem validar). Uma chave
  que ainda não se conseguiu confirmar (sem rede, Polar em baixo) aparece como "por confirmar", não como caducada. Quando o
  plano muda (chave ativada), a procura de erros nas partidas por analisar retoma logo.

**Grátis para sempre:** aberturas, catálogo, problemas, ronda do Hoje, ficha, estatísticas, PGN, backup e o
diagnóstico das 20 partidas mais recentes (no total: as primeiras 20 analisadas), com treino de até 10 exercícios dos
teus erros. Quando o limite trava a análise da partida mais recente, o Hoje diz isso numa frase com **Ver o Pro**. **Pro:** a análise contínua das partidas novas, os restantes exercícios dos erros, Erros por tipo, jogar
contra o Maia e enviar dados para a sincronização. Perder o Pro nunca apaga dados: os exercícios já começados continuam a
voltar; só deixam de entrar novos. Onde algo é Pro aparece uma frase e o botão **Ver o Pro** (Perfil → Plano); não há
pop-ups.

**Sincronização paga, imposta no servidor:** com `SYNC_REQUIRES_PRO=1` (e `POLAR_ORG_ID`), o `PUT` de
`functions/api/sync/[id].ts` exige uma chave ativa no cabeçalho `X-Licence-Key` (402 sem ela); o `GET` fica livre. Se a
Polar não responder (em baixo, 429 ou outro 4xx que não 404), só passa uma chave que o servidor já confirmou como Pro
nos últimos 30 dias (registo na Cache API, apagado quando a Polar a dá como inativa): quem pagou não fica bloqueado e
uma chave inventada não aproveita a falha. Uma chave nunca confirmada recebe 503. Sem contas, o servidor não consegue
confirmar uma experiência: por isso, na experiência e no plano grátis, a sincronização é **só de leitura** — o aparelho
liga-se a um código e recebe os dados dos outros, mas não envia os seus. Assim ninguém perde dados (recuperar noutro
aparelho é sempre possível) e só quem tem Pro escreve no servidor.

## Sincronizar aparelhos

Perfil → **Sincronizar aparelhos** → Criar código. Os outros aparelhos leem o QR (abre a app com `#sync=CÓDIGO`) ou
escrevem o código (Perfil, ou "Já usas a app noutro aparelho?" no início). Não há contas: o código (26 letras e
algarismos, aleatório) é a chave.

1. Do código saem um id (SHA-256) e uma chave AES-GCM. O servidor (`functions/api/sync/[id].ts`) só vê o id e um
   bloco cifrado; sem o código não consegue ler nada.
2. Cada sincronização: lê o bloco, junta-o com os dados locais registo a registo, grava e envia de volta só se mudou.
   Corre ao abrir a app, ao voltar a ela (no máximo de 30 em 30 s) e ao sair dela.
3. Regras da junção: cartões e exercícios ficam com a revisão mais recente; o histórico de revisões é a união; um
   repertório e os seus lances vêm do aparelho que o mudou por último; repertórios e lacunas apagados não voltam
   (marca de apagado); nas definições ganha a mudança mais recente. O token do Lichess e o estado da importação do
   Chess.com ficam em cada aparelho.
4. **Apagar os dados do servidor** (Perfil, com confirmação): `DELETE` substitui o bloco por um registo vazio. O código
   deixa de funcionar (410) em todos os aparelhos, que se desligam na sincronização seguinte; assim um aparelho ainda
   ligado não volta a enviar os dados apagados. Os dados de cada aparelho ficam lá. Para voltar a sincronizar, cria-se
   um código novo. O KV é eventualmente consistente (até ~60 s entre regiões): um aparelho que sincronize nesse minuto
   pode ainda ler o bloco antigo e reenviá-lo. Não se fecha essa janela no código; a confirmação, o aviso e a política
   de privacidade dizem para manter os outros aparelhos fechados durante um minuto.

No iPhone, a app instalada no ecrã principal não partilha dados com o Safari: ler o QR com a câmara abre o Safari, por
isso aí escreve-se o código dentro da app.

## Línguas

A app está em português e inglês. Por omissão segue a língua do navegador (português se começar por `pt`, senão
inglês); Perfil → **Língua / Language** fixa uma delas (fica no backup). Trocar redesenha a app sem recarregar; datas e
números seguem a língua ativa (`pt-PT` / `en-GB`). Os nomes de aberturas do Lichess/Chess.com não se traduzem. Os lances
aparecem em notação portuguesa em PT (R, D, T, B, C) e inglesa em EN, sempre por `san()` em `src/lib/i18n.ts`, chamada
uma única vez onde o lance entra no texto (`t()` não converte os parâmetros); a notação guardada e a dos PGN exportados é sempre a inglesa. O manifest da PWA não pode mudar de língua e está em inglês.

Para acrescentar um texto:

1. Em `src/lib/i18n.ts`, junta a chave ao dicionário `pt` e ao `en` (sem ela no `en`, o `tsc` falha).
   `{nome}` é um parâmetro; `"1 partida nova|{n} partidas novas"` escolhe a forma pelo parâmetro `n`.
2. No código, `t('ecra.chave', { n })`; números e datas com `num()` / `date()` do mesmo módulo.
3. Textos em constantes de módulo não mudam com a língua: chama `t` quando o texto é mostrado.

## Arquitetura

| Pasta | Conteúdo |
|---|---|
| `src/lib/pgn.ts` | Parser PGN próprio: vários jogos, variantes (RAV), comentários `{}`/`;`, NAGs, `[%w N]`, FEN inicial |
| `src/lib/fen.ts` | Regras (chess.js): FEN normalizada (sem contadores; en passant só se capturável), SAN/UCI |
| `src/lib/repertoire.ts` | Arestas por FEN (transposições partilham nó), conflitos, grafo, exportação PGN |
| `src/lib/srs.ts` | FSRS (`ts-fsrs`), fila diária, limite de novos, prioridades |
| `src/lib/drill.ts` | Motor de linhas: caminho até ao alvo, exploração ponderada |
| `src/lib/session.ts` | Sessão de drill sem UI: fila, respostas, FSRS, aviso de erros do adversário; exercícios dos teus erros |
| `src/lib/analysis.ts` / `stats.ts` | Análise de candidatos; estatísticas de treino e partidas (atividade, minutos de treino × rating, precisão, progresso, linhas, resultados, saídas da teoria, rating) |
| `src/lib/autosync.ts` | Sincronização automática das partidas ao abrir/voltar à app (15 min, uma de cada vez) |
| `src/lib/http.ts` | Fila de pedidos por serviço (1 de cada vez, intervalo mínimo, pausa em 429) + cache |
| `src/lib/autorep.ts` | Repertórios automáticos a partir de todas as partidas do Chess.com e do Lichess (melhor lance da cloud eval, adversário pelas tuas partidas/Explorer, variantes com nome do Explorer) |
| `src/lib/candidates.ts` | Junta Explorer + cloud eval, lance prático, erros comuns |
| `src/lib/lichess.ts` / `chesscom.ts` | APIs públicas + cache em IndexedDB; partidas do Lichess (NDJSON, incremental) convertidas para o formato do Chess.com |
| `src/lib/store.ts` / `db.ts` / `backup.ts` | IndexedDB, importação/reimportação, backup JSON |
| `src/lib/cloudsync.ts` + `functions/api/sync/[id].ts` | Sincronizar aparelhos: código, cifra AES-GCM, junção registo a registo; Function que guarda o bloco no KV |
| `src/lib/licence.ts` + `functions/api/licence.ts` | Plano Pro: estado (desligado, experiência, Pro, grátis), limites do plano grátis, validação da chave na Polar |
| `src/lib/lessons.ts` | Lições de uma abertura (caminho estilo Lotus): linhas por frequência, ≤ 4 lances novos cada |
| `src/lib/deepen.ts` | Teoria que cresce: quando o caminho de uma abertura auto/catálogo está quase no fim, monta o nível seguinte |
| `src/lib/catalog.ts` | Catálogo de 20 aberturas populares montadas com o Lichess; "Adotar o meu lance" |
| `src/lib/overview.ts` | Resumo para o ecrã inicial: domínio, revisões, próxima lição, dias da semana com treino |
| `src/lib/diagnose.ts` / `diagnosis.ts` | Erros das tuas partidas: perda de probabilidade de ganhar, tipo de erro, "difícil para o teu nível"; análise em segundo plano |
| `src/lib/play.ts` + `src/views/Play.tsx` | Jogar contra o Maia: o que um humano do teu rating jogaria (Explorer, senão livro de aberturas, senão Maia), sorteio do lance, fim da partida |
| `src/lib/book.ts` | Livro de aberturas offline (meios-lances 0..9, base de dados do Lichess, gerado por `scripts/book.mjs`) |
| `src/lib/patterns.ts` | Padrões de erro (tipo; abertura pelo nome): os que mais vale treinar, os exercícios de cada um, quantos já sabes de cor e a tendência (erros por 10 partidas, recentes × anteriores) |
| `src/lib/mistakeExplain.ts` | Frase depois de responderes a um exercício: o que o teu lance deixava e o que o melhor lance fazia (factos do motor) |
| `src/lib/engine.ts` / `uci.ts` | Stockfish 19 lite (WASM, 1 fio) num Web Worker; pedidos em série; leitura UCI |
| `src/lib/maia.ts` / `maiaClient.ts` / `src/workers/maia.worker.ts` | Maia-2 rapid (ONNX, onnxruntime-web) num worker: lance provável de um humano de certo rating (categorias <1100, de 100 em 100, ≥2000) |
| `src/lib/i18n.ts` | Textos em português e inglês, `t()`, língua ativa e formatação de datas/números |
| `src/lib/oauth.ts` | "Entrar com Lichess" (OAuth PKCE, sem permissões) para o Opening Explorer |
| `src/views/*` | Configuração inicial, Aberturas (início), Abertura, Treino, Catálogo, Partidas, Estatísticas, Perfil; Avançado: Explorador, PGN, Parâmetros |

Bibliotecas: `chess.js` (regras, BSD-2), `ts-fsrs`, `idb`, `preact`, `uqr`, `vite-plugin-pwa`. O tabuleiro (`src/components/Board.tsx`) é nosso.

## Repertórios automáticos (configuração inicial ou Partidas → Importar)

- Descarrega todas as partidas do Chess.com e monta, por cor, uma árvore: nas tuas posições o **melhor lance** da cloud eval
  do Lichess (sem eval: o mais jogado no Explorer); nas do adversário, os lances que os teus adversários jogaram
  (fora das tuas partidas, o Explorer).
- Uma posição entra se for esperada em ≥ 3 partidas (ou 1% das partidas dessa cor); até 20 meios-lances.
  Cada abertura (posição após 2 meios-lances) com ≥ 5% das partidas vira um repertório com o nome do Explorer.
- Variantes = nomes de abertura do Explorer dentro do repertório; cada uma mostra a % dominada (cartões em revisão)
  e tem botão **Treinar** só desse ramo. Reimportar reconstrói os repertórios e mantém o histórico dos cartões.
- Precisa do Lichess ligado (Perfil). A primeira montagem faz centenas de pedidos (minutos); depois fica em cache.

## Como funciona (inspirado no Lotus Chess)

- **Primeira utilização:** Entrar com Lichess → username do Chess.com e/ou do Lichess (monta o repertório
  das tuas partidas) ou escolher aberturas do catálogo. Sem contas, o PGN continua em Perfil → Avançado.
- **Hoje (feed):** o separador abre diretamente numa ronda de 10 posições, uma por ecrã. Ordem: até 3 erros da tua última
  partida; depois, alternados por tipo, até 4 exercícios das partidas da fila FSRS, até 2 problemas falhados que venceram e
  até 3 linhas das aberturas que venceram; o resto (pelo menos 3) são problemas novos das competências mais fracas da ficha,
  100 pontos abaixo do teu rating nessa competência. Um erro à primeira (ou "Não sei", ou o relógio a zero) conta como falhado
  e mostra a solução; depois "Seguinte" ou deslizar para cima. No fim: os dias da semana com treino, acertos à primeira e
  **Mais 10** (sem repetir posições do dia).
- **Problemas:** ~5 000 problemas da base do Lichess (CC0) em `public/puzzles.txt`, gerados por `scripts/puzzles.mjs`
  (populares, muito jogados e com rating estável; 50 por competência e escalão de 100 pontos). Descarregam-se uma vez e
  ficam offline. Cada problema resolvido ou falhado grava-se no store `puzzle`; os falhados viram cartões FSRS e voltam.
- **Perfil** (separador 👤): no topo, contas (Lichess e partidas), língua, sincronização e backup; depois a **ficha**, com seis competências — tática, cálculo, finais, aberturas, segurança das peças e gestão do tempo
  (problemas de tática com relógio de 15 s + 5 s por lance). Cada uma tem um rating tipo Elo que só mexe com a **primeira
  tentativa a um problema nunca visto** (revisões e teste de nível não contam); muito no início, depois estabiliza.
  Com menos de 5 problemas a barra é uma estimativa (às riscas). O número ao lado é a mudança em 30 dias; o rating
  não aparece depois de cada problema nem no fim da ronda. **Teste de nível** (na primeira vez): 10 problemas alternando competências, cada
  resposta mexe o alvo cada vez menos (400, 300, … 30); começa 300 acima do teu rating de partidas (ou em 1000).
  Os exercícios das tuas partidas passam à frente do teste assim que a análise os encontra (antes de começar ou entre dois
  problemas) e, numa ronda já começada sem nenhum, entram até 3 a seguir à posição em que vais. Cada posição diz com que cor jogas.
- **Abertura:** caminho de lições por frequência (a primeira por aprender está a laranja; as seguintes bloqueadas)
  e **Linhas que sei**, agrupadas por variante, com **Praticar** (jogar de memória as já aprendidas).
- **Teoria que cresce:** quando falta ≤ 1 lição numa abertura automática ou do catálogo (e o Lichess está ligado), a app
  monta em segundo plano o nível seguinte: +6 meios-lances e respostas do adversário com metade da frequência mínima
  (até 3 níveis). Os teus lances já no repertório mantêm-se; os lances novos ficam marcados com o nível e as lições
  aparecem no fim do caminho, em "Teoria mais profunda". Reimportar/atualizar volta ao nível 0 (o histórico fica).
- **Lição:** 1) a linha com setas verdes nos lances novos; 2) a mesma linha de memória; 3) revisão rápida da abertura.
- **Revisão:** FSRS como antes — cada decisão tua numa posição é um cartão `(FEN normalizada, lance UCI)`; a sessão joga
  o caminho até à posição e pergunta. Erro: setas verde/vermelha, obriga a jogar o certo, cartão → *Again*.
  Numa linha fixa, cartões em revisão que ainda não venceram só contam se errares.
- **Lance diferente mas bom** (cloud eval a ≤ 15 cp): "Manter" (não conta como erro) ou "Adotar" (troca o lance no
  repertório; aberturas automáticas/do catálogo voltam a crescer a partir dele).
- **Estatísticas** (separador): atividade de 90 dias, **treino e rating** (minutos por semana de aberturas, erros
  das partidas e jogo contra o Maia — intervalos entre respostas, no máximo 2 min cada — com o rating por cima), precisão por semana, progresso do repertório, linhas mais
  fracas/fortes; das partidas, resultados por abertura e cor, **erros por tipo** (a mesma tendência por 10 partidas, com
  uma frase "estás a errar menos/mais"; cada tipo mostra quantos exercícios já sabes de cor — o FSRS prevê que os lembras
  durante ≥ 21 dias — e **Treinar** abre até 10 exercícios desse tipo, os novos e vencidos primeiro; é a única entrada para treinar um tipo de erro), onde sais da teoria (tu ou o adversário), treino × resultados e
  rating por ritmo. Cada métrica tem uma frase de leitura e, quando aponta um problema, um botão para treinar essa linha.
- **Sincronização automática:** com username do Chess.com ou do Lichess, ao abrir a app ou voltar a ela (no máximo de 2 em 2 min) importa as
  partidas novas em segundo plano e recalcula desvios/lacunas contra o repertório atual — não o remonta (isso é o botão Atualizar).
  Sem rede não tenta. Se falhar (nome de utilizador que não existe, site em baixo), aparece um aviso com o que fazer
  (tocar abre Partidas) e tenta na próxima vez; o mesmo aviso só aparece uma vez por sessão.
- **Primeira importação em duas fases:** com a base ainda sem partidas, a app descarrega e grava primeiro as 30 mais
  recentes de cada conta (o mês mais recente do Chess.com; `max=30` no Lichess, fora da cache) e a procura de erros começa
  logo nelas; o histórico continua em segundo plano (com o Lichess ligado, a montagem dos repertórios também vem depois) e,
  quando acaba, a análise continua nas partidas que chegaram. Medido num perfil novo em desktop: primeiro exercício de
  uma partida tua em ~3 s (Chess.com, 9 889 partidas) e ~9 s (Lichess, 1000 partidas), antes 70 s e 56 s.
- **Erros nas tuas partidas:** depois de cada sincronização (e em Perfil → Avançado → **Analisar partidas agora**), o Stockfish
  do dispositivo vê as 100 partidas mais recentes ainda por analisar. Passagem rápida (20 mil nós por posição); cada lance teu
  que perde ≥ 0,2 de probabilidade de ganhar (escala −1..1 do Lichess) é confirmado com 3 linhas a 200 mil nós. Não contam os
  8 primeiros meios-lances, posições já perdidas (< −0,8) nem lances que continuam a ganhar (> 0,6); lances a ≤ 0,1 do melhor
  também são certos. Tipo (a primeira regra que se aplica): **tempo** (< 30 s e < 10% do tempo inicial), **peça pendurada**
  (a resposta do adversário ganha ≥ 2 de material), **tática** (o melhor lance ganhava ≥ 2 ou dava mate), **abertura**
  (< 24 meios-lances), **final** (≤ 6 peças sem contar peões e reis), **meio-jogo**. **Difícil para o teu nível:** os lances certos
  têm < 10% das jogadas humanas — Explorer do Lichess até ao meio-lance 20 (com Lichess ligado), senão o livro de aberturas (meios-lances 0..9) e o Maia ao teu rating.
  Cada partida grava-se à parte (fechar a app a meio não perde nada). Medido: 100 partidas em ~4 min num portátil (~16 min estimados num telemóvel médio, CPU 4× mais lento), sem bloquear o ecrã.
- **Exercícios "encontra o lance":** cada erro vira um cartão FSRS. O exercício mostra a posição
  depois do lance do adversário (sem ajuda) e pede o melhor lance; contam os lances a ≤ 0,1 do melhor. Depois de responder, uma
  frase explica o que o teu lance da partida deixava (mate, material perdido ou hipóteses de ganhar) e o que o melhor lance fazia.
  Também entram no feed do **Hoje**.
  Errar → *Again* e o exercício volta no fim da sessão. Por dia: os vencidos + até 5 novos (os mais caros primeiro; Perfil →
  Avançado → **Exercícios novos por dia**), com os tipos de erro alternados. Não entram nas estatísticas das aberturas.
- **Jogar contra o Maia:** no fim de uma lição ("Jogar contra o Maia desta posição") ou depois de responderes a um exercício
  ("Continuar contra o Maia"), continuas a partida contra um humano do teu rating (o da partida mais recente;
  o rating do Lichess desce 250 para a escala do Chess.com):
  Explorer do Lichess até ao meio-lance 20 (sem ele, o livro de aberturas até ao meio-lance 9), depois o Maia, com o lance sorteado pela probabilidade. No fim (mate, afogamento ou
  "Acabar a partida"), a avaliação do Stockfish na posição final.
- **Erros habituais** (Chess.com e Lichess): na lição, seta vermelha no lance que costumas jogar; em Partidas, lista com **Treinar**.
- Lance do adversário anotado com `?`/`??`: "é um erro — pune-o!". Lances do adversário pesados pelas tuas partidas,
  senão Explorer, senão pesos do PGN (`{[%w 30]}`).

## Estado dos requisitos

| Req. | Estado |
|---|---|
| RF-01..05 | ✅ |
| RF-06 (C) | ✅ parcial: adicionar/remover lances e editar comentários no ecrã Construir |
| RF-10..17 | ✅ (RF-17: modo cego no Perfil) |
| RF-20..24 | ✅ (RF-24 usa o nome de abertura do Chess.com/Lichess; sem nome, o do catálogo que a partida segue) |
| RF-30, RF-31 | ✅ |
| RF-40..44, RF-46 | ✅ (avaliação de lances fora do multiPv via cloud eval da posição seguinte, até 6 por posição) |
| RF-45 (C) | ✅ Stockfish 19 lite WASM no dispositivo (`src/lib/engine.ts`) |
| RNF-01..05 | ✅ |
| RNF-06 | ✅ ~2000 posições: importar ≈ 170 ms (desktop) / ≈ 600 ms (CPU 4× mais lento, telemóvel médio); o ecrã de importação mostra o tempo medido |
| RNF-07 | ✅ toda a lógica em `src/lib` (sem Preact); ecrãs só apresentam. 209 testes |
| RNF-08 | ✅ Lichess: 1 pedido de cada vez, ≥250 ms entre pedidos, pausa de 60 s após 429; cache 30 dias. Chess.com: pedidos em série, todos os meses, passados em cache permanente, mês atual 10 min |

### Limitações conhecidas

- O Opening Explorer do Lichess exige autenticação: "Entrar com Lichess" (ou um token pessoal em Perfil → Avançado →
  Parâmetros). O token fica só no dispositivo e não vai para o backup.
- A cloud eval só cobre posições já analisadas no Lichess; sem ela, não há avaliação nem sugestão "prática".
- Frequências do Explorer offline só existem para posições já consultadas online (cache de 30 dias).
- O Maia-2 não foi treinado nos 10 primeiros meios-lances: aí, sem Explorer, vale o livro de aberturas; numa posição fora do livro os lances previstos são pouco fiáveis.

## Licença

Código proprietário, todos os direitos reservados ([LICENSE](LICENSE)). As versões já publicadas antes desta mudança
continuam AGPL-3.0.

Não usar bibliotecas, modelos nem imagens GPL/AGPL: o código passaria a ter de ser público. O Stockfish (GPL-3.0) é
a exceção porque corre como programa à parte, sem alterações, num Web Worker (`public/engine/`). `scripts/licenses.mjs`
(corre antes de `dev`/`build`) junta em `public/licenses.txt` os avisos de licença de tudo o que a app distribui,
incluindo a GPL e o link para o código do Stockfish; abre-se em Perfil → Avançado → **Licenças de terceiros**.

## Créditos de terceiros

- Peças do tabuleiro: conjunto "cburnett" de Colin M.L. Burnett ([Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Chess_klt45.svg)),
  usado sob a licença BSD 3-Clause (texto completo em [`src/assets/pieces/LICENSE`](src/assets/pieces/LICENSE)).
