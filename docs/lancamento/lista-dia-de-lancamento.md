# Lista de verificação do lançamento

Por ordem. Não saltes para o passo seguinte com o anterior por fazer. Detalhe técnico do paywall: secção "Plano Pro" do [`README.md`](../../README.md).

## 1. Duas semanas antes: o que tem de estar resolvido

- [ ] Preencher os `TODO-FOUNDER` das páginas legais (`grep -rn TODO-FOUNDER public/`): email de contacto, nome legal, NIF e morada, idade mínima, entidade RAL e Livro de Reclamações Eletrónico.
- [ ] Revisão jurídica da privacidade e dos termos (foram escritos a partir do código, não por um advogado).
- [ ] Cloudflare: confirmar que o Web Analytics está desligado no projeto (a política de privacidade diz que não há estatísticas).
- [ ] Domínio definitivo, se houver: trocar `improveyourchess.pages.dev` nos URLs absolutos (canonical, hreflang, `og:*`, `sitemap.xml`, `robots.txt`) e nos textos deste kit.

## 2. Polar (uma semana antes)

- [ ] Criar a conta e a organização na Polar e completar a verificação de vendedor.
- [ ] Criar o produto **Pro**: assinatura anual, 12 €, **com IVA incluído no preço** (é o que as páginas e os termos dizem). Sem período de experiência na Polar: a experiência de 14 dias é feita na app.
- [ ] Juntar ao produto o benefício **License Keys** (a app valida a chave na Polar).
- [ ] Criar o **Checkout Link** do produto e anotar o URL do **portal de cliente** (`https://polar.sh/<a-tua-org>/portal`).
- [ ] Testar o ciclo inteiro na sandbox: `POLAR_API_URL=https://sandbox-api.polar.sh` e os dados da sandbox. Comprar, colar a chave na app, ver o Pro, cancelar no portal, pedir reembolso.
- [ ] Para os clubes (ver `comunidade-pt.md`): código de desconto de 100% na primeira fatura, com limite de usos e data de fim. Testar se pede cartão.

## 3. Véspera: ligar o paywall

Ordem do `README.md`. Tudo em Cloudflare Pages → o projeto → Settings → Variables and Secrets, ambiente **Production**.

- [ ] `POLAR_ORG_ID` = id da organização na Polar (runtime das Functions).
- [ ] `VITE_CHECKOUT_URL` = Checkout Link do produto Pro (tipo texto). É esta que liga o paywall.
- [ ] `VITE_PORTAL_URL` = portal de cliente da Polar.
- [ ] **Não** ligar ainda `SYNC_REQUIRES_PRO`: as apps já instaladas não enviam a chave e levariam 402.
- [ ] Trocar as frases marcadas com `PAYWALL` nas páginas (`grep -rn "PAYWALL" public/`):
  - `public/pt/index.html` e `public/en/index.html`: o parágrafo "Por agora a app está toda aberta…" / "For now the whole app is open…" pelo texto que está no comentário logo acima.
  - `public/pt/termos/index.html` e `public/en/terms/index.html`: apagar o ponto "Por agora o Pro ainda não está à venda…" / "For now Pro is not on sale yet…".
  - Atualizar a data "Última atualização" / "Last updated" dos termos.
- [ ] Apagar o comentário `TODO-FOUNDER` do IVA nos termos, depois de confirmares o produto na Polar.
- [ ] Commit, push para `main` e esperar pelo deploy (as variáveis `VITE_*` só entram num build novo).
- [ ] Em produção, num perfil novo do navegador: analisar partidas → o Perfil mostra a experiência de 14 dias; Perfil → Plano → "Assinar o Pro" abre o checkout certo.
- [ ] Uma compra real com o teu cartão, colar a chave, confirmar o Pro, e pedir o reembolso na Polar. Confirma que o reembolso chega.

## 4. Dia de lançamento

- [ ] De manhã: abrir `/pt/` e `/en/` em telemóvel e desktop; correr a configuração inicial com uma conta tua; ver o primeiro exercício a aparecer.
- [ ] Escolher a versão `[SE O PRO JÁ ESTIVER LIGADO]` em todos os textos do kit e apagar a outra; confirmar que não sobra nenhum `[MEDIR` (`grep -rn "MEDIR" docs/lancamento/` só deve mostrar estas instruções).
- [ ] 13h–15h (Lisboa): publicar o Show HN (`show-hn.md`) e o primeiro comentário. Ficar disponível para responder durante a tarde.
- [ ] Email aos primeiros clubes e treinadores (`comunidade-pt.md`), poucos por dia, cada um personalizado.
- [ ] Publicar o vídeo em português.
- [ ] Ao fim do dia: ver os logs das Functions no Cloudflare (`api/licence` e `api/sync`) à procura de erros 5xx.

## 5. Dias seguintes

- [ ] Reddit e blogue do Lichess **só depois** da resposta dos moderadores (as mensagens estão nos ficheiros dos artigos). r/chess e r/chessbeginners em dias diferentes.
- [ ] Uns dias depois de publicar o build com `VITE_CHECKOUT_URL` (as apps instaladas atualizam-se ao abrir): `SYNC_REQUIRES_PRO=1` em Production. A partir daí só quem tem Pro envia dados para a sincronização; ler continua livre.
- [ ] Responder a todos os emails e comentários. Anotar os erros que as pessoas encontram antes de corrigir.
