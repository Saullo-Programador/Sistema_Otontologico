import { ValidationError } from '../schema.js';
import { formatDateTimeBr, parseDateTime } from '../services/scheduling.js';

/** Definicoes das ferramentas expostas ao modelo (formato Gemini/OpenAI). */
export const TOOLS = [
  {
    name: 'consultar_disponibilidade',
    description:
      'Consulta os horarios livres da agenda da clinica. Use antes de oferecer horario ao paciente. Pode informar um dia (data) e/ou um procedimento para calcular a duracao.',
    parameters: {
      type: 'OBJECT',
      properties: {
        data: {
          type: 'STRING',
          description: 'Dia desejado no formato AAAA-MM-DD ou DD/MM/AAAA. Vazio para os proximos horarios livres.',
        },
        procedimento: {
          type: 'STRING',
          description: 'Nome exato do procedimento, quando o paciente ja disse qual precisa.',
        },
      },
    },
  },
  {
    name: 'agendar_consulta',
    description:
      'Agenda uma consulta real na agenda. Use somente depois de confirmar com o paciente o procedimento e um horario retornado por consultar_disponibilidade. Nunca invente horarios.',
    parameters: {
      type: 'OBJECT',
      properties: {
        nome: { type: 'STRING', description: 'Nome completo do paciente.' },
        telefone: {
          type: 'STRING',
          description: 'Telefone do paciente. Deixe vazio para usar o numero do WhatsApp da conversa.',
        },
        procedimento: { type: 'STRING', description: 'Nome exato do procedimento desejado.' },
        data_hora: {
          type: 'STRING',
          description: 'Inicio da consulta no formato AAAA-MM-DD HH:mm ou DD/MM/AAAA HH:mm.',
        },
        observacoes: { type: 'STRING', description: 'Observacoes para a equipe.' },
      },
      required: ['nome', 'procedimento', 'data_hora'],
    },
  },
  {
    name: 'reagendar_consulta',
    description:
      'Remarca a proxima consulta futura do paciente desta conversa para um novo horario livre. Confirme o novo horario com o paciente antes.',
    parameters: {
      type: 'OBJECT',
      properties: {
        data_hora: {
          type: 'STRING',
          description: 'Novo inicio no formato AAAA-MM-DD HH:mm ou DD/MM/AAAA HH:mm.',
        },
        consulta_id: { type: 'STRING', description: 'Id da consulta, quando o paciente informou.' },
        motivo: { type: 'STRING', description: 'Motivo da remarcacao.' },
      },
      required: ['data_hora'],
    },
  },
  {
    name: 'cancelar_consulta',
    description: 'Cancela a proxima consulta futura do paciente desta conversa. Confirme antes com o paciente.',
    parameters: {
      type: 'OBJECT',
      properties: {
        consulta_id: { type: 'STRING', description: 'Id da consulta, quando o paciente informou.' },
        motivo: { type: 'STRING', description: 'Motivo do cancelamento.' },
      },
    },
  },
  {
    name: 'cadastrar_paciente',
    description:
      'Cadastra ou atualiza a ficha do paciente desta conversa. Use quando faltar nome, nascimento, CPF ou observacoes.',
    parameters: {
      type: 'OBJECT',
      properties: {
        nome: { type: 'STRING', description: 'Nome completo.' },
        telefone: { type: 'STRING', description: 'Telefone com DDD. Vazio usa o numero da conversa.' },
        cpf: { type: 'STRING', description: 'CPF, somente numeros (opcional).' },
        nascimento: { type: 'STRING', description: 'Data de nascimento DD/MM/AAAA (opcional).' },
        observacoes: { type: 'STRING', description: 'Observacoes relevantes (alergias, preferencias).' },
      },
      required: ['nome'],
    },
  },
  {
    name: 'registrar_duvida',
    description:
      'Registra no sistema uma duvida do paciente que a equipe precisa responder depois. Use quando nao souber a resposta e nao for caso de transferir na hora.',
    parameters: {
      type: 'OBJECT',
      properties: {
        duvida: { type: 'STRING', description: 'Resumo da duvida do paciente.' },
      },
      required: ['duvida'],
    },
  },
  {
    name: 'transferir_para_humano',
    description:
      'Pausa a IA somente nesta conversa e avisa a equipe. Use quando o paciente pedir uma pessoa, reclamar, relatar urgencia/dor forte ou pedir algo fora do atendimento automatico.',
    parameters: {
      type: 'OBJECT',
      properties: {
        motivo: { type: 'STRING', description: 'Motivo curto da transferencia.' },
      },
      required: ['motivo'],
    },
  },
];

function ok(data = {}) {
  return { sucesso: true, ...data };
}

