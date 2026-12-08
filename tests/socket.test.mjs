import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createStore } from '../src/store.js';
import { createAuth } from '../src/auth.js';
import { createSocketGuard } from '../src/bootstrap.js';

function setup() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-socket-'));
  const store = createStore({ dataDir });
  const auth = createAuth({ store });
  const allowedOrigins = ['http://127.0.0.1:3320', 'http://localhost:3320'];
  return { store, auth, guard: createSocketGuard({ auth, allowedOrigins }) };
}

function handshake({ cookie = '', origin = '' } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (origin) headers.origin = origin;
  return { handshake: { headers }, request: { headers } };
}

function run(guard, socket) {
  return new Promise((resolve) => {
    guard(socket, (error) => resolve(error || null));
  });
}

test('socket recusa conexao sem sessao de PIN', async () => {
  const { guard } = setup();
  const error = await run(guard, handshake({ origin: 'http://127.0.0.1:3320' }));
  assert.ok(error);
  assert.match(error.message, /sessao/i);
  assert.equal(error.data.code, 'unauthorized');
});

test('socket aceita sessao valida e origem do proprio painel', async () => {
  const { auth, guard } = setup();
  const { token } = auth.setup('1234');
  const error = await run(
    guard,
    handshake({ cookie: `so_session=${token}`, origin: 'http://127.0.0.1:3320' }),
  );
  assert.equal(error, null);
});

test('socket recusa origem de outra pagina mesmo com sessao valida', async () => {
  const { auth, guard } = setup();
  const { token } = auth.setup('1234');
  const error = await run(
    guard,
    handshake({ cookie: `so_session=${token}`, origin: 'http://evil.example' }),
  );
  assert.ok(error);
  assert.equal(error.data.code, 'origin');
});

test('socket recusa token de sessao invalido', async () => {
  const { guard } = setup();
  const error = await run(guard, handshake({ cookie: 'so_session=token-falso' }));
  assert.ok(error);
  assert.match(error.message, /sessao/i);
});
