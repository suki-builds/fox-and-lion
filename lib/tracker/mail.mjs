import nodemailer from 'nodemailer';

// Sends the tracker's emails over SMTP (Gmail with an app password by
// default, the same pattern the Digest uses). Env, read by the routes:
//   TRACKER_SMTP_USER, TRACKER_SMTP_PASSWORD   the sending account
//   TRACKER_MAIL_TO                            where emails go (default: the sender)
//   TRACKER_SMTP_HOST (smtp.gmail.com), TRACKER_SMTP_PORT (465), TRACKER_MAIL_FROM (the user)

export function createMailer({ host = 'smtp.gmail.com', port = 465, user, password, from, to, transport } = {}) {
  if (!transport && (!user || !password)) throw new Error('TRACKER_SMTP_USER and TRACKER_SMTP_PASSWORD must be set');
  const sender = transport || nodemailer.createTransport({ host, port, secure: Number(port) === 465, auth: { user, pass: password } });
  return {
    to: to || user,
    async send({ subject, html, text }) {
      await sender.sendMail({ from: from || user, to: to || user, subject, html, text });
    },
  };
}

// Everything that goes into an email comes from web pages via the model, so
// it is always escaped.
export const escapeHtml = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Only http(s) links are ever put in an email.
export const safeUrl = (url) => (/^https?:\/\//i.test(String(url || '')) ? String(url) : null);

// The mailer the scheduled routes use, from the environment.
export function mailerFromEnv(env = process.env) {
  return createMailer({
    host: env.TRACKER_SMTP_HOST || undefined,
    port: env.TRACKER_SMTP_PORT ? Number(env.TRACKER_SMTP_PORT) : undefined,
    user: env.TRACKER_SMTP_USER,
    password: env.TRACKER_SMTP_PASSWORD,
    from: env.TRACKER_MAIL_FROM || undefined,
    to: env.TRACKER_MAIL_TO || undefined,
  });
}