function fail(message) {
  return { sucesso: false, erro: message };
}

function patientOf(ctx) {
  if (ctx.conversation.patientId) {
    const patient = ctx.store.getById('patients', ctx.conversation.patientId);
    if (patient) return patient;
  }
  return ctx.scheduling.findPatientByPhone(ctx.conversation.phone);
}

function linkPatient(ctx, patient) {
  if (ctx.conversation.patientId === patient.id) return;
  ctx.store.update('conversations', ctx.conversation.id, { patientId: patient.id });
  ctx.conversation.patientId = patient.id;
}

function describeAppointment(store, appointment) {
  const patient = store.getById('patients', appointment.patientId);
  const procedure = appointment.procedureId ? store.getById('procedures', appointment.procedureId) : null;
  return {
    id: appointment.id,
    paciente: patient?.name || '',
    procedimento: procedure?.name || '',
    inicio: appointment.start,
    inicio_formatado: formatDateTimeBr(appointment.start),
    dentista: appointment.dentist || '',
    status: appointment.status,
  };
}

function resolveProcedure(ctx, name) {
  if (!name) return { procedure: null };
  const procedure = ctx.scheduling.findProcedureByName(name);
  if (!procedure) {
    const names = ctx.store
      .list('procedures')
      .filter((item) => item.active !== false)
      .map((item) => item.name);
    return {
      error: names.length
        ? `Procedimento "${name}" nao encontrado. Cadastrados: ${names.join(', ')}.`
        : 'Nenhum procedimento cadastrado. Peca para a equipe cadastrar antes de agendar.',
    };
  }
  return { procedure };
}

async function consultarDisponibilidade(ctx, args) {
  let durationMin;
  if (args.procedimento) {
    const { procedure, error } = resolveProcedure(ctx, args.procedimento);
    if (error) return fail(error);
    durationMin = procedure?.durationMin;
  }
  if (args.data) {
    const date = parseDateTime(args.data);
    if (!date) return fail('Data invalida. Use AAAA-MM-DD ou DD/MM/AAAA.');
    const slots = ctx.scheduling.availability({ date, durationMin }).slice(0, 10);
    return ok({
      data: args.data,
      horarios: slots.map((slot) => slot.label),
      horarios_iso: slots.map((slot) => slot.start),
      mensagem: slots.length
        ? 'Ofereca no maximo 3 destes horarios.'
        : 'Nao ha horario livre neste dia. Ofereca consultar outro dia.',
    });
  }
  const slots = ctx.scheduling.nextAvailability({ durationMin, limit: 6 });
  return ok({
    horarios: slots.map((slot) => slot.label),
    horarios_iso: slots.map((slot) => slot.start),
    mensagem: slots.length
      ? 'Ofereca no maximo 3 destes horarios.'
      : 'Nenhum horario livre nos proximos dias. Transfira para a equipe.',
  });
}

async function agendarConsulta(ctx, args) {
  let patient = patientOf(ctx);
  const name = String(args.nome || '').trim();
  const phone = String(args.telefone || ctx.conversation.phone || '').replace(/\D/g, '');
  if (!patient) {
    if (!name) return fail('Preciso do nome completo do paciente para agendar.');
    if (!phone) return fail('Preciso do telefone do paciente para agendar.');
    patient = ctx.store.create('patients', { name, phone }, { actor: 'ia' });
    linkPatient(ctx, patient);
  } else if (name && name !== patient.name) {
    patient = ctx.store.update('patients', patient.id, { name }, { actor: 'ia' }) || patient;
  }

  const { procedure, error } = resolveProcedure(ctx, args.procedimento);
  if (error) return fail(error);

  const start = parseDateTime(args.data_hora);
  if (!start) return fail('Informe a data e o horario no formato AAAA-MM-DD HH:mm ou DD/MM/AAAA HH:mm.');

  try {
    const appointment = ctx.scheduling.book({
      patientId: patient.id,
      procedureId: procedure?.id || '',
      start,
      durationMin: procedure?.durationMin,
      source: 'ia',
      notes: String(args.observacoes || '').slice(0, 1000),
    });
    return ok({
      consulta: describeAppointment(ctx.store, appointment),
      mensagem: 'Consulta agendada. Confirme ao paciente a data, o horario e o procedimento.',
    });
  } catch (error) {
    if (error?.status === 409) {
      const options = (error.alternatives || []).join(', ');
      return fail(`${error.message}${options ? ` Horarios livres: ${options}.` : ''}`);
    }
    if (error instanceof ValidationError) return fail(error.message);
    throw error;
  }
}

