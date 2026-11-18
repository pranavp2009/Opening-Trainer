# Repertory: chess opening trainer

Import your opening repertoire as PGN, save it as a study, and drill it move by move until every line is automatic.

## Run it

Requires **Node.js 22.13+** (it uses Node's built-in SQLite). Developed on Node 24.

```bash
npm install
npm run dev        # API on :3001 + web app on http://localhost:5173
```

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

Back up your data by copying `data/opening-trainer.db`.

```bash
npm test           # PGN parser tests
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

## Structure

```
shared/pgn.ts        PGN tokenizer/parser → merged move tree → trainable lines (used by client and server)
server/index.ts      Express API: auth, studies, progress, sessions, stats (+ serves dist/ in production)
server/db.ts         SQLite schema
src/pages/           Landing, Auth, Dashboard, CreateStudy, EditStudy, Study, Train, Profile
src/components/      Board (react-chessboard wrapper), PGN importer/preview, UI kit
```

Stack: React 18 + TypeScript + Vite, Tailwind CSS, chess.js, react-chessboard, Express, SQLite (`node:sqlite`).
