# Némesis — primeira expedição

Uma campanha pessoal de segurança das peças, com oito encontros e três vidas por tentativa.
Os erros são explicados por variantes legais. A campanha não altera o rating nem recompensa rapidez.

## Design

O Devorador é uma boca de ferro com peças nos dentes. A identidade assenta no ataque ao tabuleiro,
com uma personagem SVG desenhada para este capítulo. Paleta: ardósia #24354b, gelo #e7eef5,
cobre #bd623f, marfim #fff6dc, aço #829cb4. A tipografia mantém o sistema da app para legibilidade;
o título usa Georgia para sugerir o nome de um capítulo. O tabuleiro ocupa a largura central;
a personagem e a frase ocupam uma faixa compacta acima. Não há relógio.

Sequência: tutorial com ajuda → revisão disponível ou diagnóstico → bifurcação (vigia/abrigo,
dois encontros distintos) → decisão tranquila sem combinação vencedora → preparação sem setas
automáticas → duelo de previsão e defesa → duelo de defesa com continuação → resultado.

Memória: só revisão FSRS elegível, uma graduação por encontro, transação com o estado da campanha.
Desempenho: encontros concluídos e erros da tentativa, sem modificar a ficha Elo dos problemas.
Domínio: ambas as fases finais inéditas, corretas à primeira, sem dicas nem repetição. A conquista
conserva-se após derrotas futuras. Esgotado o banco inédito, repete-se em prática, sem nova prova.

A recompensa é o Escudo da Vigilância: a técnica «ameaça, saldo material, defesa, verificar a resposta».
O próximo desafio disponível é o outro percurso ou uma nova prova da mesma competência.
Outros mundos são horizonte narrativo, não funcionalidades anunciadas como jogáveis.

## Conteúdo e critérios

`src/data/expedition.json` contém posições curadas da base Lichess (CC0), antes do erro registado,
e posições tranquilas explicitamente verificadas. `scripts/curate-expedition.mjs` reproduz a seleção:
Stockfish 19 lite, 200 000 nós por análise; posição equilibrada (até 220 centipeões), melhor linha
sem ganho/perda material superior a um peão em seis meios-lances, erro refutado com perda líquida
entre 2 e 9 peões e captura de uma peça. O saldo da previsão refere-se à variante mostrada de quatro
meios-lances, não a todas as respostas possíveis. A perda exata é calculada sobre o tabuleiro.
Os encontros de previsão usam apenas ameaças cuja primeira resposta captura imediatamente a peça
indicada. Assim, a casa pode ser escolhida no tabuleiro atual. A defesa aberta também usa ameaças
mais longas. O banco tem 55 posições da base e dois finais tranquilos.

A defesa aceita qualquer lance legal a até 80 centipeões do melhor lance, comparando as duas posições
filhas com o mesmo orçamento. Rejeita novo mate forçado e mais de um peão de perda adicional
face à melhor defesa após resposta e recaptura. Não exige ganhar uma posição defensiva.
É uma aproximação de motor com orçamento finito, não uma prova matemática de todas as variantes.

As posições conhecidas incluem raízes e continuações dos problemas registados, exercícios próprios,
cartões de aberturas e todas as posições reveladas na campanha. A seleção final exclui esses FENs
normalizados, os encontros preparatórios e as continuações principais. Dicas, erros e repetições
invalidam a prova. Continuar por uma alternativa que leva a uma posição conhecida também a invalida.

Estado em IndexedDB (`kv/nemesis`), incluído nos backups. Tentativas são locais ao aparelho;
a sincronização conserva a união das posições conhecidas e conquistas, e a tentativa local em curso.
O conteúdo é incluído no bundle/precache. O motor mantém a cache existente. Falta de motor não
consome vidas: mostra uma ação de recuperação. A expedição é offline depois de conteúdo e motor
carregados e guardados pelo service worker.

## Verificação desta entrega

Os dois percursos foram jogados no navegador. Uma vitória sem dicas nas duas provas conquistou
o Escudo; uma derrota posterior conservou-o. A pausa e recarga foram verificadas na bifurcação e
na continuação final. Uma defesa alternativa no final tranquilo foi aceite pelo Stockfish.

Em viewport 375 × 812, o tabuleiro mede 343 px e não há transbordamento horizontal. Movimento
reduzido desativa animações. Após a cache inicial, uma sessão foi recarregada sem rede e completou
os oito encontros do Abrigo com o Stockfish real; uma dica na continuação impediu a conquista.
Validação do conteúdo: 57 posições, zero falhas no script de motor. Os testes automatizados cobrem
vidas, novidade, persistência, backup, sincronização e graduação FSRS sem duplicação.
196 testes em 24 ficheiros e build passaram. A interface inglesa foi verificada com um erro de
partida em dados de teste: uma dica registou Again uma vez, conservou a data de outra revisão
futura e, com som desligado, não criou áudio nem vibração.
