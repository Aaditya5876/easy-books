// A quotation as a document for the customer: printed, saved as PDF (the
// browser's "Save as PDF" in the print dialog), or shared on WhatsApp.
// Built with document.write() — nothing auto-escapes, so every typed value
// goes through esc() (a customer named `<img onerror=…>` must stay text).
import { adToBs } from './nepaliDate';

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

const money = (n) => `NPR ${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (v) => (v ? String(v).slice(0, 10) : '');
const bs = (v) => (v ? adToBs(day(v)).formatted : '');

// q: the API's quotation (camelCase) with `company` — GET /quotations/:id/print.
// labels: translated words (English defaults below).
export function quotationHtml(q, labels = {}) {
  const L = {
    title: 'QUOTATION', number: 'Quotation #', date: 'Date', validUntil: 'Valid until', to: 'To',
    panVat: 'PAN/VAT', no: '#', description: 'Description', qty: 'Qty', rate: 'Rate', discount: 'Disc.',
    amount: 'Amount', labour: 'Labour', subtotal: 'Subtotal', discountTotal: 'Discount', vat: 'VAT (13%)',
    total: 'Total', notes: 'Notes', footer: 'Prices are valid until the date above. This is a quotation, not a bill.',
    ...labels,
  };
  const c = q.company || {};
  const items = Array.isArray(q.items) ? q.items : [];
  const labour = Array.isArray(q.laborItems) ? q.laborItems.filter((l) => Number(l.amount) > 0) : [];
  const rows = items.map((it, i) => {
    const gross = Number(it.quantity || 0) * Number(it.unitPrice || 0);
    const disc = gross * Number(it.discountPercent || 0) / 100;
    return `<tr><td>${i + 1}</td><td>${esc(it.description)}</td><td class="r">${esc(it.quantity)} ${esc(it.unit || '')}</td>
      <td class="r">${money(it.unitPrice)}</td><td class="r">${it.discountPercent ? `${esc(it.discountPercent)}%` : ''}</td><td class="r">${money(gross - disc)}</td></tr>`;
  }).join('');
  const labourRows = labour.map((l) => `<tr><td></td><td>${esc(L.labour)}${l.description ? ` — ${esc(l.description)}` : ''}</td><td></td><td></td><td></td><td class="r">${money(l.amount)}</td></tr>`).join('');
  const labourOnly = !labour.length && Number(q.laborCharges) > 0
    ? `<tr><td></td><td>${esc(L.labour)}</td><td></td><td></td><td></td><td class="r">${money(q.laborCharges)}</td></tr>` : '';
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(L.title)} ${esc(q.quotationNumber)}</title><style>
    body{font-family:system-ui,sans-serif;padding:32px;color:#111;max-width:820px;margin:auto}
    .top{display:flex;justify-content:space-between;gap:24px;border-bottom:2px solid #111;padding-bottom:12px}
    h1{font-size:22px;margin:0 0 4px}.co{font-size:18px;font-weight:700}.m{font-size:13px;color:#444;margin:2px 0}
    table{width:100%;border-collapse:collapse;margin-top:18px}th,td{border:1px solid #ddd;padding:7px;font-size:13px;text-align:left}
    th{background:#f5f5f5}.r{text-align:right}.tot{margin-left:auto;width:300px;margin-top:12px}.tot td{border:none;padding:3px 7px}
    .grand td{font-weight:700;font-size:15px;border-top:2px solid #111}.foot{margin-top:28px;font-size:12px;color:#666}
    @media print{body{padding:0}}
  </style></head><body>
    <div class="top">
      <div>
        <div class="co">${esc(c.name)}</div>
        ${c.address ? `<p class="m">${esc(c.address)}</p>` : ''}
        ${c.phone || c.email ? `<p class="m">${esc([c.phone, c.email].filter(Boolean).join(' · '))}</p>` : ''}
        ${c.panVat ? `<p class="m">${esc(L.panVat)}: ${esc(c.panVat)}</p>` : ''}
      </div>
      <div style="text-align:right">
        <h1>${esc(L.title)}</h1>
        <p class="m">${esc(L.number)} <b>${esc(q.quotationNumber)}</b></p>
        <p class="m">${esc(L.date)}: ${esc(day(q.dateAd))} (${esc(q.dateBs || bs(q.dateAd))} BS)</p>
        ${q.validUntil ? `<p class="m">${esc(L.validUntil)}: <b>${esc(day(q.validUntil))}</b> (${esc(bs(q.validUntil))} BS)</p>` : ''}
      </div>
    </div>
    <div style="margin-top:14px">
      <p class="m">${esc(L.to)}: <b>${esc(q.clientName)}</b></p>
      ${q.clientAddress ? `<p class="m">${esc(q.clientAddress)}</p>` : ''}
      ${q.clientContact ? `<p class="m">${esc(q.clientContact)}</p>` : ''}
      ${q.clientPanVat ? `<p class="m">${esc(L.panVat)}: ${esc(q.clientPanVat)}</p>` : ''}
    </div>
    <table><thead><tr><th>${esc(L.no)}</th><th>${esc(L.description)}</th><th class="r">${esc(L.qty)}</th><th class="r">${esc(L.rate)}</th><th class="r">${esc(L.discount)}</th><th class="r">${esc(L.amount)}</th></tr></thead>
      <tbody>${rows}${labourRows}${labourOnly}</tbody></table>
    <table class="tot">
      <tr><td>${esc(L.subtotal)}</td><td class="r">${money(q.subtotal)}</td></tr>
      ${Number(q.discountTotal) > 0 ? `<tr><td>${esc(L.discountTotal)}</td><td class="r">− ${money(q.discountTotal)}</td></tr>` : ''}
      ${Number(q.laborCharges) > 0 ? `<tr><td>${esc(L.labour)}</td><td class="r">${money(q.laborCharges)}</td></tr>` : ''}
      ${q.isVat ? `<tr><td>${esc(L.vat)}</td><td class="r">${money(q.vatAmount)}</td></tr>` : ''}
      <tr class="grand"><td>${esc(L.total)}</td><td class="r">${money(q.totalAmount)}</td></tr>
    </table>
    ${q.description ? `<p class="m" style="margin-top:18px"><b>${esc(L.notes)}:</b> ${esc(q.description)}</p>` : ''}
    <p class="foot">${esc(L.footer)}</p>
  </body></html>`;
}

