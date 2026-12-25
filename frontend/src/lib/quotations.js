// The Quotations page keeps its form in snake_case (adapter style); the API
// wants camelCase and its own status values. This is the one translation.
//
// Two separate fields on a quotation:
//   status — ACTIVE → CONVERTED (made into a bill) or EXPIRED. System-owned
//            except "mark expired / reactivate".
//   remark — where the work stands: Quoted, Work done, Revised, Billed, Cancelled.

import { computeBillTotals } from '@easy-books/shared';
import { attachmentUrls } from './attachments';

export const QUOTATION_STATUSES = ['ACTIVE', 'CONVERTED', 'EXPIRED'];
export const QUOTATION_REMARKS = ['QUOTED', 'WORK_DONE', 'REVISED', 'BILLED', 'CANCELLED'];

const text = (v) => {
  const s = String(v ?? '').trim();
  return s === '' ? null : s;
};
const day = (v) => (v ? String(v).slice(0, 10) : null);

export function quotationItems(items) {
  return (items || [])
    .filter((i) => text(i.description) && Number(i.quantity) > 0)
    .map((i) => ({
      ...(i.inventory_item_id ? { inventoryItemId: i.inventory_item_id } : {}),
      description: text(i.description),
      quantity: Number(i.quantity),
      ...(i.unit ? { unit: i.unit } : {}),
      unitPrice: Number(i.unit_price) || 0,
      ...(Number(i.discount_percent) ? { discountPercent: Number(i.discount_percent) } : {}),
      vatExempt: !!i.vat_exempt, // VAT-exempt line (Schedule 1)
    }));
}

export function quotationLabor(laborItems) {
  return (laborItems || [])
    .filter((l) => text(l.description) || Number(l.amount) > 0)
    .map((l) => ({ description: text(l.description) || '', amount: Number(l.amount) || 0 }));
}

// Preview only — the server always recomputes.
// VAT 13% on the taxable lines + labour; VAT-exempt lines carry none.
export function quotationTotal(form) {
  const lines = quotationItems(form.items).map((i) => ({ lineTotal: i.quantity * i.unitPrice * (1 - (i.discountPercent || 0) / 100), vatExempt: i.vatExempt }));
  const labor = quotationLabor(form.labor_items).reduce((s, l) => s + l.amount, 0);
  return computeBillTotals({ lines, laborCharges: labor, isVat: !!form.is_vat }).total;
}

// "Billed" is set by turning the quotation into a sale, never picked by hand.
export function remarksFor(q) {
  return q?.remark === 'BILLED' || q?.status === 'CONVERTED' ? QUOTATION_REMARKS : QUOTATION_REMARKS.filter((r) => r !== 'BILLED');
}

// `converted`: the quotation is already billed — only its notes (and the job
// link) may change; everything else matches the bill.
export function toQuotationPayload(form, { isEdit = false, converted = false } = {}) {
  const job = isEdit ? { taskId: form.task_id || null } : form.task_id ? { taskId: form.task_id } : {};
  // Files filed with it in Memo → Quotations (a billed one can still change them).
  const attachments = attachmentUrls(form.attachments);
  if (converted) return { description: text(form.notes), ...job, attachments };
  return {
    remark: QUOTATION_REMARKS.includes(form.remark) && form.remark !== 'BILLED' ? form.remark : 'QUOTED',
    description: text(form.notes),
    validUntil: day(form.valid_until),
    ...job,
    ...(form.client_id ? { clientId: form.client_id } : {}),
    clientName: text(form.client_name) || '',
    clientContact: text(form.client_contact),
    clientAddress: text(form.client_address),
    clientPanVat: text(form.client_pan),
    dateAd: day(form.date_ad),
    paymentMethod: String(form.payment_type || 'cash').toUpperCase(),
    isVat: !!form.is_vat,
    items: quotationItems(form.items),
    laborItems: quotationLabor(form.labor_items),
    totalAmount: quotationTotal(form),
    attachments,
  };
}

// API row (adapter snake_case) → the page's edit form.
export function quotationToForm(q) {
  const items = (q.items || []).map((i) => ({
    ...i,
    unit: i.unit || 'Piece',
    total: Number(i.quantity || 0) * Number(i.unit_price || 0),
  }));
  const labor = Array.isArray(q.labor_items) && q.labor_items.length
    ? q.labor_items.map((l) => ({ description: l.description || '', amount: Number(l.amount) || 0 }))
    : Number(q.labor_charges)
      ? [{ description: '', amount: Number(q.labor_charges) }]
      : [{ description: '', amount: 0 }];
  return {
    ...q,
    task_id: q.task_id || '',
    client_pan: q.client_pan_vat || '',
    date_ad: day(q.date_ad) || '',
    valid_until: day(q.valid_until) || '',
    payment_type: String(q.payment_method || 'CASH').toLowerCase(),
    notes: q.description || '',
    remark: q.remark || 'QUOTED',
    items: items.length ? items : [{ description: '', quantity: 1, unit: 'Piece', unit_price: 0, total: 0 }],
    labor_items: labor,
    attachments: Array.isArray(q.files) ? q.files : [],
  };
}

// Still open but past its Valid Until date (the last valid day still counts).
// `today` is YYYY-MM-DD in the shop's own date (defaults to this browser's).
export function isQuotationExpired(q, today = new Date().toLocaleDateString('en-CA')) {
  if (!q?.valid_until || q.status !== 'ACTIVE') return false;
  return String(q.valid_until).slice(0, 10) < today;
}
