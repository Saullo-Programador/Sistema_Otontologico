import crypto from 'node:crypto';

/**
 * Schema v1 do banco local (data/db.json).
 * Toda colecao usa `id` (uuid), `createdAt` e `updatedAt` em ISO 8601.
 */

export const SCHEMA_VERSION = 1;

export const COLLECTIONS = [
  'patients',
  'appointments',
  'procedures',
  'conversations',
  'messages',
  'records',
  'anamneses',
  'waitlist',
  'recalls',
  'auditLog',
  'backups',
  'aiRecovery',
];

export const APPOINTMENT_STATUS = ['agendado', 'confirmado', 'atendido', 'faltou', 'cancelado', 'reagendado'];
export const APPOINTMENT_SOURCES = ['ia', 'painel'];
export const WAITLIST_STATUS = ['aguardando', 'ofertado', 'aceito', 'recusado', 'expirado'];
export const RECALL_STATUS = ['pendente', 'contatado', 'agendado', 'ignorado'];

/** Condicoes de saude relevantes para a anamnese odontologica. */
export const ANAMNESIS_CONDITIONS = [
  'diabetes',
  'hipertensao',
  'cardiopatia',
  'anticoagulante',
  'gestante',
  'epilepsia',
  'fumante',
  'hepatite',
  'hiv',
  'cancer',
];

export const TOOTH_NUMBERS = [
  '18', '17', '16', '15', '14', '13', '12', '11',
  '21', '22', '23', '24', '25', '26', '27', '28',
  '48', '47', '46', '45', '44', '43', '42', '41',
  '31', '32', '33', '34', '35', '36', '37', '38',
];

export const DEFAULT_SETTINGS = {
  clinicName: 'Clinica Odontologica',
  clinicPhone: '',
  clinicAddress: '',
  clinicDocument: '',
  notifyPhone: '',
  openingHours: {
    monday: { open: '08:00', close: '18:00', enabled: true },
    tuesday: { open: '08:00', close: '18:00', enabled: true },
    wednesday: { open: '08:00', close: '18:00', enabled: true },
    thursday: { open: '08:00', close: '18:00', enabled: true },
    friday: { open: '08:00', close: '18:00', enabled: true },
    saturday: { open: '08:00', close: '12:00', enabled: true },
    sunday: { open: '00:00', close: '00:00', enabled: false },
  },
  defaultDurationMin: 30,
  slotIntervalMin: 30,
  attendantName: '',
  aiEnabled: true,
  groqApiKey: '',
  groqModel: 'openai/gpt-oss-120b',
  geminiApiKey: '',
  geminiModel: 'gemini-flash-lite-latest',
  transferMessage: 'Ja chamei uma pessoa da equipe para continuar com voce. So um instante, por favor.',
  replyGroups: false,
  reminderHours: [24, 2],
  recallDays: 180,
  sessionIdleMinutes: 30,
  theme: 'dark',
  backupHour: 3,
  backupKeepDays: 7,
  pin: null,
  lastBackupAt: 0,
};

export function defaultDb() {
  return {
    version: SCHEMA_VERSION,
    settings: structuredClone(DEFAULT_SETTINGS),
    patients: [],
    appointments: [],
    procedures: [],
    conversations: [],
    messages: [],
    records: [],
    anamneses: [],
    odontogram: {},
    waitlist: [],
    recalls: [],
    auditLog: [],
    backups: [],
    aiRecovery: [],
  };
}

export class ValidationError extends Error {
  constructor(message, field) {
    super(message);
    this.name = 'ValidationError';
    this.status = 422;
    if (field) this.field = field;
  }
}

export function normalizePhone(value) {
  return String(value ?? '').replace(/\D/g, '').slice(0, 15);
}

export function digitsOnly(value) {
  return String(value ?? '').replace(/\D/g, '');
}

export function isValidPhone(value) {
  const digits = digitsOnly(value);
  return digits.length >= 8 && digits.length <= 15;
}

function requireText(value, field, { max = 200, min = 1 } = {}) {
  const text = String(value ?? '').trim();
  if (text.length < min) throw new ValidationError(`O campo "${field}" e obrigatorio.`, field);
  if (text.length > max) throw new ValidationError(`O campo "${field}" aceita no maximo ${max} caracteres.`, field);
  return text;
}

