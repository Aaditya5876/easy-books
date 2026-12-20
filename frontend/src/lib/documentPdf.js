// A bill or quotation as a PDF file, made in the browser from the same HTML
// that is printed (letterhead, print design, Nepali names exactly as on
// screen), so it can go with an email. Returned as base64 for the API.
// jspdf + html2canvas (~600 KB) load only when a PDF is made.

const A4_W_MM = 210;
const A4_H_MM = 297;
const PAGE_W_PX = 794; // A4 width at 96 dpi
const MAX_BYTES = 3 * 1024 * 1024; // the server's limit (pdfAttachment)
const MARGIN_CSS_PX = 32; // top/bottom page margin, same as the document's padding

// Cut a tall image into page-high slices. breaks: y positions where a cut is
// clean (the bottom of each table row or block); a page ends at the last one
// that fits, so no row is split — unless that would leave the page more than
// half empty (a very tall block), then it is cut where the page ends.
// firstPx: room on page 1 (other pages also keep a top margin). A sliver under
// 2px joins the page before it.
export function pageSlices(totalPx, pagePx, { breaks = [], firstPx = pagePx } = {}) {
  if (!(totalPx > 0)) return [{ y: 0, h: 1 }];
  const sorted = [...breaks].sort((p, q) => p - q);
  const out = [];
  for (let y = 0; y < totalPx;) {
    const room = out.length ? pagePx : firstPx;
    let end = y + room;
    if (totalPx - end < 2) end = totalPx;
    else {
      const fit = sorted.filter((b) => b > y && b <= end).pop();
      if (fit !== undefined && fit - y >= room / 2) end = fit;
    }
    out.push({ y, h: end - y });
    y = end;
  }
  return out;
}

// Decoded size of a base64 string.
export function pdfBytes(b64) {
  const s = String(b64 || '');
  if (!s) return 0;
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  return Math.floor((s.length * 3) / 4) - pad;
}

// The document in an off-screen frame, so its own styles don't touch the app.
async function renderFrame(html) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${PAGE_W_PX}px;height:1123px;border:0;visibility:hidden`;
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(html);
  doc.close();
  // html2canvas draws text a few px lower than the browser: a fixed
  // line-height and a little more room under the text keep it centred in
  // its row and clear of the rules (PDF only; printing is unchanged).
  doc.head.insertAdjacentHTML('beforeend', '<style>body,td,th,div,p,span,b,h1{line-height:1.45}th,td{padding-top:4px;padding-bottom:10px}.tot td{padding-top:1px;padding-bottom:5px}</style>');
  // Wait for the logo and fonts; a logo that fails is left out, not fatal.
  await Promise.all([...doc.images].map((img) => (img.complete ? null : new Promise((r) => { img.onload = r; img.onerror = r; }))));
  try { await doc.fonts?.ready; } catch { /* fonts are optional */ }
  return frame;
}

// Where a page may end, in CSS px from the top of the body: under each table
// row and each block of the printed document.
function cleanBreaks(body) {
  const top = body.getBoundingClientRect().top;
  return [...body.querySelectorAll('tr, table, .top, .box, .sign, .foot, p, h1, div')]
    .map((el) => el.getBoundingClientRect().bottom - top);
}

async function toPdf(body, scale, quality) {
  const [{ jsPDF }, { default: html2canvas }] = await Promise.all([import('jspdf'), import('html2canvas')]);
  const canvas = await html2canvas(body, {
    scale, useCORS: true, backgroundColor: '#ffffff', logging: false,
    windowWidth: PAGE_W_PX, width: PAGE_W_PX,
  });
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  const pxPerCss = canvas.width / PAGE_W_PX;
  const pagePx = Math.floor((canvas.width * A4_H_MM) / A4_W_MM);
  const margin = Math.round(MARGIN_CSS_PX * pxPerCss); // page 1 has the document's own top padding
  const marginMm = (margin * A4_W_MM) / canvas.width;
  const slices = pageSlices(canvas.height, pagePx - 2 * margin, {
    firstPx: pagePx - margin,
    breaks: cleanBreaks(body).map((b) => Math.round(b * pxPerCss)),
  });
  slices.forEach(({ y, h }, i) => {
    const part = document.createElement('canvas');
    part.width = canvas.width;
    part.height = h;
    const ctx = part.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, part.width, h);
    ctx.drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
    if (i > 0) pdf.addPage();
    pdf.addImage(part.toDataURL('image/jpeg', quality), 'JPEG', 0, i > 0 ? marginMm : 0, A4_W_MM, (h * A4_W_MM) / canvas.width);
  });
  return pdf.output('datauristring').split(',')[1];
}

// html: a full document from invoiceHtml / quotationHtml. Resolves to base64.
export async function documentPdfBase64(html) {
  const frame = await renderFrame(html);
  try {
    const body = frame.contentDocument.body;
    let b64 = await toPdf(body, 2, 0.85);
    if (pdfBytes(b64) > MAX_BYTES) b64 = await toPdf(body, 1.25, 0.7); // long bills: smaller copy
    if (pdfBytes(b64) > MAX_BYTES) throw new Error('PDF too large');
    return b64;
  } finally {
    frame.remove();
  }
}

// For email: the PDF, or null if this browser could not make it (the email
// still goes, with the bill in its text).
export async function documentPdfOrNull(html) {
  try { return await documentPdfBase64(html); } catch { return null; }
}
