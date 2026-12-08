import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import makeWASocket, {
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  DisconnectReason,
  Browsers,
  getContentType,
  downloadMediaMessage,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';

const logger = pino({ level: 'silent' });
const MAX_MEDIA_BYTES = 20 * 1024 * 1024;

function isLidJid(jid) {
  const domain = String(jid || '').split('@')[1] || '';
  return domain === 'lid' || domain === 'hosted.lid';
}

function jidUser(jid) {
  return String(jid || '').split('@')[0].split(':')[0];
}

function unwrapMessage(message) {
  let current = message;
  let guard = 0;
  while (current && guard < 5) {
    guard += 1;
    if (current.ephemeralMessage?.message) current = current.ephemeralMessage.message;
    else if (current.viewOnceMessage?.message) current = current.viewOnceMessage.message;
    else if (current.viewOnceMessageV2?.message) current = current.viewOnceMessageV2.message;
    else if (current.viewOnceMessageV2Extension?.message) current = current.viewOnceMessageV2Extension.message;
    else if (current.documentWithCaptionMessage?.message) current = current.documentWithCaptionMessage.message;
    else break;
  }
  return current;
}

function extractText(message) {
  const content = unwrapMessage(message);
  if (!content) return '';
  const type = getContentType(content);
  if (!type) return '';
  const value = content[type];
  switch (type) {
    case 'conversation':
      return value || '';
    case 'extendedTextMessage':
      return value?.text || '';
    case 'imageMessage':
      return value?.caption || '[O paciente enviou uma imagem]';
    case 'videoMessage':
      return value?.caption || '[O paciente enviou um video]';
    case 'documentMessage':
    case 'documentWithCaptionMessage':
      return value?.caption || `[O paciente enviou um documento${value?.fileName ? `: ${value.fileName}` : ''}]`;
    case 'audioMessage':
      return '[O paciente enviou um audio]';
    case 'stickerMessage':
      return '[O paciente enviou uma figurinha]';
    case 'locationMessage':
      return '[O paciente enviou a localizacao dele]';
    case 'contactMessage':
    case 'contactsArrayMessage':
      return '[O paciente enviou um contato]';
    case 'buttonsResponseMessage':
      return value?.selectedDisplayText || '';
    case 'listResponseMessage':
      return value?.title || value?.singleSelectReply?.selectedRowId || '';
    default:
      return '';
  }
}

function mediaInfo(message) {
  const content = unwrapMessage(message);
  if (!content) return null;
  const type = getContentType(content);
  const value = content[type];
  if (type === 'imageMessage') return { kind: 'image', mime: value?.mimetype || 'image/jpeg', name: 'imagem' };
  if (type === 'audioMessage') {
    return { kind: 'audio', mime: value?.mimetype || 'audio/ogg', name: value?.ptt ? 'mensagem de voz' : 'audio' };
  }
  if (type === 'documentMessage') {
    return { kind: 'document', mime: value?.mimetype || 'application/octet-stream', name: value?.fileName || 'documento' };
  }
  return null;
}

function extensionFor(mime = '') {
  if (/jpe?g/.test(mime)) return '.jpg';
  if (/png/.test(mime)) return '.png';
  if (/webp/.test(mime)) return '.webp';
  if (/ogg/.test(mime)) return '.ogg';
  if (/mp4/.test(mime)) return '.mp4';
  if (/pdf/.test(mime)) return '.pdf';
  return '.bin';
}

/** Servico de conexao do WhatsApp (Baileys) com QR, reconexao e midia. */
export class WhatsAppService extends EventEmitter {
  constructor({ authDir, getSettings, mediaDir }) {
    super();
    this.authDir = authDir;
    this.mediaDir = mediaDir;
    this.getSettings = getSettings;
    this.sock = null;
    this.status = 'disconnected';
    this.qrDataUrl = null;
    this.me = null;
    this.error = null;
    this.shouldRun = false;
    this.starting = false;
    this.attempts = 0;
    this.reconnectTimer = null;
    this.seen = new Set();
    this.sentIds = new Set();
    this.lidCache = new Map();
  }

  getStatus() {
    return { status: this.status, qr: this.qrDataUrl, me: this.me, error: this.error };
  }

  setStatus(status, error = null) {
    this.status = status;
    this.error = error;
    if (status !== 'qr') this.qrDataUrl = null;
    this.emit('status', this.getStatus());
  }

  trackSent(sent) {
    const id = sent?.key?.id;
    if (!id) return;
    this.sentIds.add(id);
    if (this.sentIds.size > 800) this.sentIds.delete(this.sentIds.values().next().value);
  }

  resolveLidPhone(jid) {
    const user = jidUser(jid);
    if (!isLidJid(jid) || !/^\d+$/.test(user)) return '';
    if (this.lidCache.has(user)) return this.lidCache.get(user);
    let phone = '';
    try {
      const file = path.join(this.authDir, `lid-mapping-${user}_reverse.json`);
      if (fs.existsSync(file)) {
        const mapped = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (typeof mapped === 'string' && /^\d{8,15}$/.test(mapped)) phone = mapped;
      }
    } catch {
      /* sem mapeamento em disco */
    }
    this.lidCache.set(user, phone);
    return phone;
  }

  phoneFromJid(jid) {
    const raw = jidUser(jid);
    return isLidJid(jid) ? this.resolveLidPhone(jid) || raw : raw;
  }

  async resolvePhone(jid) {
    const fallback = this.phoneFromJid(jid);
    if (!isLidJid(jid)) return fallback;
    try {
      const mapped = await this.sock?.signalRepository?.lidMapping?.getPNForLID(jid);
      const pn = this.phoneFromJid(mapped?.pn);
      if (/^\d{8,15}$/.test(pn)) return pn;
    } catch {
      /* usa o mapa em disco */
    }
    return fallback;
  }

  scheduleReconnect() {
    if (!this.shouldRun) return;
    const delay = Math.min(30_000, 2_000 * 2 ** Math.min(this.attempts, 4));
    this.attempts += 1;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      if (this.shouldRun) this.createSocket();
    }, delay);
    console.log(`[WhatsApp] Reconectando em ${Math.round(delay / 1000)}s...`);
  }

  async connect() {
    this.shouldRun = true;
    this.error = null;
    if (this.starting) return this.getStatus();
    if (this.sock && ['connected', 'qr', 'connecting'].includes(this.status)) return this.getStatus();
    await this.createSocket();
    return this.getStatus();
  }

  async createSocket() {
    if (this.starting) return;
    this.starting = true;
    this.setStatus('connecting');
    try {
      fs.mkdirSync(this.authDir, { recursive: true });
      const { state, saveCreds } = await useMultiFileAuthState(this.authDir);

      let version;
      try {
        version = (await fetchLatestBaileysVersion()).version;
      } catch {
        version = undefined;
      }

      const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: state,
        logger,
        browser: Browsers.ubuntu('Chrome'),
        markOnlineOnConnect: true,
        syncFullHistory: false,
        generateHighQualityLinkPreview: false,
        emitOwnEvents: false,
        getMessage: async () => undefined,
      });
      this.sock = sock;

      sock.ev.on('creds.update', saveCreds);
      sock.ev.on('connection.update', (update) => {
        this.handleConnectionUpdate(update).catch((error) =>
          console.error('[WhatsApp] Erro no update de conexao:', error.message),
        );
      });
      sock.ev.on('messages.upsert', ({ messages, type }) => {
        if (type !== 'notify' && type !== 'append') return;
        const backlog = type === 'append';
        for (const message of messages) {
          this.handleIncoming(message, backlog).catch((error) =>
            console.error('[WhatsApp] Erro ao processar mensagem:', error.message),
          );
        }
      });
    } catch (error) {
      console.error('[WhatsApp] Falha ao criar conexao:', error.message);
      this.sock = null;
      this.setStatus('disconnected', error.message);
      this.scheduleReconnect();
    } finally {
      this.starting = false;
    }
  }

  async handleConnectionUpdate(update) {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      try {
        this.qrDataUrl = await QRCode.toDataURL(qr, {
          width: 340,
          margin: 1,
          errorCorrectionLevel: 'M',
          color: { dark: '#0b1220', light: '#ffffff' },
        });
        this.status = 'qr';
        this.emit('qr', this.qrDataUrl);
        this.emit('status', this.getStatus());
      } catch (error) {
        console.error('[WhatsApp] Erro ao gerar QR:', error.message);
      }
    }

    if (connection === 'open') {
      this.attempts = 0;
      this.qrDataUrl = null;
      this.status = 'connected';
      const id = this.sock?.user?.id || '';
      this.me = {
        id,
        number: this.phoneFromJid(id),
        name: this.sock?.user?.name || '',
      };
      this.emit('status', this.getStatus());
      console.log(`[WhatsApp] Conectado como ${this.me.name || this.me.number}`);
      try {
        await this.sock?.sendPresenceUpdate('available');
      } catch {
        /* presenca opcional */
      }
    }

    if (connection === 'close') {
      const statusCode =
        lastDisconnect?.error?.output?.statusCode ||
        lastDisconnect?.error?.data?.statusCode ||
        lastDisconnect?.error?.statusCode;
      this.sock = null;

      if (!this.shouldRun) {
        this.setStatus('disconnected');
        return;
      }
      if (statusCode === DisconnectReason.loggedOut) {
        this.shouldRun = false;
        this.me = null;
        this.setStatus(
          'disconnected',
          'A sessao foi encerrada no celular. Clique em "Conectar" e escaneie o QR Code novamente.',
        );
        return;
      }
      console.log(`[WhatsApp] Conexao fechada (codigo ${statusCode ?? 'desconhecido'}).`);
      this.setStatus('connecting');
      this.scheduleReconnect();
    }
  }

  saveMedia(buffer, info) {
    if (!this.mediaDir) return null;
    fs.mkdirSync(this.mediaDir, { recursive: true });
    const name = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${extensionFor(info.mime)}`;
    const target = path.join(this.mediaDir, name);
    fs.writeFileSync(target, buffer);
    return { kind: info.kind, mime: info.mime, name: info.name, file: name };
  }

  async handleIncoming(message, backlog = false) {
    const jid = message.key?.remoteJid;
    if (!jid) return;
    const settings = this.getSettings();
    if (!jid.endsWith('@s.whatsapp.net') && !isLidJid(jid)) {
      if (jid.endsWith('@g.us') && !settings.replyGroups) return;
      if (jid.endsWith('@broadcast') || jid.endsWith('@newsletter') || jid === 'status@broadcast') return;
    }

    const messageId = message.key?.id;
    if (messageId) {
      if (this.seen.has(messageId)) return;
      this.seen.add(messageId);
      if (this.seen.size > 800) this.seen.delete(this.seen.values().next().value);
    }

    const phone = await this.resolvePhone(jid);
    const at = message.messageTimestamp ? Number(message.messageTimestamp) * 1000 : Date.now();

    if (message.key?.fromMe) {
      if (messageId && this.sentIds.delete(messageId)) return;
      const ownText = extractText(message.message).trim();
      if (!ownText) return;
      this.emit('own-message', { jid, phone, text: ownText, at, messageId, backlog });
      return;
    }

    const text = extractText(message.message).trim();
    if (!text) return;

    let media = null;
    const info = mediaInfo(message.message);
    if (info) {
      try {
        const buffer = await downloadMediaMessage(
          message,
          'buffer',
          {},
          { logger, reuploadRequest: this.sock?.updateMediaMessage },
        );
        if (buffer.length <= MAX_MEDIA_BYTES) media = this.saveMedia(buffer, info);
      } catch (error) {
        console.error('[WhatsApp] Falha ao baixar midia:', error.message);
      }
    }

    this.emit(backlog ? 'backlog' : 'message', {
      jid,
      phone,
      name: message.pushName || phone,
      text,
      media,
      at,
      messageId,
    });
  }

  async markRead(keys) {
    if (!this.sock || this.status !== 'connected') return;
    const list = (Array.isArray(keys) ? keys : [keys]).filter((key) => key && key.id && key.remoteJid);
    if (!list.length) return;
    try {
      await this.sock.readMessages(list);
    } catch {
      /* recibo opcional */
    }
  }

  async sendText(jid, text) {
    if (!this.sock || this.status !== 'connected') {
      throw Object.assign(new Error('O WhatsApp nao esta conectado. Conecte pelo QR Code.'), { status: 409 });
    }
    try {
      await this.sock.sendPresenceUpdate('composing', jid);
    } catch {
      /* presenca opcional */
    }
    try {
      const sent = await this.sock.sendMessage(jid, { text });
      this.trackSent(sent);
      return sent;
    } finally {
      try {
        await this.sock.sendPresenceUpdate('paused', jid);
      } catch {
        /* presenca opcional */
      }
    }
  }

  async disconnect() {
    this.shouldRun = false;
    clearTimeout(this.reconnectTimer);
    this.attempts = 0;
    try {
      this.sock?.end(undefined);
    } catch {
      /* ignora */
    }
    this.sock = null;
    this.qrDataUrl = null;
    this.setStatus('disconnected');
  }

  async logout() {
    this.shouldRun = false;
    clearTimeout(this.reconnectTimer);
    this.attempts = 0;
    try {
      await this.sock?.logout();
    } catch {
      /* ignora */
    }
    try {
      this.sock?.end(undefined);
    } catch {
      /* ignora */
    }
    this.sock = null;
    this.me = null;
    this.qrDataUrl = null;
    try {
      fs.rmSync(this.authDir, { recursive: true, force: true });
      fs.mkdirSync(this.authDir, { recursive: true });
    } catch (error) {
      console.error('[WhatsApp] Nao foi possivel limpar a sessao:', error.message);
    }
    this.setStatus('disconnected');
  }
}
