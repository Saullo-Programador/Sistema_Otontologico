import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createStore } from '../src/store.js';
import { createBackups } from '../src/backup.js';

function setup() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-backup-'));
  const store = createStore({ dataDir });
  const backups = createBackups({ store });
  return { store, backups, dataDir };
}

test('backup manual cria arquivo e registra metadados', async () => {
  const { store, backups } = setup();
  store.create('patients', { name: 'Joao', phone: '11955554444' });
  const result = await backups.run('manual');
  assert.match(result.file, /^db-\d{8}-\d{6}\.json$/);
  assert.ok(fs.existsSync(path.join(store.backupsDir, result.file)));
  const list = store.list('backups');
  assert.equal(list.length, 1);
  assert.equal(list[0].kind, 'manual');
  assert.ok(store.getSettings().lastBackupAt);
});

test('rotacao remove backups com mais de 7 dias', async () => {
  const { store, backups } = setup();
  const old = path.join(store.backupsDir, 'db-20200101-030000.json');
  const recent = path.join(store.backupsDir, 'db-29990101-030000.json');
  fs.writeFileSync(old, '{}');
  fs.writeFileSync(recent, '{}');
  const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
  fs.utimesSync(old, tenDaysAgo, tenDaysAgo);

  const removed = backups.prune();
  assert.equal(removed, 1);
  assert.equal(fs.existsSync(old), false);
  assert.equal(fs.existsSync(recent), true);
});

test('backup diario e devido quando nao ha backup anterior', () => {
  const { backups } = setup();
  assert.equal(backups.dueForDaily(), true);
});
