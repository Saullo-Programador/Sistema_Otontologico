import { ValidationError } from '../schema.js';

function digits(value) {
  return String(value ?? '').replace(/\D/g, '').slice(0, 15);
}

function preview(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 160);
}

/**
 * Conversas e mensagens do WhatsApp.
 * O telefone e a chave de vinculo com o paciente (varias conversas do mesmo
 * numero caem na mesma thread).
 */
export function createConversations({ store, onChange = () => {} }) {
  function list({ q = '', limit = 100 } = {}) {
    const term = String(q || '').trim().toLowerCase();
    const items = store
      .list('conversations')
      .map((conversation) => {
        const patient = conversation.patientId ? store.getById('patients', conversation.patientId) : null;
        return { ...conversation, patientName: patient?.name || conversation.name || '' };
      })
      .filter((conversation) => {
        if (!term) return true;
        return (
          conversation.phone.includes(term) ||
          String(conversation.name || '').toLowerCase().includes(term) ||
          String(conversation.patientName || '').toLowerCase().includes(term)
        );
      })
      .sort((a, b) => Date.parse(b.lastMessageAt || b.updatedAt) - Date.parse(a.lastMessageAt || a.updatedAt));
    return items.slice(0, Math.min(Math.max(Number(limit) || 100, 1), 500));
  }

  function getById(id) {
    return store.getById('conversations', id);
  }

  function getByPhone(phone) {
    const target = digits(phone);
    if (!target) return null;
    return store.findOne('conversations', (item) => item.phone === target);
  }

  function ensureForPhone({ phone, jid = '', name = '' }) {
    const target = digits(phone);
    if (!target) throw new ValidationError('Telefone invalido na conversa.', 'phone');
    const existing = getByPhone(target);
    if (existing) {
      const patch = {};
      if (jid && jid !== existing.jid) patch.jid = jid;
      if (name && name !== existing.name) patch.name = String(name).slice(0, 120);
      if (Object.keys(patch).length) {
        return store.update('conversations', existing.id, patch, { actor: 'sistema' }) || existing;
      }
      return existing;
    }
    return store.create('conversations', { phone: target, jid, name: String(name || '').slice(0, 120) }, { actor: 'sistema' });
  }

  /**
   * Garante que a conversa tenha uma ficha de paciente pelo telefone.
   * Nunca duplica: procura pelo telefone antes de criar e apenas vincula.
   */
  function ensurePatient(conversation, name = '') {
    if (!conversation) return conversation;
    let patient = conversation.patientId ? store.getById('patients', conversation.patientId) : null;
    if (!patient) {
      patient = store.findOne('patients', (item) => item.phone === conversation.phone);
    }
    if (!patient) {
      try {
        patient = store.create(
          'patients',
          { name: String(name || conversation.phone).slice(0, 120), phone: conversation.phone },
          { actor: 'sistema' },
        );
      } catch {
        return conversation;
      }
    } else if (name && (!patient.name || patient.name === patient.phone)) {
      patient = store.update('patients', patient.id, { name: String(name).slice(0, 120) }, { actor: 'sistema' }) || patient;
    }
    if (patient && conversation.patientId !== patient.id) {
      const updated = store.update(
        'conversations',
        conversation.id,
        { patientId: patient.id },
        { actor: 'sistema' },
      );
      return updated || { ...conversation, patientId: patient.id };
    }
    return conversation;
  }

  /** Nota interna no historico (transferencia, pausa). Nao e enviada ao paciente. */
  function addNote(conversationId, text) {
    const conversation = getById(conversationId);
    if (!conversation) return null;
    const note = store.create(
      'messages',
      {
        conversationId,
        phone: conversation.phone,
        direction: 'system',
        text: String(text || '').slice(0, 2000),
        at: new Date().toISOString(),
      },
      { actor: 'painel' },
    );
    onChange({ type: 'note', conversation, message: note });
    return note;
  }

  function recordIncoming({ phone, jid, name, text, media, at, messageId = '' }) {
    let conversation = ensureForPhone({ phone, jid, name });
    conversation = ensurePatient(conversation, name);
    if (messageId) {
      const existing = store.findOne(
        'messages',
        (item) => item.conversationId === conversation.id && item.externalId === messageId,
      );
      if (existing) {
        // Reenvio do WhatsApp depois de reconectar: nao duplica o historico.
        return { conversation, message: existing, duplicate: true };
      }
    }
    const timestamp = at ? new Date(at).toISOString() : new Date().toISOString();
    const message = store.create(
      'messages',
      {
        conversationId: conversation.id,
        phone: conversation.phone,
        direction: 'in',
        text: String(text || '').slice(0, 8000),
        media: media || null,
        externalId: messageId,
        at: timestamp,
      },
      { actor: 'sistema' },
    );
    const updated =
      store.update(
        'conversations',
        conversation.id,
        {
          lastMessageAt: timestamp,
          lastMessageText: preview(text || (media ? '[midia]' : '')),
          unread: Number(conversation.unread || 0) + 1,
        },
        { actor: 'sistema' },
      ) || conversation;
    onChange({ type: 'message', conversation: updated, message });
    return { conversation: updated, message };
  }

  function recordOutgoing({ conversation, text, media = null, at }) {
    const timestamp = at ? new Date(at).toISOString() : new Date().toISOString();
    const message = store.create(
      'messages',
      {
        conversationId: conversation.id,
        phone: conversation.phone,
        direction: 'out',
        text: String(text || '').slice(0, 8000),
        media,
        at: timestamp,
      },
      { actor: 'painel' },
    );
    const updated =
      store.update(
        'conversations',
        conversation.id,
        {
          lastMessageAt: timestamp,
          lastMessageText: preview(text || (media ? '[midia]' : '')),
          unread: 0,
        },
        { actor: 'painel' },
      ) || conversation;
    onChange({ type: 'message', conversation: updated, message });
    return { conversation: updated, message };
  }

  function messages(conversationId, { limit = 200 } = {}) {
    return store
      .list('messages')
      .filter((item) => item.conversationId === conversationId)
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
      .slice(-Math.min(Math.max(Number(limit) || 200, 1), 1000));
  }

  function history(conversationId, limit = 30) {
    return messages(conversationId, { limit })
      .filter((item) => item.direction === 'in' || item.direction === 'out')
      .map((item) => ({
        direction: item.direction,
        text: item.text,
      }));
  }

  function markRead(conversationId) {
    const conversation = getById(conversationId);
    if (!conversation) return null;
    if (!conversation.unread) return conversation;
    const updated = store.update('conversations', conversationId, { unread: 0 }, { actor: 'painel' });
    onChange({ type: 'conversation', conversation: updated });
    return updated;
  }

  function pause(conversationId, reason = '') {
    const updated = store.update(
      'conversations',
      conversationId,
      { aiPaused: true, pauseReason: String(reason || '').slice(0, 300) },
      { actor: 'painel' },
    );
    if (updated) onChange({ type: 'conversation', conversation: updated });
    return updated;
  }

  function resume(conversationId) {
    const updated = store.update(
      'conversations',
      conversationId,
      { aiPaused: false, pauseReason: '' },
      { actor: 'painel' },
    );
    if (updated) onChange({ type: 'conversation', conversation: updated });
    return updated;
  }

  function linkPatient(conversationId, patientId) {
    const updated = store.update('conversations', conversationId, { patientId }, { actor: 'painel' });
    if (updated) onChange({ type: 'conversation', conversation: updated });
    return updated;
  }

  function stats() {
    const items = store.list('conversations');
    return {
      conversations: items.length,
      unread: items.reduce((total, item) => total + Number(item.unread || 0), 0),
      waitingHuman: items.filter((item) => item.aiPaused).length,
    };
  }

  return {
    list,
    getById,
    getByPhone,
    ensureForPhone,
    ensurePatient,
    addNote,
    recordIncoming,
    recordOutgoing,
    messages,
    history,
    markRead,
    pause,
    resume,
    linkPatient,
    stats,
  };
}
