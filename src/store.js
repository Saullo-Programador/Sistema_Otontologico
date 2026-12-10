import fs from 'node:fs';
import path from 'node:path';

import {
  COLLECTIONS,
  DEFAULT_SETTINGS,
  ValidationError,
  defaultDb,
  newId,
  validateRecord,
} from './schema.js';

export const DEFAULT_DATA_DIR = path.resolve(import.meta.dirname, '..', 'data');

/** Marcador devolvido ao painel no lugar das chaves de IA. */
export const MASKED_SECRET = '••••••';

function clone(value) {
  return structuredClone(value);
}

function deepMerge(base, patch) {
  if (Array.isArray(base) || Array.isArray(patch)) return patch ?? base;
  if (typeof base !== 'object' || base === null) return patch ?? base;
  if (typeof patch !== 'object' || patch === null) return base;
  const out = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    out[key] = key in base ? deepMerge(base[key], value) : value;
  }
  return out;
}

function nowIso() {
  return new Date().toISOString();
}

/** Data local (AAAA-MM-DD) — nunca usar toISOString, que converte para UTC. */
export function localDateKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Store JSON local com:
 * - escrita atomica (arquivo temporario + fsync + rename);
 * - fila unica de escrita (as gravacoes nunca se atropelam);
 * - gravacao com debounce curto e flush() para encerrar/backup;
 * - validacao de schema antes de aceitar qualquer registro.
 */
