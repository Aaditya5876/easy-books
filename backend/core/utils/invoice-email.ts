// A saved sales bill as an email to the customer: the company's letterhead,
// the lines and totals, what is received and what is still due. Every value
// typed by a user is escaped, so a bill can't put its own HTML in the email.

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const n = (v: unknown) => Number(v ?? 0) || 0;
const round2 = (x: number) => Math.round(x * 100) / 100;
const money = (v: unknown) => `NPR ${n(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d: unknown) => (d ? new Date(d as string).toISOString().slice(0, 10) : '');

export const EMAIL_RE = /^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+$/;

// Same as the Sales page: total − returns − paid − TDS still to be kept back.
export function billDueOf(b: { totalAmount: unknown; returnedAmount?: unknown; paidAmount?: unknown; tdsAmount?: unknown; tdsWithheld?: unknown }) {
  const tdsLeft = Math.max(0, round2(n(b.tdsAmount) - n(b.tdsWithheld)));
  return Math.max(0, round2(n(b.totalAmount) - n(b.returnedAmount) - n(b.paidAmount) - tdsLeft));
}

export function invoiceEmail(bill: any, company: any, note?: string) {
  const due = billDueOf(bill);
  const title = bill.isVat ? 'Tax Invoice' : 'Invoice';
  const labor = Array.isArray(bill.laborItems) ? bill.laborItems : [];
  const rows = [
    ...(bill.items || []).map((it: any) => `<tr>
      <td style="padding:6px 8px;border-bottom:1px solid #eee">${esc(it.description)}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">${n(it.quantity)} ${esc(it.unit || '')}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">${money(it.unitPrice)}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">${money(it.lineTotal)}</td></tr>`),
    ...labor.filter((l: any) => n(l?.amount) > 0).map((l: any) => `<tr>
      <td style="padding:6px 8px;border-bottom:1px solid #eee" colspan="3">${esc(l.description)}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">${money(l.amount)}</td></tr>`),
  ].join('');
  const line = (label: string, value: string, bold = false) =>
    `<tr><td style="padding:4px 8px;text-align:right${bold ? ';font-weight:bold' : ''}">${label}</td><td style="padding:4px 8px;text-align:right;white-space:nowrap${bold ? ';font-weight:bold' : ''}">${value}</td></tr>`;
  const totals = [
    line('Subtotal', money(bill.subtotal)),
    n(bill.discountTotal) > 0 ? line('Discount', `− ${money(bill.discountTotal)}`) : '',
    bill.isVat ? line('VAT (13%)', money(bill.vatAmount)) : '',
    line('Total', money(bill.totalAmount), true),
    n(bill.returnedAmount) > 0 ? line('Returned', `− ${money(bill.returnedAmount)}`) : '',
    n(bill.paidAmount) > 0 ? line('Received', `− ${money(bill.paidAmount)}`) : '',
    n(bill.tdsAmount) > 0 ? line(`TDS kept back by you (${n(bill.tdsRate)}%)`, money(bill.tdsAmount)) : '',
    line('Amount due', money(due), true),
  ].join('');
  const contact = [company?.address, company?.phone, company?.email].filter(Boolean).map(esc).join(' · ');

  const html = `<!DOCTYPE html><html><body style="margin:0;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#222">
<div style="max-width:680px;margin:24px auto;background:#fff;border-radius:8px;overflow:hidden;border:1px solid #e5e7eb">
  <div style="padding:20px 24px;border-bottom:3px solid #0e7490">
    <div style="font-size:20px;font-weight:bold">${esc(company?.name)}</div>
    ${contact ? `<div style="font-size:12px;color:#555;margin-top:4px">${contact}</div>` : ''}
    ${company?.panVat ? `<div style="font-size:12px;color:#555">PAN/VAT: ${esc(company.panVat)}</div>` : ''}
  </div>
  <div style="padding:20px 24px">
    ${note ? `<p style="margin:0 0 16px;white-space:pre-line">${esc(note)}</p>` : ''}
    <div style="font-size:18px;font-weight:bold;margin-bottom:8px">${title} ${esc(bill.invoiceNumber)}</div>
    <table style="width:100%;font-size:13px;margin-bottom:16px"><tr>
      <td style="vertical-align:top"><b>Bill to:</b> ${esc(bill.clientName)}${bill.clientAddress ? `<br>${esc(bill.clientAddress)}` : ''}${bill.clientPanVat ? `<br>PAN/VAT: ${esc(bill.clientPanVat)}` : ''}</td>
      <td style="vertical-align:top;text-align:right">Date: ${day(bill.dateAd)}${bill.dateBs ? ` (${esc(bill.dateBs)} BS)` : ''}${bill.dueDate ? `<br>Due: ${day(bill.dueDate)}` : ''}</td>
    </tr></table>
    <table style="width:100%;border-collapse:collapse;font-size:13px">
      <tr style="background:#f1f5f9"><th style="padding:6px 8px;text-align:left">Item</th><th style="padding:6px 8px;text-align:right">Qty</th><th style="padding:6px 8px;text-align:right">Rate</th><th style="padding:6px 8px;text-align:right">Amount</th></tr>
      ${rows}
    </table>
    <table style="margin-left:auto;margin-top:12px;font-size:13px">${totals}</table>
  </div>
  <div style="padding:12px 24px;background:#f8fafc;font-size:11px;color:#777">Sent by ${esc(company?.name)} using OneBook. Reply to this email to contact ${esc(company?.name)}.</div>
</div></body></html>`;

  return { subject: `${title} ${bill.invoiceNumber} from ${company?.name ?? ''}`.trim(), html, due };
}

