// What a special VAT Register row is, in words. The server flags these rows
// (reports.service getVatRegister); without a note an accountant sees only a
// bill number and a minus amount. The screen, Print/PDF and the Excel copy all
// read the same cell, so the texts avoid "(" and ",", which the Excel copy strips.
export const VAT_ROW_NOTES = {
  vatLost: { key: 'fs.vatRow.vatLost', text: 'VAT credit lost: 180-day rule' },
  vatLostUndone: { key: 'fs.vatRow.vatLostUndone', text: 'Lost VAT credit restored: bill cancelled' },
  cancelledLater: { key: 'fs.vatRow.cancelledLater', text: 'Cancelled later' },
  cancellation: { key: 'fs.vatRow.cancellation', text: 'Cancellation' },
  cancellationReason: { key: 'fs.vatRow.cancellationReason', text: 'Cancellation: {{reason}}' },
  vatKept: { key: 'fs.vatRow.vatKept', text: 'VAT kept on bill' },
};

const say = (t, name, opts = {}) => t(VAT_ROW_NOTES[name].key, { defaultValue: VAT_ROW_NOTES[name].text, ...opts });

export function vatRowNote(r, t) {
  if (r.isVatReversal) return say(t, r.isCancellation ? 'vatLostUndone' : 'vatLost');
  const parts = [];
  if (r.vatRetained) parts.push(say(t, 'vatKept'));
  if (r.isCancellation) parts.push(r.cancelReason ? say(t, 'cancellationReason', { reason: r.cancelReason }) : say(t, 'cancellation'));
  else if (r.cancelled) parts.push(say(t, 'cancelledLater'));
  return parts.join(' · ');
}

// Rows that take something off (returns, cancellations, lost VAT) show in red.
export const vatRowHighlighted = (r) => !!(r.isReturn || r.isCancellation || r.isVatReversal);
