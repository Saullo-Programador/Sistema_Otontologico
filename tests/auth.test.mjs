import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createStore } from '../src/store.js';
import { createAuth, hashPin, verifyPin } from '../src/auth.js';

function setup(now = () => Date.now()) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-auth-'));
  const store = createStore({ dataDir });
  return { store, auth: createAuth({ store, now }) };
}

test('hash do PIN valida a senha correta e rejeita a errada', () => {
  const stored = hashPin('1234');
  assert.equal(verifyPin('1234', stored), true);
  assert.equal(verifyPin('4321', stored), false);
  assert.notEqual(stored.hash, '1234');
});

test('primeiro acesso cria o PIN e abre sessao', () => {
  const { auth } = setup();
  assert.equal(auth.isConfigured(), false);
  assert.throws(() => auth.setup('12'), /4 a 6 digitos/);
  const session = auth.setup('4321');
  assert.ok(session.token);
  assert.equal(auth.isConfigured(), true);
  assert.equal(auth.check(session.token), true);
});

test('login recusa PIN errado e trava apos 5 tentativas', () => {
  const { auth } = setup();
  auth.setup('1234');
  const attempts = ['0000', '1111', '2222', '3333', '9999'];
  for (const pin of attempts) {
    assert.throws(() => auth.login(pin), /incorreto|Muitas tentativas/);
  }
  assert.throws(() => auth.login('1234'), /Muitas tentativas/);
});

test('sessao expira por inatividade configurada', () => {
  let clock = 1_000_000;
  const { store, auth } = setup(() => clock);
  const { token } = auth.setup('1234');
  store.updateSettings({ sessionIdleMinutes: 30 });

  clock += 29 * 60 * 1000;
  assert.equal(auth.check(token), true);

  clock += 31 * 60 * 1000;
  assert.equal(auth.check(token), false);
});

test('troca de PIN exige o atual e invalida sessoes antigas', () => {
  const { auth } = setup();
  const { token } = auth.setup('1234');
  assert.throws(() => auth.changePin('0000', '5678'), /atual incorreto/);
  const newSession = auth.changePin('1234', '5678');
  assert.equal(auth.check(token), false);
  assert.equal(auth.check(newSession.token), true);
  assert.throws(() => auth.login('1234'), /incorreto/);
});