function optionalText(value, max = 200) {
  return String(value ?? '').trim().slice(0, max);
}

function requireDate(value, field) {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) throw new ValidationError(`Data invalida em "${field}".`, field);
  return new Date(time).toISOString();
}

function ensureInList(value, list, field) {
  if (!list.includes(value)) {
    throw new ValidationError(`Valor invalido em "${field}".`, field);
  }
  return value;
}

/** Valida e normaliza os campos editaveis de um registro. */
export function validateRecord(collection, input) {
  const data = input && typeof input === 'object' ? input : {};

  switch (collection) {
    case 'patients': {
      const record = {
        name: requireText(data.name, 'nome', { max: 120 }),
        phone: normalizePhone(data.phone),
        cpf: digitsOnly(data.cpf).slice(0, 11),
        birthDate: optionalText(data.birthDate, 10),
        gender: optionalText(data.gender, 20),
        address: optionalText(data.address, 300),
        emergencyContact: optionalText(data.emergencyContact, 200),
        insurance: optionalText(data.insurance, 120),
        notes: optionalText(data.notes, 4000),
        tags: Array.isArray(data.tags) ? data.tags.map((tag) => optionalText(tag, 40)).filter(Boolean).slice(0, 20) : [],
        active: data.active !== false,
      };
      if (!isValidPhone(record.phone)) {
        throw new ValidationError('Informe um telefone valido com DDD.', 'phone');
      }
      if (record.cpf && record.cpf.length !== 11) {
        throw new ValidationError('CPF deve ter 11 digitos.', 'cpf');
      }
      return record;
    }
    case 'procedures':
      return {
        name: requireText(data.name, 'nome', { max: 120 }),
        durationMin: Math.max(5, Math.round(Number(data.durationMin) || 30)),
        price: Math.max(0, Number(data.price) || 0),
        category: optionalText(data.category, 60) || 'Geral',
        active: data.active !== false,
      };
    case 'appointments': {
      const start = requireDate(data.start, 'inicio');
      const end = requireDate(data.end, 'fim');
      if (Date.parse(end) <= Date.parse(start)) {
        throw new ValidationError('O fim da consulta deve ser depois do inicio.', 'end');
      }
      return {
        patientId: requireText(data.patientId, 'paciente', { max: 60 }),
        procedureId: optionalText(data.procedureId, 60),
        start,
        end,
        dentist: optionalText(data.dentist, 120),
        room: optionalText(data.room, 60),
        status: ensureInList(data.status || 'agendado', APPOINTMENT_STATUS, 'status'),
        source: ensureInList(data.source || 'painel', APPOINTMENT_SOURCES, 'origem'),
        cancelReason: optionalText(data.cancelReason, 500),
        notes: optionalText(data.notes, 2000),
        remindersSent: Array.isArray(data.remindersSent) ? data.remindersSent.slice(0, 10) : [],
      };
    }
    case 'conversations': {
      const phone = normalizePhone(data.phone ?? data.jid);
      if (!isValidPhone(phone)) throw new ValidationError('Telefone invalido na conversa.', 'phone');
      return {
        phone,
        jid: optionalText(data.jid, 120),
        patientId: optionalText(data.patientId, 60),
        name: optionalText(data.name, 120),
        aiPaused: Boolean(data.aiPaused),
        pauseReason: optionalText(data.pauseReason, 300),
        assignedTo: optionalText(data.assignedTo, 120),
        lastMessageAt: data.lastMessageAt ? requireDate(data.lastMessageAt, 'ultima mensagem') : '',
        lastMessageText: optionalText(data.lastMessageText, 200),
        unread: Math.max(0, Math.round(Number(data.unread) || 0)),
      };
    }
    case 'messages': {
      const text = optionalText(data.text, 8000);
      const media = data.media && typeof data.media === 'object' ? data.media : null;
      if (!text && !media) throw new ValidationError('Mensagem vazia.', 'text');
      return {
        conversationId: requireText(data.conversationId, 'conversa', { max: 60 }),
        phone: normalizePhone(data.phone),
        direction: ensureInList(data.direction || 'in', ['in', 'out', 'system'], 'direction'),
        text,
        media,
        externalId: optionalText(data.externalId, 100),
        at: data.at ? requireDate(data.at, 'horario') : new Date().toISOString(),
      };
    }
    case 'records': {
      const text = requireText(data.text, 'evolucao', { max: 8000 });
      return {
        patientId: requireText(data.patientId, 'paciente', { max: 60 }),
        appointmentId: optionalText(data.appointmentId, 60),
        dentist: optionalText(data.dentist, 120),
        text,
        procedureIds: Array.isArray(data.procedureIds) ? data.procedureIds.slice(0, 20) : [],
        teeth: Array.isArray(data.teeth)
          ? [...new Set(data.teeth.map(String).filter((tooth) => TOOTH_NUMBERS.includes(tooth)))]
          : [],
        attachments: Array.isArray(data.attachments) ? data.attachments.slice(0, 30) : [],
        supersedesId: optionalText(data.supersedesId, 60),
      };
    }
    case 'anamneses': {
      const conditions =
        data.conditions && typeof data.conditions === 'object' && !Array.isArray(data.conditions)
          ? data.conditions
          : {};
      const cleanConditions = {};
      for (const key of ANAMNESIS_CONDITIONS) cleanConditions[key] = Boolean(conditions[key]);
      return {
        patientId: requireText(data.patientId, 'paciente', { max: 60 }),
        allergies: optionalText(data.allergies, 2000),
        medications: optionalText(data.medications, 2000),
        conditions: cleanConditions,
        surgeries: optionalText(data.surgeries, 2000),
        familyHistory: optionalText(data.familyHistory, 2000),
        observations: optionalText(data.observations, 4000),
      };
    }
    case 'waitlist':
      return {
        patientId: requireText(data.patientId, 'paciente', { max: 60 }),
        procedureId: optionalText(data.procedureId, 60),
        priority: Math.max(1, Math.round(Number(data.priority) || 3)),
        availability: optionalText(data.availability, 300),
        status: ensureInList(data.status || 'aguardando', WAITLIST_STATUS, 'status'),
        notes: optionalText(data.notes, 1000),
      };
    case 'recalls':
      return {
        patientId: requireText(data.patientId, 'paciente', { max: 60 }),
        lastVisitAt: data.lastVisitAt ? requireDate(data.lastVisitAt, 'ultimo atendimento') : '',
        nextContactAt: data.nextContactAt ? requireDate(data.nextContactAt, 'proximo contato') : '',
        status: ensureInList(data.status || 'pendente', RECALL_STATUS, 'status'),
        notes: optionalText(data.notes, 1000),
      };
    case 'auditLog':
      return {
        action: requireText(data.action, 'acao', { max: 80 }),
        entity: optionalText(data.entity, 60),
        entityId: optionalText(data.entityId, 60),
        actor: ensureInList(data.actor || 'painel', ['painel', 'ia', 'sistema'], 'ator'),
        details: optionalText(data.details, 500),
      };
    case 'backups':
      return {
        file: requireText(data.file, 'arquivo', { max: 200 }),
        size: Math.max(0, Number(data.size) || 0),
        kind: ensureInList(
          data.kind || 'automatico',
          ['automatico', 'manual', 'pre-restauracao'],
          'tipo',
        ),
      };
    case 'aiRecovery': {
      const text = optionalText(data.text, 8000);
      const media = data.media && typeof data.media === 'object' ? data.media : null;
      if (!text && !media) throw new ValidationError('Mensagem vazia na fila da IA.', 'text');
      return {
        conversationId: optionalText(data.conversationId, 60),
        phone: normalizePhone(data.phone),
        jid: optionalText(data.jid, 120),
        text,
        media,
        at: data.at ? requireDate(data.at, 'horario') : new Date().toISOString(),
        attempts: Math.max(0, Number(data.attempts) || 0),
        lastError: optionalText(data.lastError, 500),
        status: ensureInList(data.status || 'pendente', ['pendente', 'resolvido', 'falhou'], 'status'),
      };
    }
    default:
      throw new ValidationError(`Colecao desconhecida: ${collection}`);
  }
}

export function newId() {
  return crypto.randomUUID();
}