export function printQuotation(q, labels) {
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.write(quotationHtml(q, labels));
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 300);
  return true;
}

// Nepal mobile numbers: 98XXXXXXXX / 97XXXXXXXX → 97798XXXXXXXX. Anything else
// with 10+ digits is used as typed; otherwise WhatsApp asks whom to send to.
export function whatsappNumber(contact) {
  const digits = String(contact || '').replace(/\D/g, '');
  if (/^9[78]\d{8}$/.test(digits)) return `977${digits}`;
  if (/^9779[78]\d{8}$/.test(digits)) return digits;
  return digits.length >= 10 ? digits : '';
}

export function whatsappText(q, labels = {}) {
  const L = { greeting: 'Namaste', intro: 'Here is our quotation', total: 'Total', validUntil: 'Valid until', items: 'Items', ...labels };
  const items = (Array.isArray(q.items) ? q.items : []).slice(0, 8)
    .map((it) => `• ${it.description} — ${it.quantity}${it.unit ? ` ${it.unit}` : ''}`).join('\n');
  return [
    `${L.greeting} ${q.clientName},`,
    `${L.intro} ${q.quotationNumber}${q.company?.name ? ` (${q.company.name})` : ''}.`,
    items ? `${L.items}:\n${items}` : '',
    `${L.total}: ${money(q.totalAmount)}${q.isVat ? ' (incl. VAT)' : ''}`,
    q.validUntil ? `${L.validUntil}: ${day(q.validUntil)}` : '',
  ].filter(Boolean).join('\n');
}

export function whatsappUrl(q, labels) {
  const n = whatsappNumber(q.clientContact);
  return `https://wa.me/${n}?text=${encodeURIComponent(whatsappText(q, labels))}`;
}
