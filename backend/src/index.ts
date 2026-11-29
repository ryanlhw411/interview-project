import { createServer } from 'http';
import { createApp } from './app';
import { pool } from './db';
import { createSocketServer } from './socket';

const port = Number(process.env.PORT ?? 3000);

const app = createApp({ db: pool });
const httpServer = createServer(app);
createSocketServer(httpServer);

httpServer.listen(port, () => {
  console.log(`Backend listening on http://localhost:${port}`);
});

const shutdown = () => {
  httpServer.close(() => {
    pool.end().finally(() => process.exit(0));
  });
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
