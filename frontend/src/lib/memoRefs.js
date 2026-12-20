// Memo rows filed for you carry the bill's internal id in reference_id and
// the number people know in linked_reference; rows typed in Memo carry the
// number in reference_id. Show and search by the number, never the id.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function memoRef(doc) {
  if (doc.linked_reference && doc.category !== 'supporting_doc') return doc.linked_reference;
  const ref = doc.reference_id || '';
  return UUID_RE.test(ref) ? '' : ref;
}

// A paper filed from a record links back to it: the page that opens that bill,
// quotation, client or vendor (a cheque photo opens the Cheques page).
export function memoBillLink(doc) {
  const id = doc.reference_id || '';
  if (!UUID_RE.test(id)) return null;
  if (doc.category === 'purchase_bill') return `/purchase?open=${id}`;
  if (doc.category === 'sales_bill') return `/sales?open=${id}`;
  if (doc.category === 'quotation') return `/quotations?open=${id}`;
  if (doc.category === 'supporting_doc' && doc.doc_type === 'cheque') return '/transactions?tab=cheques';
  if (doc.category === 'supporting_doc' && doc.doc_type === 'party') return doc.vendor_name && !doc.client_name ? `/vendors?open=${id}` : `/clients?open=${id}`;
  return null;
}

// What that link opens, for its label ("Open the quotation →").
export function memoLinkLabel(doc) {
  if (doc.category === 'quotation') return 'quotation';
  if (doc.category === 'supporting_doc' && doc.doc_type === 'cheque') return 'cheque';
  if (doc.category === 'supporting_doc' && doc.doc_type === 'party') return doc.vendor_name && !doc.client_name ? 'vendor' : 'client';
  return 'bill';
}

// A row's files: all its attachments, or the single document older rows kept.
export function memoFiles(doc) {
  if (Array.isArray(doc?.attachments) && doc.attachments.length) return doc.attachments.filter((u) => typeof u === 'string');
  return doc?.document_url ? [doc.document_url] : [];
}

// The name filter: the client on sales papers, the vendor on purchase papers.
export function memoParty(doc) {
  return doc.client_name || doc.vendor_name || '';
}
