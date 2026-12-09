import http from 'node:http';
import path from 'node:path';
import { Server as SocketServer } from 'socket.io';

import { PUBLIC_DIR } from './paths.js';
import { createStore } from './store.js';
import { createAuth } from './auth.js';
import { createBackups } from './backup.js';
import { createApp } from './http/createApp.js';
import { readCookie } from './http/middleware/session.js';
import { createScheduling } from './services/scheduling.js';
import { createConversations } from './services/conversations.js';
import { createAiRecovery } from './services/aiRecovery.js';
import { createAttendance } from './services/attendance.js';
import { createFollowUp } from './services/followUp.js';
import { createReports } from './services/reports.js';
import { createAiAgent } from './ai/agent.js';
import { WhatsAppService } from './whatsapp.js';

const DEFAULT_PORT = 3320;

/**
 * Handshake do Socket.IO:
 * - recusa origem de outra pagina (so o proprio painel local pode abrir o socket);
 * - exige cookie de sessao valido (PIN), igual as rotas /api.
 * Clientes sem cabecalho Origin (testes, ferramentas locais) seguem para a
 * checagem da sessao.
 */
export function createSocketGuard({ auth, allowedOrigins = [] } = {}) {
  return (socket, next) => {
    const origin = socket?.handshake?.headers?.origin;
    if (origin && !allowedOrigins.includes(origin)) {
      return next(Object.assign(new Error('Origem nao permitida.'), { data: { code: 'origin' } }));
    }
    const request = socket?.request || socket?.handshake;
    if (!auth.check(readCookie(request))) {
      return next(Object.assign(new Error('Sessao necessaria. Informe o PIN.'), { data: { code: 'unauthorized' } }));
    }
    next();
  };
}

export function createBootstrap({
  publicDir = PUBLIC_DIR,
  dataDir,
  port,
  host,
  whatsapp: whatsappEnabled = true,
  autoConnect = true,
  recoveryIntervalMs = 60 * 1000,
  autoBackup = true,
  followUpIntervalMs = 5 * 60 * 1000,
} = {}) {
  const PORT = port ?? (Number(process.env.PORT) || DEFAULT_PORT);
  const HOST = host || process.env.HOST || '127.0.0.1';

  const store = createStore(dataDir ? { dataDir } : {});
  const auth = createAuth({ store });
  const backups = createBackups({ store });
  const scheduling = createScheduling({ store });
  const reports = createReports({ store });

  let broadcast = () => {};

  const conversations = createConversations({
    store,
    onChange: (event) => {
      broadcast('conversations:changed', event);
      broadcast('conversations:stats', conversations.stats());
    },
  });

  const aiAgent = createAiAgent({
    store,
    scheduling,
    onNotice: (notice) => broadcast('ai:notice', notice),
  });

  let attendance = null;
  const aiRecovery = createAiRecovery({
    store,
    handler: (item) => attendance.recover(item),
    onExhausted: (item, error) => attendance.onProviderExhausted(item, error),
    intervalMs: recoveryIntervalMs,
  });

  attendance = createAttendance({
    store,
    scheduling,
    conversations,
    aiAgent,
    aiRecovery,
    whatsapp: () => whatsapp,
    broadcast: (event, payload) => broadcast(event, payload),
    onNotice: (notice) => broadcast('ai:notice', notice),
  });

  let whatsapp = null;
  if (whatsappEnabled) {
    whatsapp = new WhatsAppService({
      authDir: path.join(store.dataDir, 'whatsapp-auth'),
      mediaDir: store.mediaDir,
      getSettings: () => store.getSettings(),
    });

    whatsapp.on('status', (status) => broadcast('whatsapp:status', status));
    whatsapp.on('qr', (qr) => broadcast('whatsapp:qr', { qr }));
    whatsapp.on('message', (payload) => {
      attendance.handleIncoming(payload).catch((error) => {
        console.error('[atendimento] Falha ao responder mensagem:', error.message);
      });
    });
    whatsapp.on('backlog', (payload) => {
      attendance.handleIncoming(payload, { backlog: true }).catch((error) => {
        console.error('[atendimento] Falha ao arquivar mensagem antiga:', error.message);
      });
    });
    whatsapp.on('own-message', (payload) => {
      attendance.handleOwnMessage(payload).catch((error) => {
        console.error('[atendimento] Falha ao registrar mensagem manual:', error.message);
      });
    });
  }

  const followUp = createFollowUp({
    store,
    conversations,
    whatsapp: () => whatsapp,
    onNotice: (notice) => broadcast('followup:notice', notice),
  });

  const app = createApp({
    publicDir,
    deps: { store, auth, backups, scheduling, conversations, whatsapp, aiAgent, aiRecovery, attendance, followUp, reports },
  });
  const server = http.createServer(app);
  const io = new SocketServer(server, { serveClient: true });
  broadcast = (event, payload) => {
    io.emit(event, payload);
  };

  io.use(
    createSocketGuard({
      auth,
      allowedOrigins: [`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`],
    }),
  );

  io.on('connection', (socket) => {
    socket.emit('stats', store.stats());
    socket.emit('whatsapp:status', whatsapp ? whatsapp.getStatus() : { status: 'disabled', qr: null, me: null, error: null });
    socket.emit('attendance:status', attendance.status());
  });

  let shuttingDown = false;

  async function shutdown(signal = 'SIGTERM') {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[server] Encerrando (${signal})...`);
    backups.stop();
    aiRecovery.stop();
    followUp.stop();
    if (whatsapp) {
      try {
        await whatsapp.disconnect();
      } catch {
        /* encerramento best-effort */
      }
    }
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
      if (autoBackup) backups.start();
      aiRecovery.start();
      followUp.start(followUpIntervalMs);
      if (whatsapp && autoConnect) {
        whatsapp.connect().catch((error) => {
          console.error('[WhatsApp] Falha ao iniciar a conexao:', error.message);
        });
      }
    });

    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    return server;
  }

  return {
    start,
    shutdown,
    app,
    server,
    io,
    store,
    auth,
    backups,
    scheduling,
    conversations,
    whatsapp,
    aiAgent,
    aiRecovery,
    attendance,
    followUp,
    reports,
    port: PORT,
    host: HOST,
  };
}