// A quotation as an email to the customer: lines, totals and how long it is
// valid. Same letterhead and escaping as the bill.
export function quotationEmail(q: any, company: any, note?: string) {
  const lineTotal = (it: any) => it?.lineTotal !== undefined
    ? n(it.lineTotal)
    : round2(n(it?.quantity) * n(it?.unitPrice) * (1 - n(it?.discountPercent) / 100));
  const labor = Array.isArray(q.laborItems) ? q.laborItems : [];
  const cell = 'padding:6px 8px;border-bottom:1px solid #eee';
  const rows = [
    ...(Array.isArray(q.items) ? q.items : []).map((it: any) => `<tr>
      <td style="${cell}">${esc(it.description)}</td>
      <td style="${cell};text-align:right">${n(it.quantity)} ${esc(it.unit || '')}</td>
      <td style="${cell};text-align:right">${money(it.unitPrice)}</td>
      <td style="${cell};text-align:right">${money(lineTotal(it))}</td></tr>`),
    ...labor.filter((l: any) => n(l?.amount) > 0).map((l: any) => `<tr>
      <td style="${cell}" colspan="3">${esc(l.description || 'Labour')}</td>
      <td style="${cell};text-align:right">${money(l.amount)}</td></tr>`),
  ].join('');
  const line = (label: string, value: string, bold = false) =>
    `<tr><td style="padding:4px 8px;text-align:right${bold ? ';font-weight:bold' : ''}">${label}</td><td style="padding:4px 8px;text-align:right;white-space:nowrap${bold ? ';font-weight:bold' : ''}">${value}</td></tr>`;
  const totals = [
    line('Subtotal', money(q.subtotal)),
    n(q.discountTotal) > 0 ? line('Discount', `− ${money(q.discountTotal)}`) : '',
    q.isVat ? line('VAT (13%)', money(q.vatAmount)) : '',
    line('Total', money(q.totalAmount), true),
  ].join('');
  const contact = [company?.address, company?.phone, company?.email].filter(Boolean).map(esc).join(' · ');

  const html = `<!DOCTYPE html><html><body style="margin:0;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#222">
<div style="max-width:680px;margin:24px auto;background:#fff;border-radius:8px;overflow:hidden;border:1px solid #e5e7eb">
  <div style="padding:20px 24px;border-bottom:3px solid #0e7490">
    <div style="font-size:20px;font-weight:bold">${esc(company?.name)}</div>
    ${contact ? `<div style="font-size:12px;color:#555;margin-top:4px">${contact}</div>` : ''}
    ${company?.panVat ? `<div style="font-size:12px;color:#555">PAN/VAT: ${esc(company.panVat)}</div>` : ''}
  </div>
  <div style="padding:20px 24px">
    ${note ? `<p style="margin:0 0 16px;white-space:pre-line">${esc(note)}</p>` : ''}
    <div style="font-size:18px;font-weight:bold;margin-bottom:8px">Quotation ${esc(q.quotationNumber)}</div>
    <table style="width:100%;font-size:13px;margin-bottom:16px"><tr>
      <td style="vertical-align:top"><b>To:</b> ${esc(q.clientName)}${q.clientAddress ? `<br>${esc(q.clientAddress)}` : ''}${q.clientPanVat ? `<br>PAN/VAT: ${esc(q.clientPanVat)}` : ''}</td>
      <td style="vertical-align:top;text-align:right">Date: ${day(q.dateAd)}${q.dateBs ? ` (${esc(q.dateBs)} BS)` : ''}${q.validUntil ? `<br>Valid until: ${day(q.validUntil)}` : ''}</td>
    </tr></table>
    <table style="width:100%;border-collapse:collapse;font-size:13px">
      <tr style="background:#f1f5f9"><th style="padding:6px 8px;text-align:left">Item</th><th style="padding:6px 8px;text-align:right">Qty</th><th style="padding:6px 8px;text-align:right">Rate</th><th style="padding:6px 8px;text-align:right">Amount</th></tr>
      ${rows}
    </table>
    <table style="margin-left:auto;margin-top:12px;font-size:13px">${totals}</table>
    ${q.description ? `<p style="margin:16px 0 0;font-size:13px;white-space:pre-line"><b>Notes:</b> ${esc(q.description)}</p>` : ''}
  </div>
  <div style="padding:12px 24px;background:#f8fafc;font-size:11px;color:#777">Sent by ${esc(company?.name)} using OneBook. Reply to this email to contact ${esc(company?.name)}.</div>
</div></body></html>`;

  return { subject: `Quotation ${q.quotationNumber} from ${company?.name ?? ''}`.trim(), html };
}
