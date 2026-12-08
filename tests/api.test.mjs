import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

import { createBootstrap } from '../src/bootstrap.js';

test('API: health, PIN, sessao, configuracoes e backup', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-api-'));
  const boot = createBootstrap({ dataDir, port: 0, whatsapp: false, autoBackup: false });
  boot.server.on('error', () => {});
  const originalLog = console.log;
  console.log = () => {};
  boot.start();
  await once(boot.server, 'listening');
  const base = `http://127.0.0.1:${boot.server.address().port}`;
  let cookie = '';

  t.after(async () => {
    console.log = originalLog;
    await boot.store.flush().catch(() => {});
    boot.backups.stop();
    boot.aiRecovery.stop();
    boot.server.closeAllConnections?.();
    await new Promise((resolve) => boot.server.close(resolve));
  });

  const request = async (method, route, body, useCookie = true) => {
    const options = { method, headers: {} };
    if (body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    if (useCookie && cookie) options.headers.Cookie = cookie;
    const response = await fetch(base + route, options);
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const data = await response.json().catch(() => ({}));
    return { status: response.status, data };
  };

  const health = await request('GET', '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.ok, true);

  const blocked = await request('GET', '/api/state');
  assert.equal(blocked.status, 401);

  const session = await request('GET', '/api/session');
  assert.equal(session.data.configured, false);

  const setup = await request('POST', '/api/session/setup', { pin: '1234' });
  assert.equal(setup.status, 201);
  assert.ok(cookie);

  const state = await request('GET', '/api/state');
  assert.equal(state.status, 200);
  assert.equal(state.data.settings.pinSet, true);
  assert.equal(state.data.settings.pin, undefined);

  const settings = await request('PUT', '/api/settings', { clinicName: 'Clinica Teste', sessionIdleMinutes: 15 });
  assert.equal(settings.status, 200);
  assert.equal(settings.data.settings.clinicName, 'Clinica Teste');
  assert.equal(settings.data.settings.sessionIdleMinutes, 15);

  const backup = await request('POST', '/api/backup');
  assert.equal(backup.status, 201);
  assert.ok(fs.existsSync(path.join(boot.store.backupsDir, backup.data.backup.file)));

  await request('POST', '/api/session/logout');
  const afterLogout = await request('GET', '/api/state');
  assert.equal(afterLogout.status, 401);

  const wrong = await request('POST', '/api/session/login', { pin: '0000' });
  assert.equal(wrong.status, 401);

  const login = await request('POST', '/api/session/login', { pin: '1234' });
  assert.equal(login.status, 200);
});
