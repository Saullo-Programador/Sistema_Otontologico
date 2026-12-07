import crypto from 'node:crypto';

const PIN_RE = /^\d{4,6}$/;
const MAX_ATTEMPTS = 5;
const LOCK_MS = 60 * 1000;

export function hashPin(pin, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(pin), salt, 32).toString('hex');
  return { salt, hash };
}

export function verifyPin(pin, stored) {
  if (!stored?.salt || !stored?.hash) return false;
  const candidate = crypto.scryptSync(String(pin), stored.salt, 32);
  const expected = Buffer.from(stored.hash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

/**
 * PIN local do painel (sem cadastro de usuarios).
 * Sessoes vivem so na memoria: reiniciar o servidor exige o PIN de novo.
 */
export function createAuth({ store, now = () => Date.now() }) {
  const sessions = new Map();
  let attempts = 0;
  let lockedUntil = 0;

  function isConfigured() {
    return Boolean(store.getPin()?.hash);
  }

  function idleMs() {
    const minutes = Number(store.getSettings().sessionIdleMinutes) || 30;
    return Math.min(Math.max(minutes, 1), 24 * 60) * 60 * 1000;
  }

  function setup(pin) {
    if (isConfigured()) throw Object.assign(new Error('O PIN ja foi definido.'), { status: 409 });
    validatePin(pin);
    store.setPin(hashPin(pin));
    return login(pin);
  }

  function login(pin) {
    if (!isConfigured()) throw Object.assign(new Error('Defina o PIN inicial primeiro.'), { status: 409 });
    if (lockedUntil > now()) {
      const seconds = Math.ceil((lockedUntil - now()) / 1000);
      throw Object.assign(new Error(`Muitas tentativas. Aguarde ${seconds}s.`), { status: 429 });
    }
    if (!verifyPin(pin, store.getPin())) {
      attempts += 1;
      if (attempts >= MAX_ATTEMPTS) {
        attempts = 0;
        lockedUntil = now() + LOCK_MS;
      }
      throw Object.assign(new Error('PIN incorreto.'), { status: 401 });
    }
    attempts = 0;
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, { lastSeen: now() });
    return { token, idleMinutes: idleMs() / 60000 };
  }

  function check(token) {
    const session = sessions.get(String(token || ''));
    if (!session) return false;
    if (now() - session.lastSeen > idleMs()) {
      sessions.delete(token);
      return false;
    }
    session.lastSeen = now();
    return true;
  }

  function logout(token) {
    sessions.delete(String(token || ''));
  }

  function changePin(currentPin, newPin) {
    if (!verifyPin(currentPin, store.getPin())) {
      throw Object.assign(new Error('PIN atual incorreto.'), { status: 401 });
    }
    validatePin(newPin);
    store.setPin(hashPin(newPin));
    sessions.clear();
    return login(newPin);
  }

  function validatePin(pin) {
    if (!PIN_RE.test(String(pin ?? ''))) {
      throw Object.assign(new Error('O PIN deve ter de 4 a 6 digitos.'), { status: 422 });
    }
  }

  return { isConfigured, setup, login, check, logout, changePin, idleMs };
}
