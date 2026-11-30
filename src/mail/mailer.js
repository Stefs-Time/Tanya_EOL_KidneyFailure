'use strict';

const nodemailer = require('nodemailer');

/**
 * Sends email through the SMTP server configured in Back office → Email.
 * No third-party email service is involved: Nodemailer talks SMTP directly
 * to the configured server.
 */
function createMailer({ settings }) {
  async function config() {
    const s = await settings.getAll();
    const password = await settings.getSecret('smtp_password');
    if (!s.smtp_host || !s.mail_from_email) return null;
    return {
      transport: {
        host: s.smtp_host,
        port: Number(s.smtp_port),
        secure: s.smtp_security === 'tls', // TLS from the start (port 465)
        requireTLS: s.smtp_security === 'starttls', // insist on the STARTTLS upgrade
        ignoreTLS: s.smtp_security === 'none',
        auth: s.smtp_user ? { user: s.smtp_user, pass: password ?? '' } : undefined,
        connectionTimeout: 15_000,
        greetingTimeout: 10_000,
        socketTimeout: 30_000,
      },
      from: { name: s.mail_from_name, address: s.mail_from_email },
      replyTo: s.contact_email || undefined,
    };
  }

  return {
    async isConfigured() {
      return (await config()) !== null;
    },

    /** Sends one message. Throws with a readable message on failure. */
    async send({ to, subject, text, html }) {
      const cfg = await config();
      if (!cfg) throw new Error('The email server isn’t set up yet (Back office → Email).');
      const transporter = nodemailer.createTransport(cfg.transport);
      try {
        return await transporter.sendMail({ from: cfg.from, replyTo: cfg.replyTo, to, subject, text, html });
      } catch (err) {
        throw new Error(friendlySmtpError(err));
      } finally {
        transporter.close();
      }
    },
  };
}

function friendlySmtpError(err) {
  const code = err.code || '';
  if (code === 'EAUTH') return 'The mail server rejected the username or password.';
  if (code === 'ETIMEDOUT' || code === 'ESOCKET' || code === 'ECONNECTION' || code === 'ECONNREFUSED') {
    return `Couldn’t connect to the mail server (${code}). Check the host, port and security setting. On Railway, SMTP only works on the Pro plan.`;
  }
  if (code === 'EENVELOPE') return `The mail server refused the sender or recipient address: ${err.message}`;
  if (code === 'EDNS') return 'The mail server name couldn’t be found. Check the SMTP host.';
  return `Sending failed: ${err.message}`;
}

module.exports = { createMailer };
