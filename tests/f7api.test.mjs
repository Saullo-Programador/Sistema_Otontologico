import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

import { createBootstrap } from '../src/bootstrap.js';

test('API F7: restauracao de backup e cabecalhos de seguranca', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-f7-api-'));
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
    boot.followUp.stop();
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
    return { status: response.status, data, headers: response.headers };
  };

  /* --------------------------- cabecalhos ---------------------------- */

  const health = await fetch(base + '/api/health');
  assert.equal(health.status, 200);
  assert.match(health.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(health.headers.get('x-frame-options'), 'DENY');
  assert.equal(health.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(health.headers.get('cache-control'), 'no-store');
  assert.equal(health.headers.get('x-powered-by'), null);

  /* ----------------------------- sessao ------------------------------ */

  const blocked = await request(
    'POST',
    '/api/backup/restore',
    { file: 'db-20260101-000000.json' },
    false,
  );
  assert.equal(blocked.status, 401);

  assert.equal((await request('POST', '/api/session/setup', { pin: '1234' })).status, 201);

  const ana = await request('POST', '/api/patients', {
    name: 'Ana Antes do Backup',
    phone: '(11) 98888-1111',
  });
  assert.equal(ana.status, 201);

  const backup = await request('POST', '/api/backup');
  assert.equal(backup.status, 201);
  const backupFile = backup.data.backup.file;
  assert.match(backupFile, /^db-\d{8}-\d{6}\.json$/);

  const bruno = await request('POST', '/api/patients', {
    name: 'Bruno Depois do Backup',
    phone: '(11) 98888-2222',
  });
  assert.equal(bruno.status, 201);

  // O PIN atual nao pode ser trocado pelo conteudo do backup.
  assert.equal(
    (
      await request('POST', '/api/session/pin', {
        currentPin: '1234',
        newPin: '5678',
      })
    ).status,
    200,
  );

  /* ---------------------------- validacao ---------------------------- */

  const traversal = await request('POST', '/api/backup/restore', {
    file: '../db-20260101-000000.json',
  });
  assert.equal(traversal.status, 422);

  const missing = await request('POST', '/api/backup/restore', {
    file: 'db-20260101-000000.json',
  });
  assert.equal(missing.status, 404);

  const corrupted = path.join(boot.store.backupsDir, 'db-20260102-000000.json');
  fs.writeFileSync(corrupted, '{"version":1,"settings":{},"patients":"nao-e-lista"}');
  const invalid = await request('POST', '/api/backup/restore', {
    file: 'db-20260102-000000.json',
  });
  assert.equal(invalid.status, 422);

  /* ---------------------------- restauracao -------------------------- */

  const restored = await request('POST', '/api/backup/restore', { file: backupFile });
  assert.equal(restored.status, 200);
  assert.equal(restored.data.restored.file, backupFile);
  const safetyFile = restored.data.restored.safetyBackup;
  assert.match(safetyFile, /^db-\d{8}-\d{6}\.json$/);
  assert.notEqual(safetyFile, backupFile);
  assert.ok(fs.existsSync(path.join(boot.store.backupsDir, safetyFile)));
  assert.ok(fs.existsSync(path.join(boot.store.backupsDir, backupFile)));

  const patients = await request('GET', '/api/patients');
  assert.equal(patients.status, 200);
  const names = patients.data.patients.map((patient) => patient.name);
  assert.ok(names.includes('Ana Antes do Backup'));
  assert.ok(!names.includes('Bruno Depois do Backup'));

  const backups = await request('GET', '/api/backups');
  const safety = backups.data.backups.find((item) => item.file === safetyFile);
  assert.ok(safety);
  assert.equal(safety.kind, 'pre-restauracao');

  const audit = await request('GET', '/api/audit?limit=20');
  assert.ok(audit.data.entries.some((entry) => entry.action === 'restaurar_backup'));

  // A sessao e o PIN atuais continuam valendo depois da restauracao.
  await request('POST', '/api/session/logout');
  assert.equal((await request('GET', '/api/state')).status, 401);
  assert.equal((await request('POST', '/api/session/login', { pin: '1234' })).status, 401);
  assert.equal((await request('POST', '/api/session/login', { pin: '5678' })).status, 200);
  assert.equal((await request('GET', '/api/state')).status, 200);
});
