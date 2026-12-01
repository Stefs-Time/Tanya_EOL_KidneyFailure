'use strict';

const { escapeHtml: e } = require('../views/helpers');
const { formatRand } = require('../settings/schema');

function layout(settings, bodyHtml) {
  return `<!doctype html><html><body style="margin:0;padding:0;background:#fbf6ef;font-family:Georgia,'Times New Roman',serif;color:#2e2433">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fbf6ef;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;padding:32px">
<tr><td style="font-size:16px;line-height:1.6">${bodyHtml}</td></tr>
<tr><td style="padding-top:24px;border-top:1px solid #eee;font-size:13px;color:#6b5d70;font-family:Arial,sans-serif">${e(settings.author_name)} · ${e(settings.book_title)}</td></tr>
</table></td></tr></table></body></html>`;
}

const button = (href, label) =>
  `<p style="margin:24px 0"><a href="${e(href)}" style="background:#9a4855;color:#ffffff;padding:12px 22px;border-radius:999px;text-decoration:none;font-family:Arial,sans-serif;font-weight:bold;display:inline-block">${e(label)}</a></p>`;

function purchaseEmail({ settings, order, orderUrl }) {
  const first = order.name ? order.name.split(' ')[0] : '';
  const subject = `Your copy of ${settings.book_title}`;
  const expires = order.expires_at ? new Date(order.expires_at).toLocaleDateString('en-ZA', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Johannesburg' }) : '';
  const text = `${first ? `Hi ${first},` : 'Hi,'}

Thank you for buying ${settings.book_title}. Your purchase supports ${settings.author_name} directly.

Read it online or download it (PDF and EPUB) here:
${orderUrl}

Downloads work until ${expires} (${order.download_limit} allowed). Reading online from the same link doesn't use them up. Please keep it private.

Order: ${order.reference}
Amount: ${formatRand(order.amount_cents)}

If anything doesn't work, just reply to this email.

${settings.author_name}`;
  const html = layout(
    settings,
    `<p>${first ? `Hi ${e(first)},` : 'Hi,'}</p>
<p>Thank you for buying <em>${e(settings.book_title)}</em>. Your purchase supports ${e(settings.author_name)} directly.</p>
${button(orderUrl, 'Read or download your book')}
<p style="font-size:14px;color:#6b5d70;font-family:Arial,sans-serif">Downloads work until ${e(expires)} (${e(order.download_limit)} allowed). Reading online from the same link doesn’t use them up. Please keep it private.<br>
Order ${e(order.reference)} · ${e(formatRand(order.amount_cents))}</p>
<p>If anything doesn’t work, just reply to this email.</p>`,
  );
  return { subject, text, html };
}

function saleAlertEmail({ settings, order, adminUrl }) {
  const subject = `New sale: ${settings.book_title} (${formatRand(order.amount_cents)})`;
  const text = `A copy of ${settings.book_title} was just sold.

Buyer: ${order.name || '(no name)'} <${order.email}>
Amount: ${formatRand(order.amount_cents)} via ${order.gateway}${order.gateway_mode === 'test' ? ' (TEST payment)' : ''}
Order: ${order.reference}

${adminUrl}`;
  const html = layout(
    settings,
    `<p><strong>A copy of <em>${e(settings.book_title)}</em> was just sold.</strong></p>
<p>Buyer: ${e(order.name || '(no name)')} &lt;${e(order.email)}&gt;<br>Amount: ${e(formatRand(order.amount_cents))} via ${e(order.gateway)}${order.gateway_mode === 'test' ? ' <strong>(TEST payment)</strong>' : ''}<br>Order: ${e(order.reference)}</p>
${button(adminUrl, 'View the order')}`,
  );
  return { subject, text, html };
}

function bankDetailsText(s, order) {
  return [
    `Account holder: ${s.eft_account_holder}`,
    `Bank: ${s.eft_bank_name}`,
    `Account number: ${s.eft_account_number}`,
    `Branch code: ${s.eft_branch_code}`,
    `Account type: ${{ cheque: 'Cheque / current', savings: 'Savings', transmission: 'Transmission' }[s.eft_account_type] || s.eft_account_type}`,
    `Amount: ${formatRand(order.amount_cents)}`,
    `Reference: ${order.reference}`,
  ];
}

function eftInstructionsEmail({ settings, order, orderUrl }) {
  const first = order.name ? order.name.split(' ')[0] : '';
  const lines = bankDetailsText(settings, order);
  const subject = `Payment details for your order ${order.reference}`;
  const text = `${first ? `Hi ${first},` : 'Hi,'}

Thank you for ordering ${settings.book_title}. To complete your order, please make an EFT payment:

${lines.join('\n')}

Please use ${order.reference} as the payment reference, so we can match your payment.

${settings.eft_note}

Once the payment is confirmed, we'll email your download link. You can check your order at any time:
${orderUrl}

Please pay within ${settings.eft_days} days, otherwise the order is cancelled automatically.

${settings.author_name}`;
  const rows = lines.map((l) => { const [k, ...v] = l.split(': '); return `<tr><td style="padding:4px 12px 4px 0;color:#6b5d70">${e(k)}</td><td style="padding:4px 0"><strong>${e(v.join(': '))}</strong></td></tr>`; }).join('');
  const html = layout(
    settings,
    `<p>${first ? `Hi ${e(first)},` : 'Hi,'}</p>
<p>Thank you for ordering <em>${e(settings.book_title)}</em>. To complete your order, please make an EFT payment:</p>
<table role="presentation" style="font-family:Arial,sans-serif;font-size:15px;margin:16px 0">${rows}</table>
<p>Please use <strong>${e(order.reference)}</strong> as the payment reference, so we can match your payment.</p>
<p style="font-size:14px;color:#6b5d70;font-family:Arial,sans-serif">${e(settings.eft_note)}<br>Please pay within ${e(settings.eft_days)} days, otherwise the order is cancelled automatically.</p>
<p>Once the payment is confirmed, we’ll email your download link.</p>
${button(orderUrl, 'View your order')}`,
  );
  return { subject, text, html };
}

function eftOrderAlertEmail({ settings, order, adminUrl }) {
  const subject = `EFT order waiting for payment: ${order.reference} (${formatRand(order.amount_cents)})`;
  const text = `A new EFT order was placed for ${settings.book_title}.

Buyer: ${order.name || '(no name)'} <${order.email}>
Amount: ${formatRand(order.amount_cents)}
Reference to look for in your bank account: ${order.reference}

When the money reflects in your account (not just a "proof of payment"), approve the order here and the buyer gets their download link automatically:
${adminUrl}`;
  const html = layout(
    settings,
    `<p><strong>A new EFT order was placed for <em>${e(settings.book_title)}</em>.</strong></p>
<p>Buyer: ${e(order.name || '(no name)')} &lt;${e(order.email)}&gt;<br>Amount: ${e(formatRand(order.amount_cents))}<br>Reference to look for: <strong>${e(order.reference)}</strong></p>
<p style="font-size:14px;color:#6b5d70;font-family:Arial,sans-serif">Approve it only once the money has actually reflected in your bank account, not on a “proof of payment” alone.</p>
${button(adminUrl, 'Open the order')}`,
  );
  return { subject, text, html };
}

function passwordResetEmail({ settings, resetUrl }) {
  const subject = `Reset your back-office password`;
  const text = `Someone asked to reset the password for the ${settings.site_title} back office.

To choose a new password, open this link within 1 hour:
${resetUrl}

If this wasn't you, ignore this email. Your password won't change.`;
  const html = layout(
    settings,
    `<p>Someone asked to reset the password for the <strong>${e(settings.site_title)}</strong> back office.</p>
${button(resetUrl, 'Choose a new password')}
<p style="font-size:14px;color:#6b5d70;font-family:Arial,sans-serif">The link works for 1 hour. If this wasn’t you, ignore this email. Your password won’t change.</p>`,
  );
  return { subject, text, html };
}

function testEmail({ settings }) {
  return {
    subject: 'Test email from your website',
    text: `This is a test email from the ${settings.site_title} back office. If you're reading this, email is working.`,
    html: layout(settings, `<p>This is a test email from the <strong>${e(settings.site_title)}</strong> back office.</p><p>If you’re reading this, email is working. 🎉</p>`),
  };
}

module.exports = { purchaseEmail, saleAlertEmail, eftInstructionsEmail, eftOrderAlertEmail, passwordResetEmail, testEmail };
