// Customer documents — a saved sales bill (invoice) or quotation — printed,
// saved as PDF (the browser's "Save as PDF" in the print dialog), or shared on
// WhatsApp. The look comes from the company's print design (Templates page);
// the contents always come from the saved record. Built with document.write():
// nothing auto-escapes, so every typed value goes through esc().
import { adToBs } from './nepaliDate';
import apiClient from '@/api/client';
import QRCode from 'qrcode';
import { DEFAULT_PRINT_DESIGN, amountInWords } from '@easy-books/shared';

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
const lines = (v) => esc(v).replace(/\n/g, '<br>');
const num = (n) => Number(n || 0);
const money = (n) => `NPR ${num(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (v) => (v ? String(v).slice(0, 10) : '');
const bs = (v) => (v ? adToBs(day(v)).formatted : '');
// Uploaded logos come back as /uploads/… — the print window needs the API origin.
const fileUrl = (url = '') => (url.startsWith('http') || url.startsWith('data:') ? url : `${apiClient.defaults.baseURL || ''}${url}`);
// What the bill's QR code says (IRD invoice notice, 7 Sep 2026: a QR that can
// be scanned to check the bill). IRD has not published the exact CBMS format,
// so it lives here, in one place, to change when it does.
export function invoiceQrText(d) {
  const two = (n) => num(n).toFixed(2);
  return [
    `SellerPAN:${d.company?.panVat || ''}`, `BuyerPAN:${d.clientPanVat || ''}`, `Invoice:${d.invoiceNumber || ''}`,
    `DateBS:${d.dateBs || bs(d.dateAd)}`, `Total:${two(d.totalAmount)}`, `VAT:${two(d.vatAmount)}`,
  ].join('|');
}

// The QR as inline SVG, made synchronously (the page is written in one go).
function qrSvg(text) {
  try {
    const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
    const n = modules.size;
    let path = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (modules.get(r, c)) path += `M${c + 2} ${r + 2}h1v1h-1z`;
    return `<svg class="qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 4} ${n + 4}" width="96" height="96" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
  } catch {
    return ''; // a bill still prints without its QR
  }
}

