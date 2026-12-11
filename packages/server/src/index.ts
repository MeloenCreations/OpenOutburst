import { createServerApp } from './app.js';

const rawPort = Number(process.env.PORT ?? 3000);
const PORT = Number.isFinite(rawPort) && rawPort > 0 ? Math.trunc(rawPort) : 3000;
const DB_PATH = process.env.DB_PATH ?? './data/openoutburst.db';

const { server, wss, db } = createServerApp({ dbPath: DB_PATH });

server.listen(PORT, () => {
  const mode = process.env.NODE_ENV ?? 'development';
  console.log('==================================================');
  console.log(' OpenOutburst Server');
  console.log(`  Mode:      ${mode}`);
  console.log(`  HTTP:      http://localhost:${PORT}`);
  console.log(`  WebSocket: ws://localhost:${PORT}/ws`);
  console.log(`  DB Path:   ${DB_PATH}`);
  console.log('==================================================');
});

let shuttingDown = false;

function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  console.log(`\n[server] Received ${signal}, shutting down gracefully...`);

  for (const client of wss.clients) {
    client.terminate();
  }

  wss.close(() => {
    server.close((err) => {
      db.close();
      if (err) {
        console.error('[server] Error closing HTTP server:', err);
        process.exit(1);
      }
      console.log('[server] Shutdown complete.');
      process.exit(0);
    });
  });

  const forceExitTimer = setTimeout(() => {
    console.warn('[server] Forced exit after shutdown timeout.');
    process.exit(1);
  }, 5000);
  forceExitTimer.unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
