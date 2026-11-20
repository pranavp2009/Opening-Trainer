# Repertory: chess opening trainer

Import your opening repertoire as PGN, save it as a study, and drill it move by move until every line is automatic.

## Run it

Requires **Node.js 22.13+** (it uses Node's built-in SQLite) and **Python 3.10+** for Study Insights. Developed on Node 24 and Python 3.12.

```bash
npm install
npm run setup:insights   # one time: creates .venv and installs FastAPI, httpx, python-chess
npm run dev              # API on :3001, web app on http://localhost:5173, insights service on 127.0.0.1:8001
```

After changing Python code under `insights/`, restart `npm run dev`.

Production (one server serves the site and the API):

```bash
npm run build
npm start          # http://localhost:3001
```

Environment variables (all optional):

| Variable        | Default        | Purpose                                                         |
| --------------- | -------------- | --------------------------------------------------------------- |
| `PORT`          | `3001`         | HTTP port                                                       |
| `DATA_DIR`      | `./data`       | Where the SQLite database `opening-trainer.db` is stored          |
| `COOKIE_SECURE` | on in prod     | Set to `false` if you serve production over plain HTTP (no TLS) |
| `LICHESS_TOKEN` | —              | Optional Lichess API token. Turns on statistics from Lichess online games, split by rating (that explorer requires authentication) |
| `STOCKFISH_PATH`| —              | Optional path to a local Stockfish binary. Without it, engine lines come from Lichess cloud evaluations |
| `INSIGHTS_PORT` | `8001`         | Port of the internal insights service (it listens on 127.0.0.1 only) |

Back up your data by copying `data/opening-trainer.db`.

```bash
npm test               # PGN parser tests
npm run test:insights  # Python insights tests (offline)
npm run typecheck
```

## Features

- **Accounts.** Sign up, log in and log out. Passwords are hashed with scrypt. Sessions use an HttpOnly cookie. Every study and every progress record is scoped to its owner, so other users can't read or change it.
- **PGN import.** Paste PGN text or upload `.pgn` files (drag and drop works, and several files are merged). You get a live preview of the games and lines and a board for the selected line. Errors are reported precisely, for example: *Game 3, line 41: illegal move "Bb6" for White on move 3 after 1.e4 e5 2.Nf3 Nc6*. The parser handles:
  - headers, move numbers, `{}`, `;` and `%` comments
  - NAGs and `!?`-style annotations, nested variations, `0-0` castling
  - custom `FEN` starts, and Lichess `[%cal]`/`[%csl]` arrows
  - Latin-1 encoded files

  A game that can't be parsed is never dropped silently. You either fix it or explicitly choose to import only the valid games.
- **Move tree.** All games are merged into one tree per starting position. Shared moves are stored once and lines branch where they really branch. Positions are indexed, so a transposition into another repertoire branch is recognised.
- **Studies.** You can create, rename, add notes, sort into folders, search, sort, duplicate, export as PGN, reset progress and delete. Editing the PGN shows what will change, and progress is kept for every line that stays the same.
- **Training.** The board is large and you can drag or click to move. The trainer plays the opponent's moves for you.
  - **Correct moves** get a green highlight and the line advances.
  - **Wrong moves** get a red flash and a shake, are counted as mistakes, and the line doesn't advance. After 3 misses the correct move is shown with an arrow.
  - **Another repertoire move** that belongs to a different line is pointed out without penalty.
  - The **Hint** button shows an arrow and counts as a mistake.
  - PGN comments and arrows are shown, and the move list hides moves you haven't played yet.
  - Keyboard shortcuts: **H** hint, **R** restart, **N** next line, **F** flip the board.
- **Training options.** You can play as White, Black or both sides. You can train all lines, only lines you haven't completed, only lines where you made mistakes, or a single line. Lines can be shuffled.
- **Progress.** Saved automatically after every line, and also when you skip a line or leave mid-line. It's tracked per line (attempts, completions, perfect runs, mistakes, moves) and per study (completion %, last session). The profile page has overall stats, accuracy, a 30-day activity chart and recent sessions.

## Study Insights

Every study has a **Study Insights** page that shows how real players handle its positions.

- **Search for games.** A search runs in the background and respects each site's rate limits. Sources:
  - **Lichess Masters**: over-the-board tournament games. Up to 150 top games are downloaded, spread across the study's positions.
  - **Lichess broadcasts**: recent and ongoing rounds of official tournaments, including FIDE events.
  - **Chess.com** and **Lichess**: the public games of players you name. Neither site offers search by position across its whole database.

  Only games that reach a study position at least 3 plies deep are kept. Games are matched by position (Zobrist hash), so transpositions count. The same game arriving from two sources is stored once.
- **Statistics** for any position you reach on the board. They're built only from completed games that actually reached that position; live games are shown separately.
  - Move frequencies, results and score, average Elo, and a rating-range breakdown.
  - Common move sequences, and where games leave your study.
  - Lichess Masters aggregate statistics for the whole database.
  - "Most played", "most successful" (at least 5 games per move) and "engine's choice" are always shown separately.
- **Plans** are derived from what players did in the next 12 moves: pawn breaks, piece placement, castling, pawn structures, outposts and tactical patterns. Each one gives the number of games it's based on. They need at least 8 games.
- **Engine** analysis comes from Lichess cloud evaluations, or local Stockfish if `STOCKFISH_PATH` is set.
- **Games** can be opened and replayed. Each game shows its source, status (live, completed or archived), players, ratings, event and date, and the move where it left your study.
- **Live** monitoring polls ongoing Lichess broadcasts every 60 seconds while the page is open, adds games that reach your study, and shows a last-updated time.

Limitations:
- No source is searched in full, and the page lists exactly what was searched.
- There's no public FIDE game database, so FIDE events are covered through Lichess broadcasts.
- Lichess's online-games explorer needs `LICHESS_TOKEN`.

The Python service (`insights/`) stores data in `data/insights.db`: games, a per-position index, user links and an HTTP cache. It only accepts requests from the Node server, which checks that the user owns the study and authenticates with a shared key in `data/insights.key`.

## Structure

```
shared/pgn.ts        PGN tokenizer/parser → merged move tree → trainable lines (used by client and server)
server/index.ts      Express API: auth, studies, progress, sessions, stats (+ serves dist/ in production)
server/db.ts         SQLite schema
src/pages/           Landing, Auth, Dashboard, CreateStudy, EditStudy, Study, Train, Profile
src/components/      Board (react-chessboard wrapper), PGN importer/preview, UI kit
src/pages/Insights.tsx + src/components/insights/   Study Insights UI
insights/            Python service: python-chess processing, source fetchers, indexer, analysis, live poller
scripts/insights.mjs Set up / run / test the Python service
```

Stack: React 18 + TypeScript + Vite, Tailwind CSS, chess.js, react-chessboard, Express, SQLite (`node:sqlite`); Python with FastAPI, httpx and python-chess for Study Insights.
