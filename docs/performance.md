# Desempenho — 7 de outubro de 2026

A aplicação faz menos trabalho ao abrir e ao mudar de ecrã. As alterações preservam o funcionamento local e offline.

## Resultados medidos

| Medida | Antes | Depois |
|---|---:|---:|
| JavaScript principal no build de produção | 430,64 KB | 258,93 KB |
| Mesmo ficheiro comprimido com gzip | 141,22 KB | 90,80 KB |
| Leitura dos 4 991 problemas incluídos na app | 4,65 ms | cerca de 2 ms |

O ficheiro principal ficou cerca de 40% menor (36% com gzip). Isto reduz o código que precisa de ser interpretado no arranque; não significa que toda a app ficou 40% mais rápida. A cache offline continua a descarregar os restantes ecrãs em segundo plano. O tamanho total do precache mantém-se próximo de 2,6 MB.

A medição dos problemas é a mediana de 25 leituras do mesmo `public/puzzles.txt`, com Vitest/Node neste computador e sem o build a correr ao mesmo tempo. Varia com o aparelho e a carga do processador; não mede a transferência pela rede.

## Alterações

1. **Carregar os ecrãs quando são abertos.** `src/app.tsx` usa `lazy` e `Suspense` do Preact. O início conserva o seu código imediato; os restantes ecrãs entram quando necessários. A barra de navegação continua disponível durante o carregamento. Os ficheiros separados continuam no precache do service worker. [API oficial do Preact](https://preactjs.com/guide/v10/api-reference/#suspense).
2. **Separar o progresso da campanha do conteúdo.** `src/lib/expeditionState.ts` permite ao início, à ficha e à sincronização lerem o progresso sem carregar as posições e os controlos da expedição.
3. **Calcular só as estatísticas necessárias no Perfil.** `src/lib/trainingOverview.ts` lê revisões e partidas para mostrar atividade, minutos e rating. Já não lê cartões, lances, repertórios e erros para calcular os outros separadores. O resultado fica em memória até os dados ou o dia mudarem. As estatísticas dos restantes separadores também deixam de calcular os cartões exclusivos do Perfil.
4. **Reduzir trabalho no início e em Partidas.** Sem Lichess ligado, o início lê apenas o histórico necessário para a sequência de dias, sem montar as lições de todas as aberturas. Partidas usa a contagem de registos para o texto de importação, em vez de ler e ordenar todas as partidas para obter esse número.
5. **Ler problemas sem copiar listas repetidamente.** `parsePack` acrescenta cada problema à sua lista. Antes, cada problema copiava todos os anteriores da mesma competência; o custo crescia com o quadrado do número de problemas.
6. **Reutilizar os cálculos da expedição.** As variantes, a notação e as peças disponíveis são calculadas quando o estado da campanha muda. Preencher uma resposta ou mudar a posição de inspeção reutiliza esse resultado.

## Verificação

- 199 testes automatizados em 25 ficheiros: lógica existente, campanha, backup, sincronização, ordem dos problemas e estatísticas do Perfil. O teste de acessos confirma que o novo carregador do Perfil só lê `reviews` e `games`.
- Build de produção e verificação TypeScript.
- Navegador: início da campanha, previsão correta, pausa, recarga, navegação e troca de português para inglês.
- Cache offline: depois da instalação do service worker, o servidor local foi desligado. A aplicação recarregou; Aberturas, Partidas, Ficha, PGN e treino abriram mesmo sem terem sido todos visitados antes. Foi importada uma linha de seis lances e iniciado o treino; `e2e4` foi aceite pelo tabuleiro.

## Limites

Não foi feita uma medição num telemóvel físico nem com o histórico real do utilizador. O teste com o servidor desligado verifica os recursos estáticos na cache; não simula todos os estados de rede de um telemóvel. O tempo de resposta dos motores e das APIs externas não foi reduzido. Os motores já corriam em workers e os seus ficheiros pesados já eram carregados apenas quando necessários.
