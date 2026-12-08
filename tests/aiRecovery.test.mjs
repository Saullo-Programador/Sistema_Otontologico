import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createStore } from '../src/store.js';
import { createAiRecovery } from '../src/services/aiRecovery.js';

function setup(handler) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-recovery-'));
  const store = createStore({ dataDir });
  const recovery = createAiRecovery({ store, handler, maxAttempts: 3 });
  return { store, recovery };
}

test('fila persiste no banco e nao duplica a mesma mensagem pendente', () => {
  const { store, recovery } = setup(async () => {});
  recovery.enqueue({ conversationId: 'c1', phone: '5531999990000', text: 'Oi' });
  recovery.enqueue({ conversationId: 'c1', phone: '5531999990000', text: 'Oi' });
  assert.equal(store.list('aiRecovery').length, 1);
  assert.equal(recovery.pending().length, 1);
  assert.equal(store.list('aiRecovery')[0].status, 'pendente');
});

test('processa a fila, marca resolvido e incrementa falhas', async () => {
  let fail = true;
  const { store, recovery } = setup(async () => {
    if (fail) throw new Error('sem chave');
  });
  recovery.enqueue({ conversationId: 'c1', phone: '5531999990000', text: 'Oi' });

  const first = await recovery.processOnce();
  assert.deepEqual(first, { processed: 0, failed: 1 });
  assert.equal(store.list('aiRecovery')[0].attempts, 1);
  assert.equal(store.list('aiRecovery')[0].status, 'pendente');
  assert.match(store.list('aiRecovery')[0].lastError, /sem chave/);

  fail = false;
  const second = await recovery.processOnce();
  assert.deepEqual(second, { processed: 1, failed: 0 });
  assert.equal(store.list('aiRecovery')[0].status, 'resolvido');
  assert.equal(recovery.pending().length, 0);
});

test('ao esgotar tentativas chama onExhausted uma vez', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-recovery-'));
  const store = createStore({ dataDir });
  const exhausted = [];
  const recovery = createAiRecovery({
    store,
    handler: async () => {
      throw new Error('fora do ar');
    },
    onExhausted: (item, error) => exhausted.push([item.attempts, error.message]),
    maxAttempts: 2,
  });
  recovery.enqueue({ conversationId: 'c1', phone: '5531999990000', text: 'Oi' });

  await recovery.processOnce();
  assert.equal(exhausted.length, 0);
  await recovery.processOnce();
  assert.deepEqual(exhausted, [[2, 'fora do ar']]);
  assert.equal(store.list('aiRecovery')[0].status, 'falhou');
});
