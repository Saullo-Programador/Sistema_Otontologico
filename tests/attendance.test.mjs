import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createStore } from '../src/store.js';
import { createScheduling } from '../src/services/scheduling.js';
import { createConversations } from '../src/services/conversations.js';
import { createAiRecovery } from '../src/services/aiRecovery.js';
import { createAttendance } from '../src/services/attendance.js';

const HOURS = Object.fromEntries(
  ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((day) => [
    day,
    { enabled: true, open: '08:00', close: '18:00' },
  ]),
);

function setup({ respond, providers = ['groq'] } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-atend-'));
  const store = createStore({ dataDir });
  store.updateSettings({
    openingHours: HOURS,
    defaultDurationMin: 30,
    slotIntervalMin: 30,
    aiEnabled: true,
    notifyPhone: '5531888880000',
  });
  const scheduling = createScheduling({ store, now: () => new Date(2026, 11, 7, 8, 0, 0) });
  const conversations = createConversations({ store });

  const agent = {
    calls: [],
    async respond(payload) {
      agent.calls.push(payload);
      if (respond) return respond(payload);
      return { text: 'Ola! Como posso ajudar?', provider: 'Groq', toolCalls: [] };
    },
    providerOrder: () => providers,
  };

  const sent = [];
  const whatsapp = {
    getStatus: () => ({ status: 'connected', qr: null, me: { number: '5531999990000' }, error: null }),
    async sendText(jid, text) {
      sent.push({ jid, text });
    },
  };

  const notices = [];
  let attendance = null;
  const aiRecovery = createAiRecovery({
    store,
    handler: (item) => attendance.recover(item),
    onExhausted: (item, error) => attendance.onProviderExhausted(item, error),
    maxAttempts: 2,
  });
  attendance = createAttendance({
    store,
    scheduling,
    conversations,
    aiAgent: agent,
    aiRecovery,
    whatsapp,
    onNotice: (notice) => notices.push(notice),
    now: () => new Date(2026, 11, 7, 9, 0, 0),
  });

  return { store, scheduling, conversations, agent, sent, whatsapp, notices, aiRecovery, attendance };
}

test('mensagem recebida gera resposta da IA, envio e historico vinculado ao paciente', async () => {
  const { store, conversations, sent, attendance } = setup();
  const result = await attendance.handleIncoming({
    phone: '5531999990000',
    jid: '5531999990000@s.whatsapp.net',
    name: 'Ana',
    text: 'Queria marcar uma limpeza',
  });

  assert.equal(result.reply.message.text, 'Ola! Como posso ajudar?');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].jid, '5531999990000@s.whatsapp.net');
  assert.equal(sent[0].text, 'Ola! Como posso ajudar?');

  const messages = conversations.messages(result.conversation.id);
  assert.equal(messages.at(-1).direction, 'out');
  assert.equal(messages.at(-1).text, 'Ola! Como posso ajudar?');
  assert.ok(store.getById('conversations', result.conversation.id).patientId);
});

test('IA pausada responde em uma conversa e nao na outra', async () => {
  const { conversations, sent, attendance } = setup();
  const a = (await attendance.handleIncoming({ phone: '5531999990000', text: 'Oi' })).conversation;
  await attendance.transfer(a.id, 'Paciente pediu humano');
  sent.length = 0;

  await attendance.handleIncoming({ phone: '5531999990000', text: 'Alo?' });
  assert.equal(sent.length, 0, 'conversa pausada nao recebe resposta da IA');

  await attendance.handleIncoming({ phone: '5531977776666', text: 'Bom dia' });
  assert.equal(sent.length, 1, 'a outra conversa continua atendida pela IA');
  assert.equal(conversations.getById(a.id).aiPaused, true);
});

test('mensagens antigas de sincronizacao sao arquivadas sem resposta', async () => {
  const { conversations, sent, attendance } = setup();
  const result = await attendance.handleIncoming(
    { phone: '5531999990000', text: 'Mensagem antiga' },
    { backlog: true },
  );
  assert.equal(sent.length, 0);
  assert.equal(conversations.messages(result.conversation.id).length, 1);
});

