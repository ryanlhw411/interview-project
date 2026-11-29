import { createPool } from './db';
import { createAppServer } from './server';

const port = Number(process.env.PORT ?? 3000);
const pool = createPool();
const { httpServer, io } = createAppServer(pool);

httpServer.listen(port, () => {
  console.log(`Backend listening on http://localhost:${port}`);
});

const shutdown = () => {
  io.close();
  httpServer.close(() => {
    pool.end().finally(() => process.exit(0));
  });
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
