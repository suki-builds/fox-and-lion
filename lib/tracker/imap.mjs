import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';

// The dedicated mailbox, read over IMAP (Gmail with an app password by
// default). Only unread mail from the last week is fetched, and nothing is
// ever deleted or moved: processed mail is just marked as read.

// A parsed message in the shape the intake wants.
export function toMessage(parsed, uid) {
  return {
    uid,
    messageId: parsed.messageId || null,
    from: parsed.from?.value?.[0]?.address || '',
    subject: parsed.subject || '',
    date: parsed.date ? parsed.date.toISOString() : null,
    text: parsed.text || '',
    html: typeof parsed.html === 'string' ? parsed.html : '',
    authResults: parsed.headers?.get('authentication-results') || '',
  };
}

export function createImapMailbox({ host = 'imap.gmail.com', port = 993, user, password, sinceDays = 7 } = {}) {
  if (!user || !password) throw new Error('TRACKER_INBOX_ADDRESS and TRACKER_INBOX_APP_PASSWORD must be set');
  const client = new ImapFlow({ host, port, secure: true, auth: { user, pass: password }, logger: false });
  let lock = null;

  const open = async () => {
    if (lock) return;
    await client.connect();
    lock = await client.getMailboxLock('INBOX');
  };

  return {
    async fetchUnseen(limit) {
      await open();
      const since = new Date(Date.now() - sinceDays * 86_400_000);
      const uids = (await client.search({ seen: false, since })) || [];
      const messages = [];
      for (const uid of uids.slice(0, limit)) {
        const raw = await client.fetchOne(uid, { source: true }, { uid: true });
        if (raw?.source) messages.push(toMessage(await simpleParser(raw.source), uid));
      }
      return messages;
    },
    async markSeen(uids) {
      await open();
      await client.messageFlagsAdd(uids, ['\\Seen'], { uid: true });
    },
    async close() {
      try { lock?.release(); await client.logout(); } catch {}
    },
  };
}

export function inboxFromEnv(env = process.env) {
  return createImapMailbox({
    host: env.TRACKER_INBOX_HOST || undefined,
    user: env.TRACKER_INBOX_ADDRESS,
    password: env.TRACKER_INBOX_APP_PASSWORD,
  });
}