test('falha da IA entra na fila persistida e a recuperacao responde depois', async () => {
  let fail = true;
  const ctx = setup({
    respond: async () => {
      if (fail) throw new Error('Limite de uso do Groq atingido.');
      return { text: 'Desculpe a demora! Como posso ajudar?', provider: 'Groq', toolCalls: [] };
    },
  });

  await assert.rejects(
    ctx.attendance.handleIncoming({ phone: '5531999990000', name: 'Ana', text: 'Oi' }),
    /Limite de uso/,
  );
  assert.equal(ctx.aiRecovery.pending().length, 1);
  assert.ok(ctx.notices.some((notice) => notice.type === 'ai_error'));
  assert.equal(ctx.sent.length, 0);

  fail = false;
  const processed = await ctx.aiRecovery.processOnce();
  assert.deepEqual(processed, { processed: 1, failed: 0 });
  assert.equal(ctx.aiRecovery.pending().length, 0);
  assert.equal(ctx.sent.length, 1);
  assert.equal(ctx.store.list('aiRecovery')[0].status, 'resolvido');
});

test('apos esgotar tentativas a conversa vai para humano e o responsavel e avisado', async () => {
  const ctx = setup({ respond: async () => { throw new Error('Servico fora do ar'); } });
  await assert.rejects(ctx.attendance.handleIncoming({ phone: '5531999990000', name: 'Ana', text: 'Oi' }));

  await ctx.aiRecovery.processOnce();
  await ctx.aiRecovery.processOnce();
  const item = ctx.store.list('aiRecovery')[0];
  assert.equal(item.status, 'falhou');

  const conversation = ctx.store.list('conversations')[0];
  assert.equal(conversation.aiPaused, true);
  assert.match(conversation.pauseReason, /IA indisponivel/);
  const note = ctx.conversations.messages(conversation.id).at(-1);
  assert.equal(note.direction, 'system');
  assert.ok(ctx.sent.some((msg) => msg.jid === '5531888880000@s.whatsapp.net'));
});

test('transferir pausa apenas a conversa, grava o motivo no historico e avisa a equipe', async () => {
  const { store, conversations, sent, attendance } = setup();
  const a = (await attendance.handleIncoming({ phone: '5531999990000', name: 'Ana', text: 'Oi' })).conversation;
  const b = (await attendance.handleIncoming({ phone: '5531977776666', name: 'Carlos', text: 'Oi' })).conversation;

  const updated = await attendance.transfer(a.id, 'Paciente com dor forte');
  assert.equal(updated.aiPaused, true);
  assert.equal(store.getById('conversations', b.id).aiPaused, false);

  const note = conversations.messages(a.id).at(-1);
  assert.equal(note.direction, 'system');
  assert.match(note.text, /dor forte/);
  const notice = sent.find((msg) => msg.jid === '5531888880000@s.whatsapp.net');
  assert.ok(notice);
  assert.match(notice.text, /Ana/);
  assert.match(notice.text, /dor forte/);
});

test('falha de envio no painel nao pausa a conversa', async () => {
  const { conversations, attendance, whatsapp } = setup();
  const conversation = conversations.recordIncoming({ phone: '5531999990000', text: 'Oi' }).conversation;
  whatsapp.sendText = async () => {
    throw Object.assign(new Error('O WhatsApp nao esta conectado. Conecte pelo QR Code.'), { status: 409 });
  };

  await assert.rejects(() => attendance.sendFromPanel(conversation.id, 'Oi Ana'), /nao esta conectado/);
  const current = conversations.getById(conversation.id);
  assert.equal(current.aiPaused, false, 'a IA continua ativa porque nada foi enviado');
  assert.equal(conversations.messages(conversation.id).at(-1).direction, 'in');
});

test('resposta do painel envia pelo WhatsApp e pausa a IA', async () => {
  const { store, conversations, sent, attendance } = setup();
  const conversation = conversations.recordIncoming({ phone: '5531999990000', text: 'Oi' }).conversation;

  const result = await attendance.sendFromPanel(conversation.id, 'Oi Ana, aqui e a recepcao.');
  assert.equal(result.message.direction, 'out');
  assert.equal(sent.at(-1).text, 'Oi Ana, aqui e a recepcao.');
  assert.equal(store.getById('conversations', conversation.id).aiPaused, true);
  assert.match(store.getById('conversations', conversation.id).pauseReason, /manual/);
});

test('mensagem enviada pelo celular da clinica entra no historico e pausa a IA', async () => {
  const { store, conversations, attendance } = setup();
  conversations.recordIncoming({ phone: '5531999990000', text: 'Oi' });
  await attendance.handleOwnMessage({
    phone: '5531999990000',
    jid: '5531999990000@s.whatsapp.net',
    text: 'Vou te ligar',
  });
  const conversation = store.list('conversations')[0];
  assert.equal(conversation.aiPaused, true);
  const last = conversations.messages(conversation.id).at(-1);
  assert.equal(last.direction, 'out');
  assert.equal(last.text, 'Vou te ligar');
});

