# Artigo para o blogue do Lichess

**Onde:** blogue da tua conta no Lichess (`lichess.org/@/<tu>/blog`). O Lichess é uma organização sem fins lucrativos e a comunidade reage mal a publicidade: o artigo tem de valer por si e a app só aparece numa frase no fim. **Antes de publicar**, lê as regras dos blogues do Lichess e envia a mensagem abaixo. Se disserem que a ligação não é aceite, publica o artigo sem o último parágrafo.

**Antes de publicar:** substitui todos os `[MEDIR: …]` por números teus ou apaga a frase. Os exemplos de posições têm de vir das tuas partidas (com a ligação para a partida no Lichess).

## Mensagem aos moderadores

Envia por mensagem privada a um moderador ou pelo contacto indicado em `lichess.org/contact` (escolhe a opção sobre conteúdo ou blogues).

```
Hello,

I'd like to publish a community blog post on how to tell a real mistake from engine noise in your own games, using the winning-chances idea from Lichess's accuracy page and the analysis board. It's an educational post that stands on its own.

At the very end I'd like to add one sentence saying I built a small app that automates this for Chess.com and Lichess games, with a link. The app is free to use; there is a paid tier planned. It is not affiliated with Lichess.

Is that one closing sentence with a link acceptable under the blog rules? If not, I'll publish the post without it. I'd rather ask first.

Thank you,
[o teu nome / utilizador]
```

## Artigo

**Título:** Winning chances, not centipawns: finding the mistakes that actually cost you games

```
When you open the computer analysis of one of your games, the numbers can be misleading. A move that drops the evaluation from +8 to +5 looks like a 300-centipawn disaster. A move that drops it from +0.5 to -1.5 looks smaller, only 200. In practice the first one costs you about 9 points of winning chances and you are still winning easily. The second one costs about 18 points and turns a level game into a clearly worse one.

This post is about a simple way of reading your own games that fixes that, and about what to do with the mistakes once you find them.

## 1. Think in winning chances

Lichess explains on its accuracy page (lichess.org/page/accuracy) how it converts an engine evaluation into winning chances. The formula is:

    Win% = 50 + 50 * (2 / (1 + exp(-0.00368208 * centipawns)) - 1)

You don't need to compute it by hand. The useful part is its shape:

- Around equality, every pawn matters a lot. Going from 0 to -2 costs you about 18 percentage points.
- When the game is already decided, the curve flattens. Going from +8 to +6, the same two pawns, costs you about 5.

So the question to ask about each of your moves is not "how many centipawns did I lose?" but "how much did my chances of winning drop?". Lichess's analysis board already labels inaccuracies, mistakes and blunders by that drop, which is why a big centipawn swing in a won position often gets no label at all.

## 2. Ignore the noise

Even with winning chances, not every flagged move is worth your time. Three filters remove most of the noise:

1. Skip the first few moves. Opening choices that the engine dislikes by a tenth of a pawn are a repertoire question, not a mistake to drill.
2. Skip positions that were already lost. If you were at -5, finding the best defence is nice, but it isn't what decided the game.
3. Skip moves that still leave you clearly winning. Converting more cleanly is a skill, but it's a different one.

What's left is usually a short list per game: the one or two moments where the game actually turned.

[MEDIR: nas tuas últimas 50 partidas, quantos lances sobram por partida depois destes filtros. Ex.: "In my last 50 rapid games that left me with X moments per game, out of Y the analysis board flagged."]

## 3. Name the mistake

For each of those moments, write down what kind of mistake it was. A small fixed list is enough:

- Hanging piece: your opponent's reply simply won material.
- Missed tactic: the best move won material or mated, and you didn't see it.
- Opening: it happened in the first dozen moves.
- Endgame: few pieces left on the board.
- Time: you had almost no time on the clock.
- Everything else: middlegame judgement.

After 20 or 30 games a pattern usually appears. Most players are surprised by which category is on top.

[MEDIR: a tua distribuição por tipo nas mesmas 50 partidas, com uma frase honesta sobre o que te surpreendeu. Se não te surpreendeu nada, diz isso.]

## 4. Train those positions, not random ones

Puzzles are great, but a random puzzle is someone else's mistake. Your own mistakes come with something puzzles don't have: the exact kind of position you reach and misjudge.

A simple routine that works with free tools:

1. For each mistake on your list, copy the FEN of the position before your move (on the analysis board, the FEN is under the board).
2. Save it with the best move and one sentence on why your move was wrong.
3. Come back to it after 1 day, 3 days, a week and a month. Set up the position on the analysis board and try to find the move without the engine. If you miss it, start the intervals again.

That last step is spaced repetition, the same method language learners use for vocabulary. It feels slow at first, but the list stays short because you only keep the positions you still get wrong.

## 5. Keep the human context

One last trick: after you find the right move, play the position out against someone of your level rather than against the engine. The engine will punish you perfectly; a human opponent will show you whether you can actually handle the position. The Lichess analysis board lets you "Continue from here" against the computer or against a friend.

---

I'm [o teu utilizador], a developer from Portugal. I got tired of doing the steps above by hand, so I built a small app that does them for your Chess.com and Lichess games on your own device: improveyourchess.pages.dev/en/ (not affiliated with Lichess).
```