export function createStore({ dataDir = DEFAULT_DATA_DIR } = {}) {
  const dbFile = path.join(dataDir, 'db.json');
  const mediaDir = path.join(dataDir, 'media');
  const backupsDir = path.join(dataDir, 'backups');
  let db = load();
  let timer = null;
  let chain = Promise.resolve();

  function ensureDirs() {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(mediaDir, { recursive: true });
    fs.mkdirSync(backupsDir, { recursive: true });
  }

  function writeAtomic(snapshot) {
    ensureDirs();
    const tmp = `${dbFile}.tmp`;
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeFileSync(fd, snapshot, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, dbFile);
  }

  function load() {
    ensureDirs();
    if (!fs.existsSync(dbFile)) {
      const initial = defaultDb();
      writeAtomic(JSON.stringify(initial, null, 2));
      return initial;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
      return hydrate(parsed);
    } catch (error) {
      console.error('[store] db.json ilegivel, guardando copia e recriando:', error.message);
      try {
        fs.copyFileSync(dbFile, `${dbFile}.broken-${Date.now()}`);
      } catch {
        /* segue */
      }
      const initial = defaultDb();
      writeAtomic(JSON.stringify(initial, null, 2));
      return initial;
    }
  }

  /** Completa colecoes/campos que faltam sem apagar o que ja existe. */
  function hydrate(parsed) {
    const base = defaultDb();
    const out = { ...base, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
    out.settings = deepMerge(clone(DEFAULT_SETTINGS), parsed?.settings || {});
    for (const collection of COLLECTIONS) {
      if (!Array.isArray(out[collection])) out[collection] = [];
    }
    if (!out.odontogram || typeof out.odontogram !== 'object' || Array.isArray(out.odontogram)) {
      out.odontogram = {};
    }
    out.version = base.version;
    return out;
  }

  function snapshot() {
    return JSON.stringify(db, null, 2);
  }

  function flush() {
    clearTimeout(timer);
    timer = null;
    const data = snapshot();
    chain = chain.then(() => writeAtomic(data)).catch((error) => {
      console.error('[store] Falha ao gravar db.json:', error.message);
      throw error;
    });
    return chain;
  }

  function scheduleSave() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      flush().catch(() => {});
    }, 50);
    if (typeof timer.unref === 'function') timer.unref();
  }

  function whenIdle() {
    return chain;
  }

  /* ------------------------------ leitura ------------------------------ */

  function list(collection) {
    assertCollection(collection);
    return clone(db[collection]);
  }

  function getById(collection, id) {
    assertCollection(collection);
    const found = db[collection].find((item) => item.id === id);
    return found ? clone(found) : null;
  }

  function findOne(collection, predicate) {
    assertCollection(collection);
    const found = db[collection].find(predicate);
    return found ? clone(found) : null;
  }

  function getSettings() {
    return clone(db.settings);
  }

  /** Configuracoes seguras para o painel (nunca devolve o hash do PIN nem as chaves de IA). */
  function publicSettings() {
    const { pin, ...rest } = clone(db.settings);
    return {
      ...rest,
      groqApiKey: rest.groqApiKey ? MASKED_SECRET : '',
      geminiApiKey: rest.geminiApiKey ? MASKED_SECRET : '',
      groqApiKeySet: Boolean(rest.groqApiKey),
      geminiApiKeySet: Boolean(rest.geminiApiKey),
      pinSet: Boolean(pin?.hash),
    };
  }

  /* ----------------------------- escrita ------------------------------ */

  function create(collection, input, { actor = 'painel' } = {}) {
    assertCollection(collection);
    const data = validateRecord(collection, input);
    if (collection === 'patients') assertUniquePhone(data.phone);
    const timestamp = nowIso();
    const record = { id: newId(), ...data, createdAt: timestamp, updatedAt: timestamp };
    db[collection].push(record);
    if (collection === 'patients') ensureOdontogram(record.id);
    audit(collection === 'auditLog' ? 'registro' : `criar_${singular(collection)}`, {
      entity: collection,
      entityId: record.id,
      actor,
    });
    scheduleSave();
    return clone(record);
  }

  /** Atualiza um registro. Prontuario e log de auditoria sao append-only. */
  function update(collection, id, patch, { actor = 'painel' } = {}) {
    assertCollection(collection);
    if (collection === 'records' || collection === 'auditLog') {
      throw new ValidationError('Este registro e append-only e nao pode ser alterado.');
    }
    const index = db[collection].findIndex((item) => item.id === id);
    if (index === -1) return null;
    const merged = { ...db[collection][index], ...(patch || {}) };
    const data = validateRecord(collection, merged);
    if (collection === 'patients') assertUniquePhone(data.phone, id);
    const record = { ...db[collection][index], ...data, updatedAt: nowIso() };
    db[collection][index] = record;
    audit(`editar_${singular(collection)}`, { entity: collection, entityId: id, actor });
    scheduleSave();
    return clone(record);
  }

  function remove(collection, id, { actor = 'painel' } = {}) {
    assertCollection(collection);
    if (collection === 'records' || collection === 'auditLog') {
      throw new ValidationError('Este registro e append-only e nao pode ser apagado.');
    }
    const index = db[collection].findIndex((item) => item.id === id);
    if (index === -1) return false;
    db[collection].splice(index, 1);
    audit(`remover_${singular(collection)}`, { entity: collection, entityId: id, actor });
    scheduleSave();
    return true;
  }

  function updateSettings(patch) {
    const clean = { ...(patch || {}) };
    delete clean.pin;
    delete clean.pinSet;
    db.settings = deepMerge(db.settings, clean);
    audit('editar_configuracoes', { entity: 'settings', actor: 'painel' });
    scheduleSave();
    return publicSettings();
  }

  /** Grava o hash do PIN (a autenticacao fica em src/auth.js). */
  function setPin(pin) {
    db.settings.pin = pin;
    audit('alterar_pin', { entity: 'settings', actor: 'painel' });
    scheduleSave();
  }

  function getPin() {
    return db.settings.pin ? clone(db.settings.pin) : null;
  }

  function audit(action, { entity = '', entityId = '', actor = 'painel', details = '' } = {}) {
    const entry = {
      id: newId(),
      action,
      entity,
      entityId,
      actor,
      details: String(details || '').slice(0, 500),
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    db.auditLog.push(entry);
    if (db.auditLog.length > 5000) db.auditLog.splice(0, db.auditLog.length - 5000);
    scheduleSave();
    return entry;
  }

  function listAudit(limit = 200) {
    return clone(db.auditLog.slice(-Math.max(1, limit)).reverse());
  }

  /* --------------------------- odontograma ---------------------------- */

  function ensureOdontogram(patientId) {
    if (!db.odontogram[patientId]) db.odontogram[patientId] = {};
    return db.odontogram[patientId];
  }

  function getOdontogram(patientId) {
    return clone(ensureOdontogram(patientId));
  }

  function setToothState(patientId, tooth, state, { actor = 'painel' } = {}) {
    const map = ensureOdontogram(patientId);
    map[String(tooth)] = { ...clone(map[String(tooth)] || {}), ...(state || {}), updatedAt: nowIso() };
    audit('atualizar_dente', { entity: 'odontogram', entityId: patientId, actor, details: `dente ${tooth}` });
    scheduleSave();
    return clone(map[String(tooth)]);
  }

  /* ---------------------------- auxiliares ---------------------------- */

  /**
   * Substitui o banco inteiro por um backup restaurado.
   * O PIN atual e preservado para nao trocar a credencial do painel junto com
   * os dados. A operacao fica registrada na auditoria do banco restaurado.
   */
  function replaceDatabase(parsed, { actor = 'painel', details = '' } = {}) {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new ValidationError('Backup invalido: conteudo nao reconhecido.', 'backup');
    }
    const next = hydrate(parsed);
    if (db.settings?.pin) next.settings.pin = clone(db.settings.pin);
    db = next;
    audit('restaurar_backup', { entity: 'settings', actor, details });
    scheduleSave();
    const counts = {};
    for (const collection of COLLECTIONS) counts[collection] = db[collection].length;
    counts.odontogram = Object.keys(db.odontogram).length;
    return { version: db.version, counts };
  }

  function assertCollection(collection) {
    if (!COLLECTIONS.includes(collection) && collection !== 'odontogram') {
      throw new ValidationError(`Colecao desconhecida: ${collection}`);
    }
  }

  function assertUniquePhone(phone, ignoreId = null) {
    const exists = db.patients.some((patient) => patient.phone === phone && patient.id !== ignoreId);
    if (exists) throw new ValidationError('Ja existe um paciente com este telefone.', 'phone');
  }

  function stats() {
    return {
      patients: db.patients.length,
      appointmentsToday: db.appointments.filter(
        (item) => localDateKey(item.start) === localDateKey(new Date()),
      ).length,
      waitlist: db.waitlist.filter((item) => item.status === 'aguardando').length,
      recalls: db.recalls.filter((item) => item.status === 'pendente').length,
    };
  }

  return {
    dataDir,
    mediaDir,
    backupsDir,
    dbFile,
    list,
    getById,
    findOne,
    getSettings,
    publicSettings,
    updateSettings,
    setPin,
    getPin,
    create,
    update,
    remove,
    audit,
    listAudit,
    getOdontogram,
    setToothState,
    replaceDatabase,
    stats,
    flush,
    whenIdle,
    snapshot: () => clone(db),
  };
}

function singular(collection) {
  const map = {
    patients: 'paciente',
    appointments: 'agendamento',
    procedures: 'procedimento',
    conversations: 'conversa',
    messages: 'mensagem',
    anamneses: 'anamnese',
    waitlist: 'espera',
    recalls: 'recall',
    backups: 'backup',
  };
  return map[collection] || 'registro';
}

/** Instancia usada pelo servidor. Criada sob demanda para os testes poderem usar outra pasta. */
let singleton = null;
export function getStore() {
  if (!singleton) singleton = createStore();
  return singleton;
}
