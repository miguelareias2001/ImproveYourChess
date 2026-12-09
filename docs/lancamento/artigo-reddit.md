# Artigo para o Reddit (r/chess e r/chessbeginners)

**Onde:** um post em cada subreddit, com uns dias de intervalo, nunca no mesmo dia (cross-posting idêntico parece spam). Para r/chessbeginners, usa a versão curta no fim deste ficheiro.

**Regras:** ambos os subreddits limitam a autopromoção. Lê as regras na barra lateral de cada um no dia em que publicares e envia antes a mensagem aos moderadores (modmail: botão "Message the mods" na página do subreddit). Se recusarem a ligação, publica sem o último parágrafo e não ponhas a ligação nos comentários. Usa a tua conta pessoal, com histórico; uma conta nova a publicar uma ligação é quase sempre removida.

**Antes de publicar:** os `[MEDIR: …]` precisam de números teus. O artigo assenta na tua experiência: sem os números, reescreve as frases sem eles em vez de inventar.

## Mensagem aos moderadores

```
Hi mods,

I'd like to post a write-up on a routine for drilling your own blunders with spaced repetition (free tools: Lichess analysis + Anki or a spreadsheet). It's meant to be useful on its own.

I'm a solo developer and I built an app that automates this. I'd like to mention it in one sentence at the end with a link. It can be used for free; a paid tier is planned. If that breaks the self-promotion rule, I'll post it without the mention, or not at all if you prefer.

Is that OK?

Thanks,
u/[o teu utilizador]
```

## Versão r/chess

**Título:** A free routine for drilling your own blunders with spaced repetition

(Só se já o tiveres feito e medido: "I drilled only my own blunders for [MEDIR: N] weeks. Here's the routine.")

```
[MEDIR: uma ou duas frases sobre a tua experiência com problemas e partidas, só se forem verdade. Se não tiveres, apaga este parágrafo.]

Puzzles train somebody else's mistakes. The idea here is different: take your own games, pull out only the moments where the game actually turned, and drill those positions with spaced repetition until you stop getting them wrong. This is the routine, with free tools.

**Step 1: find the moments that mattered**

Run the Lichess computer analysis on your games (you can import Chess.com games into Lichess with the PGN). Don't look at every red move. Keep only moves where:

- you weren't already lost,
- you weren't still clearly winning after it,
- it isn't the first few moves of the opening.

The trick is to judge by how much your winning chances dropped, not by centipawns. -3 to -6 doesn't matter much; +0.5 to -1.5 does.

[MEDIR: quantos momentos destes por partida encontraste em média, ou apaga.]

**Step 2: label each one**

Hanging piece, missed tactic, opening, endgame, time trouble, or "middlegame judgement". After a couple of dozen games you'll see your top category.

[MEDIR: a tua distribuição por tipo e qual te surpreendeu.]

**Step 3: make cards**

One card per position: the FEN (or a screenshot) on the front, the best move and one line of why on the back. Anki works; so does a spreadsheet with a "next review" date. Answer by setting up the position on a board, not by looking at the card and nodding.

**Step 4: review on a schedule**

1 day, 3 days, 1 week, 3 weeks. Miss it and the card starts again. [MEDIR: quantos minutos por dia te levou, ou apaga.]

**What I noticed** (apaga esta secção se não o fizeste tu)

[MEDIR: o que mudou de facto. Coisas observáveis, não rating: por exemplo, se o tipo de erro mais comum apareceu menos nas partidas seguintes, quantas cartas passaram a "sei de cor", quanto tempo por dia levou. Se o rating mudou, não o atribuas ao método: há demasiadas outras causas.]

What didn't work: [MEDIR: uma coisa honesta que não resultou, por exemplo cartas de abertura que eram de repertório e não erros.]

**Caveats**

- Engine analysis at the default depth flags a few moves that a deeper search forgives. If a card makes no sense to you after looking at it, delete it.
- This isn't a replacement for studying endgames or openings properly. It just makes sure you don't keep losing to the same thing.
- Your own mistakes are a small set. That's the point: the list gets shorter as you stop making them.

---

I built an app that does steps 1 to 3 on your own device for Chess.com and Lichess games: improveyourchess.pages.dev/en/ (no account needed; not affiliated with either site). Happy to answer questions about the routine either way.
```

## Versão r/chessbeginners (mais curta)

**Título:** A simple routine to stop making the same blunder twice

```
If you keep losing games the same way, try this for a few weeks:

1. After each game, open the computer analysis (Lichess analysis is free; Chess.com games can be imported there as PGN).
2. Find the one move where the game turned. Not every red move: the one where you went from fine to worse.
3. Save that position with the right move and one sentence on why your move was bad.
4. Try it again tomorrow, in 3 days, in a week. Set it up on a board and find the move without help. Miss it, start again.

That's it. You'll quickly see that most of your losses come from a few kinds of mistake (often pieces left undefended), and the positions you practise are exactly the ones you reach in your own games.

[MEDIR: uma frase tua sobre o que notaste ao fazê-lo, ou apaga.]

(I built a free app that does steps 1 to 3 automatically from your Chess.com or Lichess username, if you'd rather not do it by hand: improveyourchess.pages.dev/en/ — not affiliated with either site.)
```

Se o Pro já estiver ligado, troca "a free app" por "an app with a free tier" na versão curta.
