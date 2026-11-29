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

To reset the database (wipe all data):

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
cd backend && npm test
cd frontend && npm test
```

## Project structure

```
backend/
  db/init.sql        Database schema (run automatically by Postgres on first start)
  src/app.ts         Express app (routes) — exported separately so tests can use it
  src/index.ts       Starts HTTP server + Socket.IO
  src/db.ts          Postgres connection pool
  src/socket.ts      Socket.IO setup
  test/              Backend tests (Vitest + supertest)
frontend/
  src/App.tsx        Root component
  src/api.ts         HTTP client helpers
  src/socket.ts      Socket.IO client
  nginx.conf         Serves the built app and proxies /api + /socket.io to the backend
docker-compose.yml
```

## Design decisions

_To be filled in: validation rules, pagination/search approach, conflict detection & resolution strategy._
