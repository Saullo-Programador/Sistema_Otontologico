import { ValidationError } from '../schema.js';

const DAY_KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY_LABELS = {
  sunday: 'domingo',
  monday: 'segunda-feira',
  tuesday: 'terca-feira',
  wednesday: 'quarta-feira',
  thursday: 'quinta-feira',
  friday: 'sexta-feira',
  saturday: 'sabado',
};

/** Status que ocupam a agenda. Cancelado e falta liberam o horario. */
export const BUSY_STATUS = ['agendado', 'confirmado', 'atendido', 'reagendado'];

export const PAST_STATUS = ['atendido', 'faltou', 'cancelado'];

function pad(value) {
  return String(value).padStart(2, '0');
}

export function dayKey(date) {
  return DAY_KEYS[date.getDay()];
}

export function formatClock(date) {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatDateBr(date) {
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}

export function formatDateTimeBr(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${formatDateBr(date)} ${formatClock(date)}`;
}

/**
 * Aceita ISO 8601, "AAAA-MM-DD HH:mm" e "DD/MM/AAAA HH:mm".
 * Datas sem horario assumem 00:00 no fuso local.
 */
export function parseDateTime(input) {
  if (input instanceof Date) return Number.isNaN(input.getTime()) ? null : input;
  const raw = String(input ?? '').trim();
  if (!raw) return null;

  const br = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T](\d{1,2}):(\d{2}))?$/);
  if (br) {
    const [, d, m, y, h = '0', min = '0'] = br;
    const date = new Date(Number(y), Number(m) - 1, Number(d), Number(h), Number(min), 0, 0);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const local = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?$/);
  if (local) {
    const [, y, m, d, h = '0', min = '0'] = local;
    const date = new Date(Number(y), Number(m) - 1, Number(d), Number(h), Number(min), 0, 0);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function minutesFromClock(clock) {
  const match = String(clock || '').match(/^(\d{2}):(\d{2})$/);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function createScheduling({ store, now = () => new Date() }) {
  function settings() {
    return store.getSettings();
  }

  function windowFor(date) {
    const day = settings().openingHours?.[dayKey(date)];
    if (!day?.enabled) return null;
    const open = minutesFromClock(day.open);
    const close = minutesFromClock(day.close);
    if (open === null || close === null || close <= open) return null;
    return { open, close };
  }

  function durationFor(procedureId) {
    if (procedureId) {
      const procedure = store.getById('procedures', procedureId);
      if (procedure?.durationMin) return Number(procedure.durationMin);
    }
    const fallback = Number(settings().defaultDurationMin) || 30;
    return Math.max(5, Math.round(fallback));
  }

  function busyAppointments(excludeId = null) {
    return store.list('appointments').filter(
      (item) => BUSY_STATUS.includes(item.status) && item.id !== excludeId,
    );
  }

  function isSlotFree(startIso, endIso, excludeId = null) {
    const start = Date.parse(startIso);
    const end = Date.parse(endIso);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return false;
    return !busyAppointments(excludeId).some((item) => {
      const aStart = Date.parse(item.start);
      const aEnd = Date.parse(item.end);
      return start < aEnd && end > aStart;
    });
  }

  function isWithinBusinessHours(startIso, endIso) {
    const start = new Date(startIso);
    const end = new Date(endIso);
    const window = windowFor(start);
    if (!window) return false;
    const startMin = start.getHours() * 60 + start.getMinutes();
    const endMin = end.getHours() * 60 + end.getMinutes();
    return startMin >= window.open && endMin <= window.close && endMin > startMin;
  }

  /**
   * Horarios livres de um dia, passo `slotIntervalMin`.
   * `minStart`: nao oferecer horarios no passado (padrao: agora).
   */
  function availability({ date, durationMin, excludeId = null, minStart = now() } = {}) {
    const base = parseDateTime(date);
    if (!base) throw new ValidationError('Data invalida para consultar a agenda.', 'date');
    const window = windowFor(base);
    if (!window) return [];
    const duration = Math.max(5, Math.round(Number(durationMin) || durationFor()));
    const step = Math.max(5, Math.round(Number(settings().slotIntervalMin) || 30));
    const slots = [];
    const day = new Date(base.getFullYear(), base.getMonth(), base.getDate());
    for (let minute = window.open; minute + duration <= window.close; minute += step) {
      const start = new Date(day.getTime() + minute * 60 * 1000);
      const end = new Date(start.getTime() + duration * 60 * 1000);
      if (start < minStart) continue;
      if (!isSlotFree(start.toISOString(), end.toISOString(), excludeId)) continue;
      slots.push({
        start: start.toISOString(),
        end: end.toISOString(),
        clock: formatClock(start),
        label: `${formatDateBr(start)} as ${formatClock(start)}`,
      });
    }
    return slots;
  }

  /** Proximos horarios livres a partir de uma data (varre ate `days` dias). */
  function nextAvailability({ from, durationMin, limit = 5, days = 14 } = {}) {
    const start = parseDateTime(from) || now();
    const found = [];
    const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    for (let offset = 0; offset < days && found.length < limit; offset += 1) {
      const day = new Date(cursor.getTime() + offset * 24 * 60 * 60 * 1000);
      const slots = availability({ date: day, durationMin, minStart: offset === 0 ? start : day });
      for (const slot of slots) {
        found.push(slot);
        if (found.length >= limit) break;
      }
    }
    return found;
  }

  function findPatientByPhone(phone) {
    const digits = String(phone || '').replace(/\D/g, '');
    if (!digits) return null;
    return store.list('patients').find((patient) => patient.phone === digits) || null;
  }

  function findProcedureByName(name) {
    const target = String(name || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
    if (!target) return null;
    const procedures = store.list('procedures').filter((item) => item.active !== false);
    const exact = procedures.find(
      (item) =>
        item.name
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .trim() === target,
    );
    return exact || null;
  }

  function book({ patientId, procedureId, start, durationMin, dentist, room, source = 'ia', notes = '' }) {
    const patient = store.getById('patients', patientId);
    if (!patient) throw new ValidationError('Paciente nao encontrado.', 'patientId');
    const startDate = parseDateTime(start);
    if (!startDate) throw new ValidationError('Informe a data e o horario da consulta.', 'start');
    const duration = Math.max(5, Math.round(Number(durationMin) || durationFor(procedureId)));
    const endDate = new Date(startDate.getTime() + duration * 60 * 1000);
    const startIso = startDate.toISOString();
    const endIso = endDate.toISOString();

    if (!isWithinBusinessHours(startIso, endIso)) {
      throw Object.assign(
        new ValidationError('Horario fora do funcionamento da clinica.', 'start'),
        { status: 409 },
      );
    }
    if (!isSlotFree(startIso, endIso)) {
      const alternatives = availability({ date: startDate, durationMin: duration, minStart: startDate })
        .slice(0, 3)
        .map((slot) => slot.label);
      throw Object.assign(
        new ValidationError(
          alternatives.length
            ? `Horario ocupado. Horarios livres neste dia: ${alternatives.join(', ')}.`
            : 'Horario ocupado e sem outros horarios livres neste dia.',
          'start',
        ),
        { status: 409, alternatives },
      );
    }

    return store.create(
      'appointments',
      {
        patientId,
        procedureId: procedureId || '',
        start: startIso,
        end: endIso,
        dentist: dentist || '',
        room: room || '',
        status: 'agendado',
        source,
        notes,
      },
      { actor: source === 'ia' ? 'ia' : 'painel' },
    );
  }

  function reschedule(appointmentId, newStart, { source = 'ia' } = {}) {
    const appointment = store.getById('appointments', appointmentId);
    if (!appointment) throw new ValidationError('Consulta nao encontrada.', 'appointmentId');
    const startDate = parseDateTime(newStart);
    if (!startDate) throw new ValidationError('Informe a nova data e horario.', 'start');
    const duration =
      (Date.parse(appointment.end) - Date.parse(appointment.start)) / 60000 || durationFor(appointment.procedureId);
    const endDate = new Date(startDate.getTime() + duration * 60 * 1000);
    if (!isWithinBusinessHours(startDate.toISOString(), endDate.toISOString())) {
      throw Object.assign(
        new ValidationError('Novo horario fora do funcionamento da clinica.', 'start'),
        { status: 409 },
      );
    }
    if (!isSlotFree(startDate.toISOString(), endDate.toISOString(), appointment.id)) {
      throw Object.assign(
        new ValidationError('Novo horario esta ocupado. Escolha outro.', 'start'),
        { status: 409 },
      );
    }
    return store.update(
      'appointments',
      appointment.id,
      {
        start: startDate.toISOString(),
        end: endDate.toISOString(),
        status: 'reagendado',
        source,
      },
      { actor: source === 'ia' ? 'ia' : 'painel' },
    );
  }

  function cancel(appointmentId, reason = '', { source = 'ia' } = {}) {
    const appointment = store.getById('appointments', appointmentId);
    if (!appointment) throw new ValidationError('Consulta nao encontrada.', 'appointmentId');
    return store.update(
      'appointments',
      appointment.id,
      { status: 'cancelado', cancelReason: String(reason || '').slice(0, 500), source },
      { actor: source === 'ia' ? 'ia' : 'painel' },
    );
  }

  /** Consultas futuras de um paciente, da mais proxima para a mais distante. */
  function upcomingForPatient(patientId, { from = now(), limit = 5 } = {}) {
    return store
      .list('appointments')
      .filter(
        (item) =>
          item.patientId === patientId &&
          BUSY_STATUS.includes(item.status) &&
          Date.parse(item.start) >= from.getTime(),
      )
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
      .slice(0, limit);
  }

  function todayAppointments(reference = now()) {
    const day = formatDateBr(reference);
    return store
      .list('appointments')
      .filter((item) => formatDateBr(new Date(item.start)) === day)
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  }

  return {
    availability,
    nextAvailability,
    isSlotFree,
    isWithinBusinessHours,
    book,
    reschedule,
    cancel,
    findPatientByPhone,
    findProcedureByName,
    upcomingForPatient,
    todayAppointments,
    durationFor,
    windowFor,
    dayLabel: (date) => DAY_LABELS[dayKey(date)],
  };
}
