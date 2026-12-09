# Show HN

**Quando:** dia útil, de manhã na costa leste dos EUA (13h–15h em Lisboa). Publica o título com o URL da apresentação em inglês e, logo a seguir, o primeiro comentário. Fica umas horas disponível para responder: no HN, as respostas do autor contam tanto como o post.

**URL:** `https://improveyourchess.pages.dev/en/` (ou o domínio definitivo, se já existir).

**Regras do Show HN a respeitar:** tem de dar para experimentar sem registo (dá); não peças votos a ninguém; não uses contas extra.

## Título (≤ 80 caracteres)

```
Show HN: Turn your own chess blunders into spaced-repetition drills, in-browser
```

Alternativa mais curta:

```
Show HN: A chess trainer that drills the mistakes from your own games
```

## Primeiro comentário

```
Hi HN, I'm a solo developer in Portugal. I built this because most chess training (puzzles, courses) is generic, while the mistakes that lose a player games tend to be a small set they keep repeating. [MEDIR: se quiseres uma frase pessoal sobre os teus erros, só com o que mediste nas tuas partidas.]

What it does: you type your Chess.com and/or Lichess username (public APIs, no login). It downloads your games, finds the moves that cost you the most and turns each one into a "find the move" exercise scheduled with FSRS spaced repetition. A daily round of 10 positions mixes those with lines from your openings and puzzles for your weakest areas.

Some technical details that might be interesting here:

- Everything runs on your device. It's a PWA (Preact + IndexedDB); there is no user database. The only server code is an optional sync endpoint (Cloudflare Pages Function + KV).
- Analysis: Stockfish 19 "lite" compiled to WASM, single-threaded, in a Web Worker. A quick pass at 20k nodes per position, then every candidate mistake is confirmed with 3 lines at 200k nodes. A mistake is a drop of >= 0.2 in win probability (Lichess's -1..1 scale); positions that were already lost or still clearly winning don't count. On a laptop, 100 games took about 4 minutes in my measurements, in the background.
- Human-like opponent: Maia-2 (rapid), which predicts the move a human of a given rating would play. I exported it to ONNX with int8 weights (24 MB) and run it with onnxruntime-web in a worker. After an exercise you can keep playing the position against "a human of your rating" instead of an engine that never blunders. Maia also feeds a "hard for your level" flag: if humans at your rating rarely find the right move, the exercise says so.
- Maia-2 wasn't trained on the first 10 plies, so for openings there's an offline book built from the Lichess open database (CC0): positions with >= 150 games per rating band from 4M rated blitz/rapid games, about 9,700 positions.
- Sync without accounts: a random 26-character code is the only secret. The server key is SHA-256 of the code with one prefix, the AES-GCM key is SHA-256 of the code with another, so the server stores an id and an encrypted blob it can't read. Devices merge record by record (latest review wins, review history is a union, deletions are tombstoned).
- Engines and the model (~40 MB) only download on the first analysis and are cached by the service worker; after that everything works offline except importing new games.

Limitations, honestly:

- On a phone the first full analysis is slow. I've only measured on desktop; with a 4x CPU throttle it extrapolates to ~16 minutes for 100 games. The first exercise shows up within seconds, the rest arrive in the background.
- The opening repertoire features need a (free) Lichess login, because the Lichess Opening Explorer now requires authentication. Mistake drills and puzzles don't.
- Engine evaluations at these node counts are not "truth"; a few borderline moves get flagged that a deeper search would forgive.
- Maia's predictions outside the opening book in the first 10 plies are unreliable, and Maia-2 models rapid, not bullet.
- No accounts means if you clear site data without a backup or sync, your progress is gone.
- On iPhone, the installed PWA doesn't share storage with Safari, so scanning the sync QR opens Safari instead; you type the code in the app.
- The code is proprietary. Stockfish (GPL-3.0) runs unmodified as a separate program; the licence notices and source link are in the app.

[SE AINDA NÃO] Pricing: everything is free right now. I plan a Pro tier at €12/year (ongoing analysis of new games, all your mistake drills, mistakes by type, playing Maia, sync); the core (openings, puzzles, daily round, a one-time review of your 20 latest games) stays free.
[SE O PRO JÁ ESTIVER LIGADO] Pricing: the core is free (openings, puzzles, the daily round, a one-time review of your 20 latest games). Pro is €12/year with a 14-day trial, no card needed, for ongoing analysis of new games, all your mistake drills, mistakes by type, playing Maia and sync. Payments go through Polar as merchant of record.

It isn't affiliated with Chess.com or Lichess. I'd love feedback on the mistake detection thresholds and on how it feels on your phone.
```

## Respostas preparadas (para não improvisar)

- **"Porque não é open source?"** — Escolha de negócio: sou um programador individual e quero cobrar um preço baixo pela app, o que é difícil com o código aberto. O Stockfish e o Maia são os componentes abertos e estão creditados com as respetivas licenças (Perfil → Avançado → Licenças de terceiros).
- **"Isto não é o que o Lichess já faz em Learn from your mistakes?"** — O Lichess mostra os erros de uma partida de cada vez, na análise. Aqui juntam-se os erros de todas as partidas, voltam com repetição espaçada até deixares de os falhar, e há um adversário ao teu nível para continuares a posição.
- **"Que dados recolhes?"** — Nenhuns no servidor sem sincronização ligada; sem estatísticas de uso. Liga para a política de privacidade.
- **"Funciona com contas grandes?"** — Sim; a importação traz primeiro as 30 partidas mais recentes e a análise começa logo nelas, o resto chega em segundo plano.
