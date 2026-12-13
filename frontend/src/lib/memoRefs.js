// Memo rows filed for you carry the bill's internal id in reference_id and
// the number people know in linked_reference; rows typed in Memo carry the
// number in reference_id. Show and search by the number, never the id.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function memoRef(doc) {
  if (doc.linked_reference && doc.category !== 'supporting_doc') return doc.linked_reference;
  const ref = doc.reference_id || '';
  return UUID_RE.test(ref) ? '' : ref;
}

// A paper filed from a bill links back to it: the page that opens that bill.
export function memoBillLink(doc) {
  if (!UUID_RE.test(doc.reference_id || '')) return null;
  if (doc.category === 'purchase_bill') return `/purchase?open=${doc.reference_id}`;
  if (doc.category === 'sales_bill') return `/sales?open=${doc.reference_id}`;
  return null;
}

// The name filter: the client on sales papers, the vendor on purchase papers.
export function memoParty(doc) {
  return doc.client_name || doc.vendor_name || '';
}
