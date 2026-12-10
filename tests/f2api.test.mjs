import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

import { createBootstrap } from '../src/bootstrap.js';

test('API F2: status, conversas, pausa por conversa e chaves mascaradas', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-f2-api-'));
  const boot = createBootstrap({ dataDir, port: 0, whatsapp: false, autoBackup: false });
  const originalLog = console.log;
  console.log = () => {};
  boot.start();
  await once(boot.server, 'listening');
  const base = `http://127.0.0.1:${boot.server.address().port}`;
  let cookie = '';

  t.after(async () => {
    console.log = originalLog;
    await boot.store.flush().catch(() => {});
    boot.aiRecovery.stop();
    boot.server.closeAllConnections?.();
    await new Promise((resolve) => boot.server.close(resolve));
  });

  const request = async (method, route, body) => {
    const options = { method, headers: {} };
    if (body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    if (cookie) options.headers.Cookie = cookie;
    const response = await fetch(base + route, options);
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const data = await response.json().catch(() => ({}));
    return { status: response.status, data };
  };

  const blocked = await request('GET', '/api/conversations');
  assert.equal(blocked.status, 401);

  await request('POST', '/api/session/setup', { pin: '1234' });

  const status = await request('GET', '/api/attendance/status');
  assert.equal(status.status, 200);
  assert.equal(status.data.whatsapp.status, 'disabled');
  assert.equal(status.data.ai.configured, false);

  const incoming = boot.conversations.recordIncoming({
    phone: '5531999990000',
    name: 'Ana Souza',
    text: 'Queria marcar uma limpeza',
  });
  await boot.store.flush();

  const list = await request('GET', '/api/conversations?q=ana');
  assert.equal(list.status, 200);
  assert.equal(list.data.conversations.length, 1);
  assert.equal(list.data.conversations[0].patientName, 'Ana Souza');

  const messages = await request('GET', `/api/conversations/${incoming.conversation.id}/messages`);
  assert.equal(messages.status, 200);
  assert.equal(messages.data.messages.length, 1);
  assert.equal(messages.data.conversation.unread, 0, 'abrir a conversa marca como lida');

  const send = await request('POST', `/api/conversations/${incoming.conversation.id}/messages`, { text: 'Oi' });
  assert.equal(send.status, 409, 'sem WhatsApp conectado o envio falha com aviso claro');

  const paused = await request('POST', `/api/conversations/${incoming.conversation.id}/pause`, { reason: 'Paciente pediu' });
  assert.equal(paused.status, 200);
  assert.equal(paused.data.conversation.aiPaused, true);
  assert.equal(paused.data.conversation.pauseReason, 'Paciente pediu');

  const resumed = await request('POST', `/api/conversations/${incoming.conversation.id}/resume`);
  assert.equal(resumed.status, 200);
  assert.equal(resumed.data.conversation.aiPaused, false);

  const settings = await request('PUT', '/api/settings', {
    groqApiKey: 'gsk_test_123456',
    geminiApiKey: 'AIza_test_123456',
    attendantName: 'Ana',
    aiPersona: 'ignorado',
    clinicInfo: 'ignorado',
    aiProvider: 'gemini',
  });
  assert.equal(settings.status, 200);
  assert.equal(settings.data.settings.attendantName, 'Ana');
  assert.equal(settings.data.settings.groqApiKeySet, true);
  assert.equal(settings.data.settings.geminiApiKeySet, true);
  assert.notEqual(settings.data.settings.groqApiKey, 'gsk_test_123456');
  assert.equal(boot.store.getSettings().groqApiKey, 'gsk_test_123456');
  assert.equal(boot.store.getSettings().attendantName, 'Ana');
  assert.equal('aiPersona' in settings.data.settings, false, 'persona foi removida do sistema');
  assert.equal('clinicInfo' in settings.data.settings, false, 'informacoes da clinica foram removidas');
  assert.equal('aiProvider' in settings.data.settings, false, 'provedor fixo: Groq primeiro');

  const keep = await request('PUT', '/api/settings', { clinicName: 'Clinica F2' });
  assert.equal(keep.status, 200);
  assert.equal(boot.store.getSettings().groqApiKey, 'gsk_test_123456', 'salvar outros campos mantem a chave');

  const clear = await request('PUT', '/api/settings', { geminiApiKey: '__clear__' });
  assert.equal(clear.status, 200);
  assert.equal(boot.store.getSettings().geminiApiKey, '');
  assert.equal(clear.data.settings.geminiApiKeySet, false);

  const recovery = await request('POST', '/api/ai/recovery/process');
  assert.equal(recovery.status, 200);
  assert.deepEqual(recovery.data, { ok: true, processed: 0, failed: 0 });

  const unknown = await request('GET', '/api/conversations/nao-existe/messages');
  assert.equal(unknown.status, 404);
});
