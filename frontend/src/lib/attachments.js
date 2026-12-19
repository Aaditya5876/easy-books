// Files attached in a form: upload results ({ url, originalName, … }) while
// the form is open, plain urls once saved ("/uploads/<company>_<uuid>.pdf").

// A saved file (plain url) as the upload box shows it.
export const asAttachment = (f) => (typeof f === 'string' ? { url: f, originalName: f.split('/').pop() } : f);

// What the server keeps: the urls.
export const attachmentUrls = (files) =>
  (Array.isArray(files) ? files.map((f) => (typeof f === 'string' ? f : f?.url)).filter(Boolean) : []);

// A file's name for a list: its own name, else the end of its url.
export const fileName = (f) => {
  if (typeof f === 'string') return f.split('/').pop();
  return f?.name || f?.originalName || String(f?.url || '').split('/').pop();
};

// An employee's private papers (same list as the server's EMPLOYEE_DOCUMENT_TYPES).
export const EMPLOYEE_DOC_TYPES = ['citizenship', 'pan', 'cv', 'appointment', 'contract', 'certificate', 'other'];

// The papers as the server takes them: { url, type, name } (name = the file's own name).
export const employeeDocsPayload = (docs) =>
  (Array.isArray(docs) ? docs : [])
    .filter((d) => d?.url && EMPLOYEE_DOC_TYPES.includes(d.type))
    .map((d) => ({ url: d.url, type: d.type, name: d.name || null }));
