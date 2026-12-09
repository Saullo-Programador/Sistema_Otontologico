const REMINDER_ELIGIBLE = ['agendado', 'confirmado', 'reagendado'];
const OPEN_RECALL_STATUS = ['pendente', 'contatado'];

function pad(value) {
  return String(value).padStart(2, '0');
}

function firstName(name) {
  return String(name || '').trim().split(/\s+/)[0] || 'paciente';
}

function formatDateBr(date) {
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}

function formatClock(date) {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function httpError(message, status = 422) {
  return Object.assign(new Error(message), { status });
}

/**
 * Lembretes de consulta, lista de espera e recall.
 * O envio usa o WhatsApp quando conectado; sem conexao o painel ainda pode
 * registrar a oferta e cobrar a equipe manualmente.
 */
export function createFollowUp({
  store,
  conversations,
  whatsapp,
  onNotice = () => {},
  now = () => new Date(),
}) {
  function patientOf(item) {
    return item?.patientId ? store.getById('patients', item.patientId) : null;
  }

  function decorateReminder(appointment, thresholds, current) {
    const patient = patientOf(appointment);
    if (!patient || patient.active === false) return null;
    const start = new Date(appointment.start);
    if (Number.isNaN(start.getTime())) return null;
    const hoursUntil = (start.getTime() - current.getTime()) / 3_600_000;
    if (hoursUntil < 0) return null;
    const sent = Array.isArray(appointment.remindersSent) ? appointment.remindersSent : [];
    const nextHours = thresholds
      .filter((hours) => hours >= hoursUntil)
      .sort((a, b) => a - b)[0];
    const due = Number.isFinite(nextHours) && !sent.includes(nextHours);
    return {
      ...appointment,
      patientName: patient.name,
      patientPhone: patient.phone,
      hoursUntil: Math.round(hoursUntil * 10) / 10,
      nextHours: Number.isFinite(nextHours) ? nextHours : null,
      sent,
      due,
    };
  }

  function listReminders({ withinHours = null, onlyDue = true } = {}) {
    const current = now();
    const settings = store.getSettings();
    const thresholds = [...new Set((settings.reminderHours || [24, 2]).map(Number))]
      .filter((hours) => Number.isFinite(hours) && hours > 0)
      .sort((a, b) => a - b);
    const hasWindow = withinHours !== null && withinHours !== undefined && withinHours !== '';
    const parsedWindow = hasWindow ? Number(withinHours) : NaN;
    const maxHours = Number.isFinite(parsedWindow) && parsedWindow > 0
      ? parsedWindow
      : Math.max(...thresholds);
    const horizon = current.getTime() + maxHours * 3_600_000;

    return store
      .list('appointments')
      .filter((appointment) => REMINDER_ELIGIBLE.includes(appointment.status))
      .filter((appointment) => {
        const start = Date.parse(appointment.start);
        return start >= current.getTime() && start <= horizon;
      })
      .map((appointment) => decorateReminder(appointment, thresholds, current))
      .filter((item) => item && (!onlyDue || item.due))
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  }

  function reminderText(appointment, patient, hours) {
    const settings = store.getSettings();
    const start = new Date(appointment.start);
    const clinic = settings.clinicName || 'Clinica Odontologica';
    const when = `${formatDateBr(start)} as ${formatClock(start)}`;
    const lead = hours >= 24 ? 'Amanha' : 'Hoje';
    return (
      `Ola, ${firstName(patient.name)}! ${lead} tem consulta na ${clinic} em ${when}. ` +
      'Se precisar remarcar, responda esta mensagem. Ate breve!'
    );
  }

  function sendWhatsApp(patient, text) {
    const service = whatsapp?.();
    if (!service || service.getStatus().status !== 'connected') {
      throw httpError(
        'O WhatsApp nao esta conectado. Conecte pelo QR Code ou avise o paciente manualmente.',
        409,
      );
    }
    return service.sendText(`${patient.phone}@s.whatsapp.net`, text);
  }

  function recordOutgoing(patient, text) {
    if (!conversations) return null;
    const conversation = conversations.ensureForPhone({ phone: patient.phone, name: patient.name });
    if (conversation && !conversation.patientId) {
      conversations.linkPatient(conversation.id, patient.id);
    }
    return conversations.recordOutgoing({ conversation, text });
  }

  async function sendReminder(appointmentId, { hours = null } = {}) {
    const appointment = store.getById('appointments', appointmentId);
    if (!appointment) throw httpError('Consulta nao encontrada.', 404);
    if (!REMINDER_ELIGIBLE.includes(appointment.status)) {
      throw httpError('Esta consulta nao esta em um status que permita lembrete.');
    }
    const patient = patientOf(appointment);
    if (!patient) throw httpError('Paciente nao encontrado.', 404);

    const current = now();
    const settings = store.getSettings();
    const thresholds = [...new Set((settings.reminderHours || [24, 2]).map(Number))]
      .filter((value) => Number.isFinite(value) && value > 0)
      .sort((a, b) => a - b);
    const hoursUntil = (Date.parse(appointment.start) - current.getTime()) / 3_600_000;

    let target = Number(hours);
    if (!Number.isFinite(target) || target <= 0) {
      target = thresholds.filter((value) => value >= hoursUntil).sort((a, b) => a - b)[0];
    }
    if (!Number.isFinite(target)) {
      throw httpError('Esta consulta ainda nao esta na janela de lembrete.');
    }

    const text = reminderText(appointment, patient, target);
    await sendWhatsApp(patient, text);
    recordOutgoing(patient, text);

    const sent = Array.isArray(appointment.remindersSent) ? [...appointment.remindersSent] : [];
    if (!sent.includes(target)) sent.push(target);
    const updated = store.update(
      'appointments',
      appointment.id,
      { remindersSent: sent },
      { actor: 'painel' },
    );
    store.audit('enviar_lembrete', {
      entity: 'appointments',
      entityId: appointment.id,
      actor: 'painel',
      details: `lembrete ${target}h`,
    });
    onNotice({ type: 'reminder', appointmentId: appointment.id, hours: target });
    return { appointment: updated || appointment, hours: target, text };
  }

  /** Envia automaticamente os lembretes devidos (somente com WhatsApp conectado). */
  async function sendDueReminders() {
    const service = whatsapp?.();
    if (!service || service.getStatus().status !== 'connected') return { sent: 0 };
    let sent = 0;
    for (const item of listReminders({ onlyDue: true })) {
      try {
        await sendReminder(item.id, { hours: item.nextHours });
        sent += 1;
      } catch (error) {
        if (error?.status === 409) break;
        console.error('[lembretes] Falha ao enviar:', item.id, error.message);
      }
    }
    return { sent };
  }

  /* ---------------------------- Lista de espera --------------------------- */

  function decorateWaitlist(item) {
    const patient = patientOf(item);
    const procedure = item.procedureId ? store.getById('procedures', item.procedureId) : null;
    return {
      ...item,
      patientName: patient?.name || 'Paciente removido',
      patientPhone: patient?.phone || '',
      procedureName: procedure?.name || '',
    };
  }

  function listWaitlist({ status = 'all', q = '' } = {}) {
    const needle = String(q || '').trim().toLowerCase();
    return store
      .list('waitlist')
      .filter((item) => status === 'all' || item.status === status)
      .map(decorateWaitlist)
      .filter((item) => {
        if (!needle) return true;
        return `${item.patientName} ${item.patientPhone} ${item.procedureName} ${item.notes}`
          .toLowerCase()
          .includes(needle);
      })
      .sort((a, b) => {
        if (a.status === 'aguardando' && b.status !== 'aguardando') return -1;
        if (b.status === 'aguardando' && a.status !== 'aguardando') return 1;
        if (a.priority !== b.priority) return a.priority - b.priority;
        return Date.parse(a.createdAt) - Date.parse(b.createdAt);
      });
  }

  function waitlistOfferText(entry, patient, slot) {
    const settings = store.getSettings();
    const clinic = settings.clinicName || 'Clinica Odontologica';
    const procedure = entry.procedureId ? store.getById('procedures', entry.procedureId) : null;
    const label = procedure?.name ? ` (${procedure.name})` : '';
    return (
      `Ola, ${firstName(patient.name)}! Abriu um horario na ${clinic}${label}: ${slot}. ` +
      'Podemos reservar para voce? Responda SIM para confirmar.'
    );
  }

  async function offerWaitlist(entryId, { slot = '', notify = false } = {}) {
    const entry = store.getById('waitlist', entryId);
    if (!entry) throw httpError('Entrada da lista de espera nao encontrada.', 404);
    const patient = patientOf(entry);
    if (!patient) throw httpError('Paciente nao encontrado.', 404);
    const cleanSlot = String(slot || '').trim().slice(0, 120);
    if (notify && !cleanSlot) throw httpError('Informe o horario ofertado.');

    let text = '';
    if (notify) {
      text = waitlistOfferText(entry, patient, cleanSlot);
      await sendWhatsApp(patient, text);
      recordOutgoing(patient, text);
    }

    const note = cleanSlot
      ? `Oferta ${formatDateBr(now())} ${formatClock(now())}: ${cleanSlot}${notify ? ' (WhatsApp)' : ''}`
      : entry.notes;
    const updated = store.update(
      'waitlist',
      entry.id,
      { status: 'ofertado', notes: String(note || '').slice(0, 1000) },
      { actor: 'painel' },
    );
    store.audit('ofertar_lista_espera', {
      entity: 'waitlist',
      entityId: entry.id,
      actor: 'painel',
      details: cleanSlot,
    });
    onNotice({ type: 'waitlist', entryId: entry.id, notified: Boolean(notify) });
    return { entry: decorateWaitlist(updated || entry), notified: Boolean(notify), text };
  }

  /* -------------------------------- Recall ------------------------------- */

  function decorateRecall(item) {
    const patient = patientOf(item);
    return {
      ...item,
      patientName: patient?.name || 'Paciente removido',
      patientPhone: patient?.phone || '',
      patientActive: patient ? patient.active !== false : false,
    };
  }

  function listRecalls({ status = 'all', q = '' } = {}) {
    const needle = String(q || '').trim().toLowerCase();
    return store
      .list('recalls')
      .filter((item) => status === 'all' || item.status === status)
      .map(decorateRecall)
      .filter((item) => {
        if (!needle) return true;
        return `${item.patientName} ${item.patientPhone} ${item.notes}`.toLowerCase().includes(needle);
      })
      .sort((a, b) => {
        if (a.status === 'pendente' && b.status !== 'pendente') return -1;
        if (b.status === 'pendente' && a.status !== 'pendente') return 1;
        return Date.parse(a.nextContactAt || a.createdAt) - Date.parse(b.nextContactAt || b.createdAt);
      });
  }

  function lastVisitFor(patientId) {
    return store
      .list('appointments')
      .filter((appointment) => appointment.patientId === patientId && appointment.status === 'atendido')
      .filter((appointment) => Date.parse(appointment.start) <= now().getTime())
      .sort((a, b) => Date.parse(b.start) - Date.parse(a.start))[0] || null;
  }

  /** Cria recalls para pacientes sem retorno no periodo configurado. */
  function generateRecalls({ days = null } = {}) {
    const current = now();
    const settings = store.getSettings();
    const windowDays = Math.max(7, Number(days) || Number(settings.recallDays) || 180);
    const created = [];
    const skipped = [];

    for (const patient of store.list('patients')) {
      if (patient.active === false) continue;
      const open = store.list('recalls').find(
        (item) => item.patientId === patient.id && OPEN_RECALL_STATUS.includes(item.status),
      );
      if (open) {
        skipped.push({ patientId: patient.id, reason: 'ja_existe' });
        continue;
      }
      const last = lastVisitFor(patient.id);
      if (!last) {
        skipped.push({ patientId: patient.id, reason: 'sem_atendimento' });
        continue;
      }
      const dueAt = new Date(Date.parse(last.start) + windowDays * 86_400_000);
      if (dueAt.getTime() > current.getTime()) {
        skipped.push({ patientId: patient.id, reason: 'no_prazo' });
        continue;
      }
      const recall = store.create(
        'recalls',
        {
          patientId: patient.id,
          lastVisitAt: last.start,
          nextContactAt: current.toISOString(),
          status: 'pendente',
          notes: `Retorno apos ${windowDays} dias do ultimo atendimento`,
        },
        { actor: 'painel' },
      );
      created.push(decorateRecall(recall));
    }

    store.audit('gerar_recalls', {
      entity: 'recalls',
      actor: 'painel',
      details: `${created.length} criado(s)`,
    });
    return { created, skipped, days: windowDays };
  }

  let timer = null;

  function start(intervalMs = 5 * 60 * 1000) {
    if (timer) return;
    timer = setInterval(() => {
      sendDueReminders().catch((error) =>
        console.error('[lembretes] Falha no envio automatico:', error.message),
      );
    }, intervalMs);
    timer.unref?.();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return {
    listReminders,
    sendReminder,
    sendDueReminders,
    listWaitlist,
    offerWaitlist,
    listRecalls,
    generateRecalls,
    lastVisitFor,
    start,
    stop,
  };
}
