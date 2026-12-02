# CSV Collab

Upload CSV data, browse and search it, and resolve conflicting uploads in real time across browser sessions.

- **Frontend:** React + Vite + TypeScript (served by nginx in Docker)
- **Backend:** Node.js + Express + TypeScript, Socket.IO for real-time updates
- **Database:** PostgreSQL 16

## Run with Docker (for the demo)

Requires Docker Desktop.

```bash
docker compose up --build
```

- App: http://localhost:8080
- API health check: http://localhost:3000/api/health

Sample data to upload: [`sample/data.csv`](sample/data.csv) (the assessment's file: 500 rows, ids 1–500).

To reset the database (wipe all data). Also needed after `backend/db/init.sql` changes,
because Postgres only runs that file when the database is first created:

```bash
docker compose down -v
```

## Local development

Requires Node.js 20+.

```bash
# 1. Start only the database
docker compose up db

# 2. Backend (http://localhost:3000)
cd backend
npm install
npm run dev

# 3. Frontend (http://localhost:5173, proxies /api and /socket.io to the backend)
cd frontend
npm install
npm run dev
```

## Tests

```bash
# Backend unit + API tests (no database needed)
cd backend && npm test

# Backend database tests: needs Postgres running (docker compose up -d db).
# Uses a separate "app_test" database, so your app data is never touched.
cd backend && npm run test:integration

# Frontend tests
cd frontend && npm test
```

## API

| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | `200` if the backend and database are up, `503` if the database is down |
| POST | `/api/uploads` | Multipart form with the CSV in field `file`. `202` + upload status when accepted; `400` unusable file (empty, bad header, not CSV), `413` too large (>10 MB), `415` not `.csv` |
| GET | `/api/uploads/:id` | Current status and counts of an upload |
| GET | `/api/records?page=1&pageSize=20&q=` | One page of records in id order. `pageSize` 1–100 (default 20). `q` searches name, email and body (case-insensitive, partial match), and id/postId when it's a number. Returns `items`, `page`, `pageSize`, `total`, `totalPages`. `400` for invalid parameters. |

Socket.IO events (server → all browsers): `upload:progress`, `upload:finished`, `records:changed`, `conflicts:changed`, `clients:count`.

## Project structure

```
backend/
  db/init.sql              Database schema (run automatically by Postgres on first start)
  src/index.ts             Entry point: starts the server
  src/server.ts            Wires Express + Socket.IO + upload service onto one HTTP server
  src/app.ts               Express routes (dependencies injected so tests can use fakes)
  src/csv/parse.ts         CSV parsing + header checks (file-level errors)
  src/csv/validate.ts      Per-row validation (row-level errors)
  src/uploads/service.ts   Saves rows in batches; detects unchanged rows and conflicts
  src/records/types.ts     Record type + field comparison
  src/records/listQuery.ts Validates ?page=&pageSize=&q=
  src/records/list.ts      Paged + searched records query
  src/events.ts            Socket.IO event types
  test/                    Unit + API tests;  test/integration/  real-Postgres tests
frontend/
  src/App.tsx              Root component
  src/upload/              Upload panel (progress, summary, error table) + client-side checks
  src/records/             Records table (search, paging, live refresh, highlighting)
  src/api.ts               HTTP helpers (XHR for upload progress)
  src/socket.ts            Socket.IO client
  nginx.conf               Serves the built app and proxies /api + /socket.io to the backend
sample/data.csv            Sample data provided with the assessment
docker-compose.yml
```

## Design decisions

### CSV upload

**Two kinds of errors.**
- *File-level* problems (empty file, binary file, header missing/extra/repeated columns, unclosed quotes) reject the whole upload with `400` and nothing is saved: if the structure is wrong, no row can be trusted.
- *Row-level* problems (bad id, invalid email, empty field, wrong number of columns) skip only that row. The rest of the file is saved, and the user gets a table of every skipped row with its line number and reason. One typo shouldn't block hundreds of good rows.

**Validation rules.** `id` and `postId` must be whole numbers from 1 to 2,147,483,647 (the Postgres `INTEGER` limit). `name`, `email` and `body` are required; `email` must be a valid address; length limits stop oversized values. Header names are matched case-insensitively and in any order. A UTF-8 byte-order mark (added by Excel) is ignored, and blank lines are skipped. The literal `\n` sequences in the sample data are stored as-is (data is never silently changed).

**Duplicate ids inside one file.** The first row with an id is used and later ones are reported as invalid, since the file itself is ambiguous about which is correct.

**Checks run twice.** The browser checks extension, emptiness and size instantly for fast feedback; the server repeats every check because a client can't be trusted.

**Progress in two phases.** (1) *Uploading*: the browser reports bytes sent (via `XMLHttpRequest`, since `fetch` has no upload progress). (2) *Saving*: the server validates the whole file, replies `202 Accepted` straight away, then saves rows in batches of 100 in the background and pushes `upload:progress` events over Socket.IO after each batch. The UI also fetches the upload status once after the `202`, in case a small file finished before the response arrived.

**Whole file in memory, 10 MB limit.** Holding the file lets it be fully validated before anything is written, and gives an exact row total for the progress bar. The size limit keeps memory use safe. (For much larger files, streaming would be the next step.)

**What happens to each valid row** (each batch is one transaction):
- New `id` → inserted.
- Existing `id`, identical data → counted as *unchanged*, nothing written.
- Existing `id`, different data → a *pending conflict* is saved with both versions; the stored record is **not** overwritten until a user chooses which version to keep. Uploading the same change again doesn't create a duplicate conflict.

**Two uploads at the same time.** Rows are processed in `id` order and new rows are inserted with `INSERT … ON CONFLICT DO NOTHING`. If both uploads add the same new id, Postgres makes the second wait for the first, then the second sees the row exists and records a conflict instead of failing or overwriting. Existing rows are locked (`SELECT … FOR UPDATE`) while being compared. Processing in the same order in both uploads avoids deadlocks; if Postgres still reports one, the batch is retried. The integration tests run two overlapping uploads at once and check that every id is stored exactly once and every overlap becomes exactly one conflict.

### Listing and searching

**Paging on the server.** The browser asks for one page at a time (`LIMIT`/`OFFSET`, ordered by id), so the page stays fast however many records exist. The response includes the total and page count for the pagination controls. Jumping to any page is simple with offsets; for millions of rows, keyset paging (`WHERE id > last id seen`) would scale better.

**Search.** One box searches name, email and body (case-insensitive, partial words), and a whole number also matches `id` or `postId` exactly, so typing `42` finds record 42. Trigram indexes (`pg_trgm`) keep "contains" searches fast. `%` and `_` typed by the user are escaped so they're matched literally rather than as wildcards, and all values are sent as query parameters (never pasted into SQL), so search text can't change the query.

**Staying responsive while typing.**
- *Debounce:* the search runs 300 ms after typing stops, so typing a word sends one request, not one per letter.
- *Cancel stale requests:* each new request aborts the previous one, so a slow old response can never overwrite newer results.
- *No flashing:* the previous results stay visible (dimmed) while the next page loads.
- *Small screens:* below 700 px wide, each row becomes a card instead of a wide table.

**Live updates.** When any tab's upload adds records or creates conflicts, every open tab reloads the page it's viewing (keeping its page and search). Records with pending conflicts get a badge. If the current page no longer exists, the table moves to the last page.

**Line breaks in the sample data.** Bodies contain the two characters `\n`. They're stored exactly as uploaded and only shown as line breaks in the table.

### Robustness

**If saving fails partway,** batches already committed stay saved (each is consistent on its own), the upload is marked `failed`, and the UI says how many rows were processed. Re-uploading is safe: rows already saved come back as *unchanged*.
