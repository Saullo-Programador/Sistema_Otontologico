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

  function prune() {
    const cutoff = now() - keepDays() * 24 * 60 * 60 * 1000;
    let removed = 0;
    for (const name of listFiles()) {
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
      const file = `db-${stamp(new Date(now()))}.json`;
      const target = path.join(store.backupsDir, file);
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

  return { run, prune, start, stop, listFiles, dueForDaily };
}