const safeColor = (c) => (/^#[0-9a-fA-F]{6}$/.test(c || '') ? c : DEFAULT_PRINT_DESIGN.accentColor);

const DEFAULT_LABELS = {
  quotationTitle: 'QUOTATION', invoiceTitle: 'INVOICE', taxInvoiceTitle: 'TAX INVOICE', copy: 'COPY',
  quotationNumber: 'Quotation #', invoiceNumber: 'Invoice #', date: 'Date', validUntil: 'Valid until', due: 'Due',
  to: 'To', billTo: 'Bill to', panVat: 'PAN/VAT', no: '#', description: 'Description', qty: 'Qty', rate: 'Rate',
  discount: 'Disc.', amount: 'Amount', labour: 'Labour', subtotal: 'Subtotal', discountTotal: 'Discount',
  vat: 'VAT (13%)', vatExemptLine: 'VAT exempt', taxable: 'Taxable amount', exempt: 'VAT-exempt amount', zeroRatedLine: 'Zero-rated (export)', zeroRated: 'Zero-rated (export) amount', total: 'Total', paid: 'Paid', balance: 'Balance due', notes: 'Notes', terms: 'Terms & conditions',
  bank: 'Payment details', quotationFooter: 'This is a quotation, not a bill.',
  inWords: 'In words', payment: 'Payment', copyOfOriginal: 'COPY OF ORIGINAL', cancelled: 'CANCELLED', irdApproval: 'IRD approval no.',
  CASH: 'Cash', BANK_TRANSFER: 'Bank transfer', CHEQUE: 'Cheque', QR: 'QR / wallet', CREDIT: 'Credit',
};

// Shared page: letterhead, the party, item lines, totals, then the design's
// terms / bank details / signature / footer.
function documentHtml(kind, d, labels = {}, opts = {}) {
  const L = { ...DEFAULT_LABELS, ...labels };
  const design = { ...DEFAULT_PRINT_DESIGN, ...(d.design || {}) };
  const accent = safeColor(design.accentColor);
  const c = d.company || {};
  const isInvoice = kind === 'invoice';
  const title = isInvoice ? (d.isVat ? L.taxInvoiceTitle : L.invoiceTitle) : L.quotationTitle;
  const items = Array.isArray(d.items) ? d.items : [];
  const showDisc = design.showDiscountColumn && items.some((it) => num(it.discountPercent) > 0);
  const labour = Array.isArray(d.laborItems) ? d.laborItems.filter((l) => num(l.amount) > 0) : [];
  const lineTotalOf = (it) => {
    const gross = num(it.quantity) * num(it.unitPrice);
    return it.lineTotal !== undefined ? num(it.lineTotal) : gross - gross * num(it.discountPercent) / 100;
  };
  // Only a VAT bill has a taxable / exempt split; on a non-VAT bill nothing is charged VAT.
  const markExempt = !!d.isVat && items.some((it) => it.vatExempt === true);
  const exemptTotal = !d.isVat ? 0
    : (d.exemptAmount != null ? num(d.exemptAmount) : items.filter((it) => it.vatExempt === true).reduce((s, it) => s + lineTotalOf(it), 0));
  const taxableTotal = d.taxableAmount != null ? num(d.taxableAmount) : num(d.totalAmount) - num(d.vatAmount) - exemptTotal;
  const rows = items.map((it, i) => {
    const lineTotal = lineTotalOf(it);
    // On an export, a no-VAT line is zero-rated (goods), not exempt.
    const note = markExempt && it.vatExempt === true ? ` <small>(${esc(d.isExport ? L.zeroRatedLine : L.vatExemptLine)})</small>` : '';
    const hs = it.hsCode ? ` <small>HS ${esc(it.hsCode)}</small>` : '';
    return `<tr><td>${i + 1}</td><td>${esc(it.description)}${note}${hs}</td><td class="r">${esc(num(it.quantity))} ${esc(it.unit || '')}</td>
      <td class="r">${money(it.unitPrice)}</td>${showDisc ? `<td class="r">${num(it.discountPercent) ? `${esc(num(it.discountPercent))}%` : ''}</td>` : ''}<td class="r">${money(lineTotal)}</td></tr>`;
  }).join('');
  const blank = showDisc ? '<td></td><td></td><td></td><td></td>' : '<td></td><td></td><td></td>';
  const labourRows = labour.length
    ? labour.map((l) => `<tr><td></td><td>${esc(L.labour)}${l.description ? ` — ${esc(l.description)}` : ''}</td>${blank.slice(0, -9)}<td class="r">${money(l.amount)}</td></tr>`).join('')
    : '';
  const paid = num(d.paidAmount);
  const balance = Math.max(0, num(d.totalAmount) - paid - num(d.returnedAmount) - num(d.tdsAmount) + num(d.tdsWithheld));
  const terms = isInvoice ? design.invoiceTerms : design.quotationTerms;
  // Copies: the first print is the original; reprints are numbered (opts.copyNumber).
  // opts.copy (older callers) just says COPY.
  const copyMark = isInvoice && num(opts.copyNumber) > 0 ? `${L.copyOfOriginal} — ${num(opts.copyNumber)}` : opts.copy ? L.copy : '';
  const cancelled = isInvoice && d.status === 'CANCELLED';
  const payLabel = isInvoice && d.paymentMethod ? (L[d.paymentMethod] || d.paymentMethod) : '';
  const logo = design.showLogo && c.logoUrl ? `<img src="${esc(fileUrl(c.logoUrl))}" alt="" style="max-height:64px;max-width:160px;margin-bottom:6px">` : '';

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)} ${esc(isInvoice ? d.invoiceNumber : d.quotationNumber)}</title><style>
    body{font-family:system-ui,sans-serif;padding:32px;color:#111;max-width:820px;margin:auto}
    .top{display:flex;justify-content:space-between;gap:24px;border-bottom:3px solid ${accent};padding-bottom:12px}
    h1{font-size:22px;margin:0 0 4px;color:${accent};letter-spacing:.5px}.co{font-size:18px;font-weight:700}.m{font-size:13px;color:#444;margin:2px 0}
    .copy{display:inline-block;border:1px solid ${accent};color:${accent};font-size:11px;font-weight:700;padding:1px 6px;border-radius:3px;margin-left:6px;vertical-align:middle}
    table{width:100%;border-collapse:collapse;margin-top:18px}th,td{border:1px solid #ddd;padding:7px;font-size:13px;text-align:left}
    th{background:${accent}14;border-bottom:2px solid ${accent}}.r{text-align:right}.tot{margin-left:auto;width:320px;margin-top:12px}.tot td{border:none;padding:3px 7px}
    .grand td{font-weight:700;font-size:15px;border-top:2px solid ${accent}}.box{margin-top:16px;font-size:12px;color:#333}.box b{display:block;margin-bottom:2px;color:${accent}}
    .sign{margin-top:48px;display:flex;justify-content:flex-end}.sign div{border-top:1px solid #555;padding-top:4px;font-size:12px;min-width:200px;text-align:center}
    .foot{margin-top:28px;font-size:12px;color:#666;text-align:center}@media print{body{padding:0}}
    .words{margin:4px 0;font-size:12px}.qrbox{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;margin-top:10px}
    .void{position:fixed;top:40%;left:0;right:0;text-align:center;font-size:96px;font-weight:800;color:rgba(200,0,0,.18);transform:rotate(-24deg);pointer-events:none;letter-spacing:8px}
  </style></head><body>
    ${cancelled ? `<div class="void">${esc(L.cancelled)}</div>` : ''}
    <div class="top">
      <div>
        ${logo}
        <div class="co">${esc(c.name)}</div>
        ${design.headerNote ? `<p class="m">${esc(design.headerNote)}</p>` : ''}
        ${c.address ? `<p class="m">${esc(c.address)}</p>` : ''}
        ${c.phone || c.email ? `<p class="m">${esc([c.phone, c.email].filter(Boolean).join(' · '))}</p>` : ''}
        ${c.panVat ? `<p class="m">${esc(L.panVat)}: ${esc(c.panVat)}</p>` : ''}
        ${isInvoice && c.irdBillingApprovalNumber ? `<p class="m">${esc(L.irdApproval)}: ${esc(c.irdBillingApprovalNumber)}</p>` : ''}
      </div>
      <div style="text-align:right">
        <h1>${esc(title)}${copyMark ? `<span class="copy">${esc(copyMark)}</span>` : ''}</h1>
        <p class="m">${esc(isInvoice ? L.invoiceNumber : L.quotationNumber)} <b>${esc(isInvoice ? d.invoiceNumber : d.quotationNumber)}</b></p>
        <p class="m">${esc(L.date)}: ${esc(day(d.dateAd))} (${esc(d.dateBs || bs(d.dateAd))} BS)</p>
        ${!isInvoice && d.validUntil ? `<p class="m">${esc(L.validUntil)}: <b>${esc(day(d.validUntil))}</b> (${esc(bs(d.validUntil))} BS)</p>` : ''}
        ${isInvoice && d.dueDate ? `<p class="m">${esc(L.due)}: ${esc(day(d.dueDate))}</p>` : ''}
      </div>
    </div>
    <div style="margin-top:14px">
      <p class="m">${esc(isInvoice ? L.billTo : L.to)}: <b>${esc(d.clientName)}</b></p>
      ${d.clientAddress ? `<p class="m">${esc(d.clientAddress)}</p>` : ''}
      ${d.clientContact ? `<p class="m">${esc(d.clientContact)}</p>` : ''}
      ${d.clientPanVat ? `<p class="m">${esc(L.panVat)}: ${esc(d.clientPanVat)}</p>` : ''}
    </div>
    <table><thead><tr><th>${esc(L.no)}</th><th>${esc(L.description)}</th><th class="r">${esc(L.qty)}</th><th class="r">${esc(L.rate)}</th>${showDisc ? `<th class="r">${esc(L.discount)}</th>` : ''}<th class="r">${esc(L.amount)}</th></tr></thead>
      <tbody>${rows}${labourRows}</tbody></table>
    <table class="tot">
      <tr><td>${esc(L.subtotal)}</td><td class="r">${money(d.subtotal)}</td></tr>
      ${num(d.discountTotal) > 0 ? `<tr><td>${esc(L.discountTotal)}</td><td class="r">− ${money(d.discountTotal)}</td></tr>` : ''}
      ${num(d.laborCharges) > 0 ? `<tr><td>${esc(L.labour)}</td><td class="r">${money(d.laborCharges)}</td></tr>` : ''}
      ${d.isVat && exemptTotal > 0 ? `<tr><td>${esc(L.taxable)}</td><td class="r">${money(taxableTotal)}</td></tr><tr><td>${esc(d.isExport ? L.zeroRated : L.exempt)}</td><td class="r">${money(exemptTotal)}</td></tr>` : ''}
      ${d.isVat ? `<tr><td>${esc(L.vat)}</td><td class="r">${money(d.vatAmount)}</td></tr>` : ''}
      <tr class="grand"><td>${esc(L.total)}</td><td class="r">${money(d.totalAmount)}</td></tr>
      ${isInvoice && paid > 0 ? `<tr><td>${esc(L.paid)}</td><td class="r">${money(paid)}</td></tr><tr><td><b>${esc(L.balance)}</b></td><td class="r"><b>${money(balance)}</b></td></tr>` : ''}
    </table>
    ${isInvoice ? `<div class="qrbox"><div>
      <p class="words"><b>${esc(L.inWords)}:</b> ${esc(amountInWords(d.totalAmount))}</p>
      ${payLabel ? `<p class="words"><b>${esc(L.payment)}:</b> ${esc(payLabel)}</p>` : ''}
    </div>${qrSvg(invoiceQrText(d))}</div>` : ''}
    ${(isInvoice ? d.notes : d.description) ? `<div class="box"><b>${esc(L.notes)}</b>${lines(isInvoice ? d.notes : d.description)}</div>` : ''}
    ${terms ? `<div class="box"><b>${esc(L.terms)}</b>${lines(terms)}</div>` : ''}
    ${design.bankDetails ? `<div class="box"><b>${esc(L.bank)}</b>${lines(design.bankDetails)}</div>` : ''}
    ${design.showSignature ? `<div class="sign"><div>${esc(design.signatureLabel)}</div></div>` : ''}
    <p class="foot">${design.footerNote ? `${esc(design.footerNote)}<br>` : ''}${isInvoice ? '' : esc(L.quotationFooter)}</p>
  </body></html>`;
}

// A letter on the company letterhead (Templates → Letter Head; also Forms):
// letter = { refNo, dateAd, to, address, subject, body, signerName, signerTitle,
// title (a form's heading instead of a subject), company, design }.
export function letterHtml(letter, labels = {}) {
  const L = { ref: 'Ref. No.', date: 'Date', to: 'To', subject: 'Subject', ...labels };
  const design = { ...DEFAULT_PRINT_DESIGN, ...(letter.design || {}) };
  const accent = safeColor(design.accentColor);
  const c = letter.company || {};
  const logo = design.showLogo && c.logoUrl ? `<img src="${esc(fileUrl(c.logoUrl))}" alt="" style="max-height:70px;max-width:170px">` : '';
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(letter.subject || letter.title || 'Letter')}</title><style>
    @page{size:A4;margin:18mm}
    body{font-family:system-ui,sans-serif;color:#111;max-width:760px;margin:auto;padding:24px;font-size:14px;line-height:1.55}
    .head{display:flex;align-items:center;gap:16px;border-bottom:3px solid ${accent};padding-bottom:10px}
    .co{font-size:20px;font-weight:700;color:${accent}}.m{font-size:12px;color:#444;margin:1px 0}
    .row{display:flex;justify-content:space-between;margin-top:18px;font-size:13px}
    h2{font-size:17px;text-align:center;margin:22px 0 6px;color:${accent}}
    .subj{margin-top:16px;font-weight:600}.body{margin-top:14px;white-space:normal}
    .sign{margin-top:56px;width:240px;margin-left:auto;text-align:center;font-size:13px}.sign .line{border-top:1px solid #555;padding-top:4px}
    .foot{margin-top:36px;padding-top:8px;border-top:1px solid #ddd;font-size:11px;color:#666;text-align:center}
    @media print{body{padding:0}}
  </style></head><body>
    <div class="head">
      ${logo}
      <div>
        <div class="co">${esc(c.name)}</div>
        ${design.headerNote ? `<p class="m">${esc(design.headerNote)}</p>` : ''}
        ${c.address ? `<p class="m">${esc(c.address)}</p>` : ''}
        ${c.phone || c.email ? `<p class="m">${esc([c.phone, c.email].filter(Boolean).join(' · '))}</p>` : ''}
        ${c.panVat ? `<p class="m">PAN: ${esc(c.panVat)}</p>` : ''}
      </div>
    </div>
    <div class="row"><span>${letter.refNo ? `${esc(L.ref)}: ${esc(letter.refNo)}` : ''}</span><span>${esc(L.date)}: ${esc(day(letter.dateAd))}${letter.dateAd ? ` (${esc(bs(letter.dateAd))} BS)` : ''}</span></div>
    ${letter.title ? `<h2>${esc(letter.title)}</h2>` : ''}
    ${letter.to || letter.address ? `<div style="margin-top:14px">${esc(L.to)},<br><b>${esc(letter.to)}</b>${letter.address ? `<br>${lines(letter.address)}` : ''}</div>` : ''}
    ${letter.subject ? `<p class="subj">${esc(L.subject)}: ${esc(letter.subject)}</p>` : ''}
    <div class="body">${lines(letter.body)}</div>
    ${design.showSignature || letter.signerName ? `<div class="sign"><div class="line">${esc(letter.signerName || design.signatureLabel)}</div>${letter.signerTitle ? `<div>${esc(letter.signerTitle)}</div>` : ''}</div>` : ''}
    ${design.footerNote ? `<p class="foot">${esc(design.footerNote)}</p>` : ''}
  </body></html>`;
}

export const printLetter = (letter, labels, opts = {}) => openAndPrint(letterHtml(letter, labels), opts.win);

export const quotationHtml = (q, labels, opts) => documentHtml('quotation', q, labels, opts);
export const invoiceHtml = (sale, labels, opts) => documentHtml('invoice', sale, labels, opts);

// win: a window opened earlier on the click (a pop-up opened after waiting
// for the server can be blocked).
function openAndPrint(html, win) {
  const w = win || window.open('', '_blank');
  if (!w) return false;
  w.document.write(html);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 300);
  return true;
}

export const printQuotation = (q, labels) => openAndPrint(quotationHtml(q, labels));
// opts.copy: a reprint of a bill already given — marked COPY.
export const printInvoice = (sale, labels, opts = {}) => openAndPrint(invoiceHtml(sale, labels, opts), opts.win);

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
