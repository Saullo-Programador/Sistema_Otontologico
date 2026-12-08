import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createStore } from '../src/store.js';
import { createConversations } from '../src/services/conversations.js';

function setup() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-conv-'));
  const store = createStore({ dataDir });
  const events = [];
  const conversations = createConversations({ store, onChange: (event) => events.push(event) });
  return { store, conversations, events };
}

test('mensagem recebida cria conversa, mensagem e ficha do paciente pelo telefone', () => {
  const { store, conversations, events } = setup();
  const result = conversations.recordIncoming({
    phone: '5531999990000',
    jid: '5531999990000@s.whatsapp.net',
    name: 'Ana Souza',
    text: 'Ola, queria marcar uma limpeza',
  });

  assert.equal(result.conversation.phone, '5531999990000');
  assert.equal(result.conversation.name, 'Ana Souza');
  assert.equal(result.conversation.unread, 1);
  assert.ok(result.conversation.patientId);
  const patient = store.getById('patients', result.conversation.patientId);
  assert.equal(patient.name, 'Ana Souza');
  assert.equal(patient.phone, '5531999990000');
  assert.equal(store.list('patients').length, 1);

  const messages = conversations.messages(result.conversation.id);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].direction, 'in');
  assert.equal(messages[0].text, 'Ola, queria marcar uma limpeza');
  assert.ok(events.some((event) => event.type === 'message'));
});

test('segunda mensagem reutiliza a mesma conversa e a mesma ficha (sem duplicar)', () => {
  const { store, conversations } = setup();
  conversations.recordIncoming({ phone: '5531999990000', name: 'Ana', text: 'Oi' });
  const second = conversations.recordIncoming({ phone: '5531999990000', name: 'Ana Souza', text: 'Tudo bem?' });

  assert.equal(store.list('conversations').length, 1);
  assert.equal(store.list('patients').length, 1);
  assert.equal(second.conversation.unread, 2);
  assert.equal(conversations.messages(second.conversation.id).length, 2);
});

test('paciente ja cadastrado por outro canal e vinculado sem duplicar', () => {
  const { store, conversations } = setup();
  const patient = store.create('patients', { name: 'Bruno Lima', phone: '5531988887777' });
  const result = conversations.recordIncoming({
    phone: '5531988887777',
    name: 'Bruno',
    text: 'Preciso remarcar',
  });
  assert.equal(result.conversation.patientId, patient.id);
  assert.equal(store.list('patients').length, 1);
  assert.equal(store.getById('patients', patient.id).name, 'Bruno Lima', 'nao sobrescreve o nome cadastrado');
});

test('resposta do painel zera o nao lido e entra como saida', () => {
  const { conversations } = setup();
  const { conversation } = conversations.recordIncoming({ phone: '5531999990000', text: 'Oi' });
  const sent = conversations.recordOutgoing({ conversation, text: 'Ola, como posso ajudar?' });
  assert.equal(sent.conversation.unread, 0);
  const messages = conversations.messages(conversation.id);
  assert.equal(messages.at(-1).direction, 'out');
});

test('busca por nome, telefone e paciente vinculado', () => {
  const { conversations } = setup();
  conversations.recordIncoming({ phone: '5531999990000', name: 'Ana Souza', text: 'Oi' });
  conversations.recordIncoming({ phone: '5531977776666', name: 'Carlos', text: 'Oi' });
  assert.equal(conversations.list({ q: 'ana' }).length, 1);
  assert.equal(conversations.list({ q: '9777' }).length, 1);
  assert.equal(conversations.list({ q: 'souza' }).length, 1);
  assert.equal(conversations.list({ q: '' }).length, 2);
});

test('externalId e persistido e a mesma mensagem nao duplica depois de reconectar', () => {
  const { store, conversations } = setup();
  const first = conversations.recordIncoming({
    phone: '5531999990000',
    name: 'Ana',
    text: 'Oi',
    messageId: 'ABC123',
  });
  assert.equal(first.message.externalId, 'ABC123');
  assert.equal(store.list('messages')[0].externalId, 'ABC123');

  const again = conversations.recordIncoming({
    phone: '5531999990000',
    name: 'Ana',
    text: 'Oi',
    messageId: 'ABC123',
  });
  assert.equal(again.duplicate, true);
  assert.equal(again.message.id, first.message.id);
  assert.equal(conversations.messages(first.conversation.id).length, 1);
  assert.equal(conversations.getById(first.conversation.id).unread, 1);
});

test('mesmo externalId em conversas diferentes nao bloqueia a outra conversa', () => {
  const { conversations } = setup();
  conversations.recordIncoming({ phone: '5531999990000', text: 'Oi', messageId: 'XYZ' });
  const other = conversations.recordIncoming({ phone: '5531977776666', text: 'Oi', messageId: 'XYZ' });
  assert.notEqual(other.duplicate, true);
  assert.equal(conversations.messages(other.conversation.id).length, 1);
});

test('pausar e devolver afetam somente uma conversa', () => {
  const { store, conversations } = setup();
  const a = conversations.recordIncoming({ phone: '5531999990000', text: 'Oi' }).conversation;
  const b = conversations.recordIncoming({ phone: '5531977776666', text: 'Oi' }).conversation;

  conversations.pause(a.id, 'Paciente pediu humano');
  assert.equal(store.getById('conversations', a.id).aiPaused, true);
  assert.equal(store.getById('conversations', a.id).pauseReason, 'Paciente pediu humano');
  assert.equal(store.getById('conversations', b.id).aiPaused, false);

  conversations.resume(a.id);
  assert.equal(store.getById('conversations', a.id).aiPaused, false);
});

test('nota interna fica no historico e nao entra no contexto da IA', () => {
  const { conversations } = setup();
  const { conversation } = conversations.recordIncoming({ phone: '5531999990000', text: 'Oi' });
  conversations.addNote(conversation.id, 'Transferido para atendimento humano: dor forte');
  const messages = conversations.messages(conversation.id);
  assert.equal(messages.at(-1).direction, 'system');
  assert.match(messages.at(-1).text, /dor forte/);
  const history = conversations.history(conversation.id);
  assert.ok(history.every((item) => item.direction === 'in' || item.direction === 'out'));
});

test('estatisticas contam conversas, nao lidas e fila humana', () => {
  const { conversations } = setup();
  conversations.recordIncoming({ phone: '5531999990000', text: 'Oi' });
  const b = conversations.recordIncoming({ phone: '5531977776666', text: 'Oi' }).conversation;
  conversations.pause(b.id, 'humano');
  const stats = conversations.stats();
  assert.equal(stats.conversations, 2);
  assert.equal(stats.unread, 2);
  assert.equal(stats.waitingHuman, 1);
});
