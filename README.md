# Repertory: chess opening trainer

Import your opening repertoire as PGN, save it as a study, and drill it move by move until every line is automatic. Study Insights then shows how real players handle the same positions.

## Run it

You need **Node.js 22.13 or newer**, because the app uses Node's built-in SQLite. Study Insights also needs **Python 3.10 or newer**. The app was developed on Node 24 and Python 3.12.

```bash
npm install
npm run setup:insights   # one time: creates .venv and installs the Python packages
npm run dev              # web app on http://localhost:5173 (API :3001, insights service 127.0.0.1:8001)
```

Study Insights is optional. If Python isn't set up, `npm run dev` prints a warning and runs everything else. The Study Insights page then explains how to enable it.

Press **Ctrl+C** to stop. After changing Python code under `insights/`, restart `npm run dev`.

### Settings

Copy `.env.example` to `.env` and fill in what you need. Real environment variables override the file, and `.env` is never committed. Restart the app after changing it.

| Setting          | Default    | Purpose |
| ---------------- | ---------- | ------- |
| `LICHESS_TOKEN`  | none       | Turns on Lichess online-games statistics, split by rating range. That Lichess explorer requires authentication. Create a token at lichess.org/account/oauth/token; it needs no permissions. |
| `STOCKFISH_PATH` | none       | Path to a local Stockfish binary. Without it, engine lines come from Lichess cloud evaluations. |
| `PORT`           | `3001`     | Web/API port. |
| `INSIGHTS_PORT`  | `8001`     | Port of the internal insights service. It listens on 127.0.0.1 only. |
| `DATA_DIR`       | `./data`   | Where the databases are stored. |
| `TRUST_PROXY`    | not set    | Set to `1` when the app runs behind a reverse proxy. Leave unset otherwise (see Deploying). |
| `COOKIE_SECURE`  | automatic  | Session cookies are marked Secure when the request came over HTTPS. Use `true` or `false` to force it. |

### Tests

```bash
npm test               # PGN parser, redirect safety and server API tests
npm run test:insights  # Python insights tests (offline, no network needed)
npm run typecheck
```

## Deploying (access from any device)

Out of the box the app runs on your own computer. To use it from your phone or another device, host it on a server or VPS that has Node and Python:

1. Copy the project to the server, then run `npm install`, `npm run setup:insights` and `npm run build`.
2. Create a `.env` file with `TRUST_PROXY=1` and any optional settings.
3. Run `npm start`. It serves the site and the API on `PORT` and starts the insights service automatically. Keep it running with a process manager such as systemd or pm2.
4. Put a reverse proxy (Caddy, nginx or similar) in front of it, with an HTTPS certificate. Session cookies then become Secure automatically.

Over plain HTTP, for example `npm start` on your own network, logging in works, but traffic isn't encrypted, so use HTTPS for anything public.

To back up, copy `data/opening-trainer.db` (accounts, studies, progress). `data/insights.db` only holds downloaded public games and caches, and can be rebuilt by searching again.

## Accounts and password recovery

- Passwords are hashed with scrypt. Sessions use an HttpOnly, SameSite cookie. Logins and password resets are rate-limited.
- Every study and progress record belongs to one account; other users can't read or change it.
- **Recovery code.** At signup you get a one-time recovery code, which is shown once. On the login page, **Forgot your password?** lets you set a new password with your email and that code. This signs out every device and gives you a new code. You can make a new code on the Profile page, which requires your password.
- **Lost both password and recovery code?** Whoever runs the server can reset it:
  ```bash
  npm run reset-password -- user@example.com            # prints a temporary password
  npm run reset-password -- user@example.com "new pass" # sets that password
  ```
- Deleting an account deletes its studies, progress, quiz results and Study Insights data. Deleting a study removes its Study Insights search and live-monitoring records. If the insights service is down at that moment, the clean-up is queued and retried automatically.

## Features

- **PGN import.** Paste PGN text or upload `.pgn` files. Drag and drop works, and several files are merged into one study. You get a live preview of the games and lines, with a board for the selected line. Errors are reported precisely, for example: *Game 3, line 41: illegal move "Bb6" for White on move 3 after 1.e4 e5 2.Nf3 Nc6*. The parser handles:
  - headers, move numbers, and `{}`, `;` and `%` comments
  - NAGs and `!?`-style annotations, nested variations, and `0-0` castling
  - custom `FEN` starts, and Lichess `[%cal]`/`[%csl]` arrows
  - files in older Latin-1 encoding

  A game that can't be parsed is never dropped silently. You either fix it or explicitly choose to import only the valid games.