async function reagendarConsulta(ctx, args) {
  const patient = patientOf(ctx);
  if (!patient) return fail('Paciente nao identificado nesta conversa. Cadastre antes de reagendar.');
  const appointment = args.consulta_id
    ? ctx.store.getById('appointments', args.consulta_id)
    : ctx.scheduling.upcomingForPatient(patient.id)[0];
  if (!appointment) return fail('Nao encontrei consulta futura para este paciente.');
  if (appointment.patientId !== patient.id) return fail('Esta consulta nao pertence ao paciente desta conversa.');

  const start = parseDateTime(args.data_hora);
  if (!start) return fail('Informe a nova data e horario.');
  try {
    const updated = ctx.scheduling.reschedule(appointment.id, start, { source: 'ia' });
    return ok({
      consulta: describeAppointment(ctx.store, updated),
      mensagem: 'Consulta remarcada. Confirme o novo horario com o paciente.',
    });
  } catch (error) {
    if (error instanceof ValidationError) return fail(error.message);
    throw error;
  }
}

async function cancelarConsulta(ctx, args) {
  const patient = patientOf(ctx);
  if (!patient) return fail('Paciente nao identificado nesta conversa.');
  const appointment = args.consulta_id
    ? ctx.store.getById('appointments', args.consulta_id)
    : ctx.scheduling.upcomingForPatient(patient.id)[0];
  if (!appointment) return fail('Nao encontrei consulta futura para este paciente.');
  if (appointment.patientId !== patient.id) return fail('Esta consulta nao pertence ao paciente desta conversa.');
  const updated = ctx.scheduling.cancel(appointment.id, args.motivo || '', { source: 'ia' });
  return ok({
    consulta: describeAppointment(ctx.store, updated),
    mensagem: 'Consulta cancelada. Pergunte se o paciente quer marcar outra data.',
  });
}

async function cadastrarPaciente(ctx, args) {
  const name = String(args.nome || '').trim();
  if (!name) return fail('Informe o nome do paciente.');
  const phone = String(args.telefone || ctx.conversation.phone || '').replace(/\D/g, '');
  const data = {
    name,
    phone,
    cpf: args.cpf || '',
    birthDate: args.nascimento || '',
    notes: args.observacoes || '',
  };
  let patient = patientOf(ctx);
  try {
    if (patient) {
      patient = ctx.store.update('patients', patient.id, data, { actor: 'ia' }) || patient;
    } else {
      if (!phone) return fail('Preciso do telefone do paciente para cadastrar.');
      patient = ctx.store.create('patients', data, { actor: 'ia' });
    }
    linkPatient(ctx, patient);
    return ok({ paciente: { id: patient.id, nome: patient.name, telefone: patient.phone } });
  } catch (error) {
    if (error instanceof ValidationError) return fail(error.message);
    throw error;
  }
}

async function registrarDuvida(ctx, args) {
  const doubt = String(args.duvida || '').trim();
  if (!doubt) return fail('Descreva a duvida.');
  ctx.store.audit('duvida_paciente', {
    entity: 'conversations',
    entityId: ctx.conversation.id,
    actor: 'ia',
    details: doubt,
  });
  return ok({ mensagem: 'Duvida registrada para a equipe responder.' });
}

async function transferirParaHumano(ctx, args) {
  const reason = String(args.motivo || 'Paciente pediu atendimento humano.').slice(0, 300);
  if (ctx.onTransfer) {
    await ctx.onTransfer(reason);
  } else {
    ctx.store.update('conversations', ctx.conversation.id, {
      aiPaused: true,
      pauseReason: reason,
    });
  }
  return ok({
    mensagem:
      'A IA foi pausada nesta conversa e a equipe foi avisada. Avise o paciente que uma pessoa vai continuar o atendimento.',
  });
}

const HANDLERS = {
  consultar_disponibilidade: consultarDisponibilidade,
  agendar_consulta: agendarConsulta,
  reagendar_consulta: reagendarConsulta,
  cancelar_consulta: cancelarConsulta,
  cadastrar_paciente: cadastrarPaciente,
  registrar_duvida: registrarDuvida,
  transferir_para_humano: transferirParaHumano,
};

export async function executeTool(name, args, ctx) {
  const handler = HANDLERS[name];
  if (!handler) return fail(`Ferramenta desconhecida: ${name}`);
  return handler(ctx, args || {});
}

/** Executa a chamada e registra o resultado na auditoria, sem dados clinicos. */
export async function executeToolAudited(name, args, ctx) {
  const result = await executeTool(name, args, ctx);
  ctx.store.audit(`ia_${name}`, {
    entity: 'conversations',
    entityId: ctx.conversation.id,
    actor: 'ia',
    details: result?.sucesso ? 'ok' : String(result?.erro || 'falha').slice(0, 200),
  });
  return result;
}
