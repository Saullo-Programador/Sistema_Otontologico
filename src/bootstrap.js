import http from 'node:http';
import { Server as SocketServer } from 'socket.io';

import { PUBLIC_DIR } from './paths.js';
import { createStore } from './store.js';
import { createAuth } from './auth.js';
import { createBackups } from './backup.js';
import { createApp } from './http/createApp.js';

const DEFAULT_PORT = 3320;

export function createBootstrap({ publicDir = PUBLIC_DIR, dataDir, port, host } = {}) {
  const PORT = port ?? (Number(process.env.PORT) || DEFAULT_PORT);
  const HOST = host || process.env.HOST || '127.0.0.1';

  const store = createStore(dataDir ? { dataDir } : {});
  const auth = createAuth({ store });
  const backups = createBackups({ store });

  const app = createApp({ publicDir, deps: { store, auth, backups } });
  const server = http.createServer(app);
  const io = new SocketServer(server, { serveClient: false });

  io.on('connection', (socket) => {
    socket.emit('stats', store.stats());
  });

  let shuttingDown = false;

  async function shutdown(signal = 'SIGTERM') {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[server] Encerrando (${signal})...`);
    backups.stop();
    await store.flush().catch(() => {});
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  }

  function start() {
    server.on('error', (error) => {
      if (error?.code === 'EADDRINUSE') {
        console.error(`\n  A porta ${PORT} ja esta em uso. Feche o outro programa e tente de novo.\n`);
      } else {
        console.error('[server] Erro no servidor:', error);
      }
      process.exit(1);
    });

    server.listen(PORT, HOST, () => {
      console.log('');
      console.log('  ==========================================');
      console.log('   SISTEMA ODONTOLOGICO');
      console.log('  ==========================================');
      console.log('');
      console.log(`  Painel: http://${HOST}:${PORT}`);
      console.log('  Pressione Ctrl+C para encerrar.');
      console.log('');
      backups.start();
    });

    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    return server;
  }

  return { start, shutdown, app, server, io, store, auth, backups, port: PORT, host: HOST };
}
