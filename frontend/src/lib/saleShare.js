// Sending a saved sales bill to the customer: WhatsApp (a message with the
// bill's details; WhatsApp links can't carry a file) and email (sent by the
// server with the full bill).
import { whatsappNumber } from './printQuotation';
import { billDue } from './bills';

const money = (v) => `NPR ${(Number(v) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// The bill's own contact first, then the saved client's.
export const salePhone = (row) => row?.client_contact || row?.client?.phone || '';
export const saleEmail = (row) => {
  const typed = String(row?.client_contact || '').trim();
  return typed.includes('@') ? typed : (row?.client?.email || '');
};

export function saleWhatsappText(row, companyName = '', L = {}) {
  const T = { greeting: 'Namaste', intro: 'Here is your bill', total: 'Total', received: 'Received', due: 'Amount due', dueBy: 'Due by', thanks: 'Thank you!', ...L };
  const items = (Array.isArray(row?.items) ? row.items : []).slice(0, 8)
    .map((it) => `• ${it.description} — ${Number(it.quantity)}${it.unit ? ` ${it.unit}` : ''}`).join('\n');
  const due = billDue(row);
  return [
    `${T.greeting} ${row?.client_name || ''},`.replace(' ,', ','),
    `${T.intro} ${row?.invoice_number || ''}${companyName ? ` (${companyName})` : ''}.`,
    items,
    `${T.total}: ${money(row?.total_amount)}${row?.is_vat ? ' (incl. VAT)' : ''}`,
    Number(row?.paid_amount) > 0 ? `${T.received}: ${money(row.paid_amount)}` : '',
    due > 0 ? `${T.due}: ${money(due)}${row?.due_date ? ` · ${T.dueBy} ${String(row.due_date).slice(0, 10)}` : ''}` : '',
    T.thanks,
  ].filter(Boolean).join('\n');
}

export const saleWhatsappUrl = (row, companyName, L) =>
  `https://wa.me/${whatsappNumber(salePhone(row))}?text=${encodeURIComponent(saleWhatsappText(row, companyName, L))}`;

// Where to email a quotation: an email typed on it, else the saved client's.
export function quotationEmailTo(q, clients) {
  const typed = String(q?.clientContact ?? q?.client_contact ?? '').trim();
  if (typed.includes('@')) return typed;
  const id = q?.clientId ?? q?.client_id;
  const c = id && Array.isArray(clients) ? clients.find((x) => x.id === id) : null;
  return c?.email || '';
}
