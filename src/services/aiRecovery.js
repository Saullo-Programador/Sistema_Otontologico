const MAX_ATTEMPTS = 5;
const RETRY_INTERVAL_MS = 60 * 1000;

/**
 * Fila de recuperacao da IA: quando todos os provedores falham, a mensagem do
 * paciente fica registrada em data/db.json (colecao aiRecovery) e e reprocessada
 * quando a IA volta. Nada fica so na memoria.
 */
export function createAiRecovery({
  store,
  handler,
  onExhausted = null,
  now = () => Date.now(),
  intervalMs = RETRY_INTERVAL_MS,
  maxAttempts = MAX_ATTEMPTS,
}) {
  let timer = null;
  let running = false;

  function enqueue({ conversationId = '', phone = '', jid = '', text = '', media = null, at, error = '' }) {
    const existing = store
      .list('aiRecovery')
      .find((item) => item.status === 'pendente' && item.conversationId === conversationId && item.text === text);
    if (existing) return existing;
    return store.create(
      'aiRecovery',
      {
        conversationId,
        phone,
        jid,
        text,
        media,
        at: at ? new Date(at).toISOString() : new Date(now()).toISOString(),
        attempts: 0,
        lastError: String(error || '').slice(0, 500),
        status: 'pendente',
      },
      { actor: 'sistema' },
    );
  }

  function pending() {
    return store
      .list('aiRecovery')
      .filter((item) => item.status === 'pendente')
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }

  async function processOnce() {
    if (running || !handler) return { processed: 0, failed: 0 };
    running = true;
    let processed = 0;
    let failed = 0;
    try {
      for (const item of pending()) {
        try {
          await handler(item);
          store.update('aiRecovery', item.id, { status: 'resolvido', lastError: '' }, { actor: 'sistema' });
          processed += 1;
        } catch (error) {
          const attempts = Number(item.attempts || 0) + 1;
          const exhausted = attempts >= maxAttempts;
          store.update(
            'aiRecovery',
            item.id,
            {
              attempts,
              lastError: String(error?.message || error).slice(0, 500),
              status: exhausted ? 'falhou' : 'pendente',
            },
            { actor: 'sistema' },
          );
          failed += 1;
          if (exhausted && onExhausted) {
            try {
              await onExhausted({ ...item, attempts, lastError: error?.message || String(error) }, error);
            } catch (notifyError) {
              console.error('[ia] Falha ao avisar a equipe sobre a fila:', notifyError.message);
            }
          }
        }
      }
    } finally {
      running = false;
    }
    return { processed, failed };
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => {
      processOnce().catch((error) => console.error('[ia] Falha ao reprocessar a fila:', error.message));
    }, intervalMs);
    if (typeof timer.unref === 'function') timer.unref();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return { enqueue, pending, processOnce, start, stop };
}