- **Move tree.** All games are merged into one tree per starting position. Shared moves are stored once, and lines branch where they really branch. Transpositions into another repertoire branch are recognised.
- **Studies.** You can create, rename, add notes, sort into folders, search, sort, duplicate, export as PGN, reset progress and delete. When you edit the PGN, the app shows what will change, and progress is kept for every line that stays the same.
- **Training.** The board is large, and you can drag or click to move. The trainer plays the opponent's moves for you.
  - **Correct moves** get a green highlight and the line advances.
  - **Wrong moves** get a red flash and a shake, are counted as mistakes, and the line doesn't advance. After 3 misses, the correct move is shown with an arrow.
  - **Another repertoire move** that belongs to a different line is pointed out without penalty.
  - The **Hint** button shows an arrow and counts as a mistake.
  - **Promotions** let you choose the piece (queen, rook, bishop or knight), so underpromotions in your repertoire are tested properly.
  - PGN comments and arrows are shown, and the move list hides moves you haven't played yet.
  - Keyboard shortcuts: **H** hint, **R** restart, **N** next line, **F** flip the board.
- **Training options.** Play as White, Black or both sides. Train all lines, only lines you haven't completed, only lines where you made mistakes, or a single line. Lines can be shuffled.
- **Random Position Training.** Tests you on 10 random, distinct positions from a study, without showing the line that leads there; you just find your move.
  - A wrong answer shows the correct move, and you can try again or continue. Only your first try counts.
  - The results screen shows your score, accuracy and a review of every position.
  - Results are saved. The study page shows your last and best score, and the profile shows your overall accuracy.
- **Progress.** Saved automatically after every line, and also when you skip a line or leave mid-line. It's tracked per line (attempts, completions, perfect runs, mistakes, moves) and per study (completion %, last session). The profile page has overall stats, a 30-day activity chart in your local time, and recent sessions.

## Study Insights

Every study has a **Study Insights** page that shows how real players handle its positions.

- **Search for games.** A search runs in the background, respects each site's rate limits, and can be stopped at any time; games found so far are kept. Sources:
  - **Lichess Masters**: over-the-board tournament games. Up to 150 top games are downloaded, spread across the study's positions.
  - **Lichess broadcasts**: recent and ongoing rounds of official tournaments, including FIDE events.
  - **Chess.com** and **Lichess**: the public games of players you name. Neither site offers search by position across its whole database.

  A game is kept only if it reaches a study position at least 3 plies deep. Games are matched by position (Zobrist hash), so transpositions count. The same game arriving from two sources is stored once.
- **Statistics** for any position you reach on the board. They're built only from games that are relevant to this study and actually reached that position. Live games are shown separately. Unfinished games (no result recorded) count as having reached the position but aren't scored. The statistics include:
  - move frequencies, results and score, average Elo, and a rating-range breakdown
  - common move sequences, and where games leave your study
  - Lichess Masters statistics for the whole database, plus Lichess online games by rating if `LICHESS_TOKEN` is set
  - "most played", "most successful" (at least 5 games per move) and "engine's choice", always shown separately
- **Plans** are derived from what players did in the next 12 moves: pawn breaks, piece placement, castling, pawn structures, outposts and tactical patterns. Each one gives the number of games it's based on, and plans need at least 8 games.
- **Engine** analysis comes from Lichess cloud evaluations, or from local Stockfish if `STOCKFISH_PATH` is set.
- **Games** can be opened and replayed. Each game shows its source, status (live, completed, archived or unfinished), players, ratings, event and date, and the move where it left your study.
- **Live monitoring** polls ongoing Lichess broadcasts every 60 seconds while Study Insights is open, on any tab and for up to 15 minutes after you leave. It adds games that reach your study and shows a last-updated time.

Limitations:
- No source is searched in full, and the page lists exactly what was searched.
- There's no public FIDE game database, so FIDE events are covered through Lichess broadcasts.
- Lichess cloud evaluations only exist for commonly analysed positions.

How it's built: the Python service (`insights/`) stores games, a per-position index, user links and an HTTP cache in `data/insights.db`. Cached downloads older than 30 days and old search records are cleaned up automatically, and in-memory caches are size-limited. The service only accepts requests from the Node server, which checks that the user owns the study and authenticates with a shared key in `data/insights.key`.

## Structure

```
shared/pgn.ts         PGN tokenizer/parser → merged move tree → trainable lines (client and server)
server/app.ts         Express API: auth, recovery, studies, progress, quiz results, stats, insights proxy
server/index.ts       Entry point: loads .env, starts the server (and the insights service in production)
server/db.ts          SQLite schema and migrations
server/env.ts         .env loader
src/pages/            Landing, Auth (login, signup, forgot password), Dashboard, CreateStudy, EditStudy,
                      Study, Train, PositionTraining, Insights, Profile
src/components/       Board (with promotion picker), PGN importer/preview, recovery code dialog, UI kit
src/components/insights/  Study Insights panels, games list, replay viewer, search and live panels
insights/             Python service: python-chess processing, source fetchers, indexer, analysis, live poller
scripts/insights.mjs  Set up / run / test the Python service
scripts/reset-password.ts  Operator password reset
```

Stack: React 18, React Router 7, TypeScript and Vite; Tailwind CSS; chess.js and react-chessboard; Express with SQLite (`node:sqlite`). Study Insights uses Python with FastAPI, httpx and python-chess (versions pinned in `insights/requirements.txt`).