test('status do atendimento informa WhatsApp, IA e fila', () => {
  const { attendance } = setup();
  const status = attendance.status();
  assert.equal(status.whatsapp.status, 'connected');
  assert.equal(status.ai.configured, true);
  assert.equal(status.recovery, 0);
});

test('com a IA desligada a mensagem fica no historico, a conversa vai para humano e nao ha resposta automatica', async () => {
  const ctx = setup();
  ctx.store.updateSettings({ aiEnabled: false });
  const result = await ctx.attendance.handleIncoming({ phone: '5531999990000', name: 'Ana', text: 'Oi' });
  assert.equal(result.skipped, 'ia_desligada');
  assert.equal(ctx.sent.length, 1, 'avisa o responsavel uma vez');
  const conversation = ctx.store.getById('conversations', result.conversation.id);
  assert.equal(conversation.aiPaused, true);
  assert.match(conversation.pauseReason, /desligada/);
  assert.equal(
    ctx.conversations.messages(result.conversation.id).filter((msg) => msg.direction === 'in').length,
    1,
  );
  assert.ok(ctx.notices.some((notice) => notice.type === 'ai_config'));
  assert.equal(ctx.aiRecovery.pending().length, 0, 'nao enfileira sem IA');
});

test('IA sem chave configurada pausa na hora, avisa o painel e nao enfileira', async () => {
  const ctx = setup({ providers: [] });
  const result = await ctx.attendance.handleIncoming({ phone: '5531999990000', name: 'Ana', text: 'Oi' });
  assert.equal(result.skipped, 'ia_config');
  assert.equal(ctx.aiRecovery.pending().length, 0);
  const conversation = ctx.store.getById('conversations', result.conversation.id);
  assert.equal(conversation.aiPaused, true);
  assert.match(conversation.pauseReason, /Nenhuma chave/);
  assert.ok(ctx.notices.some((notice) => notice.type === 'ai_config'));
  assert.ok(ctx.sent.some((msg) => msg.jid === '5531888880000@s.whatsapp.net'));
  assert.ok(
    ctx.conversations.messages(result.conversation.id).some((msg) => msg.direction === 'system'),
  );
});

test('chave invalida (401) transfere na hora e nao gasta tentativas da fila', async () => {
  const ctx = setup({
    respond: async () => {
      throw Object.assign(new Error('A chave da API do Groq esta invalida ou sem permissao.'), {
        provider: 'Groq',
        status: 401,
      });
    },
  });
  const result = await ctx.attendance.handleIncoming({ phone: '5531999990000', name: 'Ana', text: 'Oi' });
  assert.equal(result.skipped, 'ia_config');
  assert.equal(ctx.aiRecovery.pending().length, 0);
  const conversation = ctx.store.getById('conversations', result.conversation.id);
  assert.equal(conversation.aiPaused, true);
  assert.match(conversation.pauseReason, /invalida/);
});

test('aviso de configuracao aparece uma vez so por conversa', async () => {
  const ctx = setup({ providers: [] });
  const first = await ctx.attendance.handleIncoming({ phone: '5531999990000', name: 'Ana', text: 'Oi' });
  assert.equal(first.skipped, 'ia_config');
  const noticesBefore = ctx.notices.filter((notice) => notice.type === 'ai_config').length;
  const second = await ctx.attendance.handleIncoming({ phone: '5531999990000', name: 'Ana', text: 'Alo?' });
  assert.equal(second.skipped, 'pausada');
  assert.equal(ctx.notices.filter((notice) => notice.type === 'ai_config').length, noticesBefore);
});

test('midia sem legenda e gravada no historico com media preenchida', async () => {
  const ctx = setup();
  const result = await ctx.attendance.handleIncoming({
    phone: '5531999990000',
    name: 'Ana',
    text: '',
    media: { kind: 'image', mime: 'image/jpeg', file: 'midia/abc.jpg' },
  });
  const messages = ctx.conversations.messages(result.conversation.id);
  assert.ok(messages.length >= 1);
  assert.equal(messages[0].text, '');
  assert.equal(messages[0].media.kind, 'image');
  assert.match(result.conversation.lastMessageText, /midia/);
});

test('falha da IA em mensagem so com midia entra na fila sem quebrar', async () => {
  const ctx = setup({ respond: async () => { throw new Error('fora do ar'); } });
  await assert.rejects(
    ctx.attendance.handleIncoming({
      phone: '5531999990000',
      text: '',
      media: { kind: 'audio', mime: 'audio/ogg', file: 'midia/a.ogg' },
    }),
  );
  const pending = ctx.aiRecovery.pending();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].text, '[midia recebida]');
});
