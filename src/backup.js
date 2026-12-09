import fs from 'node:fs';
import path from 'node:path';

function stamp(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');
}

const BACKUP_FILE_RE = /^db-\d{8}-\d{6}\.json$/;

function httpError(message, status = 422) {
  return Object.assign(new Error(message), { status });
}

/**
 * Backup do banco local:
 * - manual (botao do painel) e automatico (uma vez por dia, no horario configurado);
 * - arquivos em data/backups/db-AAAAMMDD-HHmmss.json;
 * - rotacao: mantem os ultimos `backupKeepDays` dias (padrao 7).
 */
export function createBackups({ store, now = () => Date.now() } = {}) {
  let timer = null;
  let running = false;

  function keepDays() {
    return Math.min(Math.max(Number(store.getSettings().backupKeepDays) || 7, 1), 90);
  }

  function listFiles() {
    try {
      return fs
        .readdirSync(store.backupsDir)
        .filter((name) => /^db-\d{8}-\d{6}\.json$/.test(name))
        .sort();
    } catch {
      return [];
    }
  }

  /** Rotacao por idade. `keep` preserva arquivos usados agora (ex.: restauracao). */
  function prune({ keep = [] } = {}) {
    const keepSet = new Set(keep);
    const cutoff = now() - keepDays() * 24 * 60 * 60 * 1000;
    let removed = 0;
    for (const name of listFiles()) {
      if (keepSet.has(name)) continue;
      const file = path.join(store.backupsDir, name);
      try {
        if (fs.statSync(file).mtimeMs < cutoff) {
          fs.unlinkSync(file);
          removed += 1;
        }
      } catch {
        /* arquivo ja removido */
      }
    }
    return removed;
  }

  async function run(kind = 'automatico') {
    if (running) return null;
    running = true;
    try {
      await store.flush();
      fs.mkdirSync(store.backupsDir, { recursive: true });
      // Nunca sobrescreve um backup existente (duas copias no mesmo segundo).
      let date = new Date(now());
      let file = `db-${stamp(date)}.json`;
      let target = path.join(store.backupsDir, file);
      let guard = 0;
      while (fs.existsSync(target) && guard < 120) {
        guard += 1;
        date = new Date(date.getTime() + 1000);
        file = `db-${stamp(date)}.json`;
        target = path.join(store.backupsDir, file);
      }
      fs.copyFileSync(store.dbFile, target);
      const size = fs.statSync(target).size;
      store.create('backups', { file, size, kind }, { actor: 'sistema' });
      store.updateSettings({ lastBackupAt: new Date(now()).toISOString() });
      await store.flush();
      prune();
      return { file, size, kind, createdAt: new Date(now()).toISOString() };
    } finally {
      running = false;
    }
  }

  /**
   * Devido se o horario configurado de hoje ja passou e o ultimo backup e
   * anterior a ele. Assim o backup perdido (PC desligado as 03:00) roda na
   * primeira abertura do sistema e nao repete no mesmo dia.
   */
  function dueForDaily() {
    const settings = store.getSettings();
    const hour = Math.min(Math.max(Number(settings.backupHour) || 3, 0), 23);
    const reference = new Date(now());
    const scheduled = new Date(
      reference.getFullYear(),
      reference.getMonth(),
      reference.getDate(),
      hour,
      0,
      0,
      0,
    );
    if (reference < scheduled) return false;
    const last = Date.parse(settings.lastBackupAt || '');
    if (!Number.isFinite(last)) return true;
    return last < scheduled.getTime();
  }

  function start() {
    if (timer) return;
    const tick = () => {
      if (!dueForDaily()) return;
      run('automatico').catch((error) => console.error('[backup] Falha no backup diario:', error.message));
    };
    tick();
    timer = setInterval(tick, 30 * 60 * 1000);
    if (typeof timer.unref === 'function') timer.unref();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  /**
   * Restaura o banco a partir de um arquivo de backup.
   * - so aceita o padrao `db-AAAAMMDD-HHmmss.json` (sem caminho);
   * - valida JSON e o formato minimo (objeto de settings);
   * - cria um backup de seguranca antes de sobrescrever o banco atual;
   * - re-registra o backup de seguranca no banco restaurado.
   */
  async function restore(file) {
    const name = String(file || '').trim();
    if (!BACKUP_FILE_RE.test(name)) {
      throw httpError('Arquivo de backup invalido.', 422);
    }

    const source = path.join(store.backupsDir, name);
    if (!fs.existsSync(source)) {
      throw httpError('Backup nao encontrado.', 404);
    }

    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(source, 'utf8'));
    } catch {
      throw httpError('Nao foi possivel ler o backup: arquivo invalido.', 422);
    }
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      Array.isArray(parsed) ||
      !Number.isInteger(parsed.version) ||
      !parsed.settings ||
      typeof parsed.settings !== 'object' ||
      Array.isArray(parsed.settings) ||
      !Array.isArray(parsed.patients)
    ) {
      throw httpError('O arquivo nao parece ser um backup valido.', 422);
    }

    const safety = await run('pre-restauracao');
    if (!safety) {
      throw httpError('Ja existe um backup em andamento. Tente novamente.', 409);
    }

    const result = store.replaceDatabase(parsed, { actor: 'painel', details: name });
    // A lista de backups do banco restaurado e anterior ao backup de seguranca.
    store.create(
      'backups',
      { file: safety.file, size: safety.size, kind: 'pre-restauracao' },
      { actor: 'sistema' },
    );
    await store.flush();
    // Mantem o arquivo restaurado mesmo que ele ja esteja fora da retencao.
    prune({ keep: [name] });
    return {
      file: name,
      safetyBackup: safety.file,
      version: result.version,
      counts: result.counts,
    };
  }

  return { run, restore, prune, start, stop, listFiles, dueForDaily };
}
