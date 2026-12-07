import fs from 'node:fs';
import path from 'node:path';

import { createStore } from '../src/store.js';

/**
 * Migracao unica para o schema v1.
 * - Banco novo: cria data/db.json com o schema completo.
 * - Banco antigo (outro produto): guarda uma copia em data/db.legacy-<data>.json
 *   e cria um banco novo. Pedidos/catalogo do produto antigo nao sao copiados.
 * Rode com: npm run migrate
 */
const dataDir = path.resolve(import.meta.dirname, '..', 'data');
const dbFile = path.join(dataDir, 'db.json');

if (fs.existsSync(dbFile)) {
  let parsed = null;
  try {
    parsed = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
  } catch {
    parsed = null;
  }
  const isCurrent = parsed && Number(parsed.version) === 1 && Array.isArray(parsed.patients);
  if (isCurrent) {
    console.log('Banco ja esta no schema v1. Nada a migrar.');
    process.exit(0);
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const legacy = path.join(dataDir, `db.legacy-${stamp}.json`);
  fs.copyFileSync(dbFile, legacy);
  fs.unlinkSync(dbFile);
  console.log(`Banco anterior preservado em: ${legacy}`);
}

const store = createStore({ dataDir });
await store.flush();
console.log(`Banco novo criado em: ${store.dbFile}`);
