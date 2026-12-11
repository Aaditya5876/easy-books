import { useQuery } from '@tanstack/react-query';
import { companyApi } from '@/api';
import { getActiveCompanyId } from '@/lib/companyContext';

// Print / PDF a part of the screen (a statement or summary table) under the
// company's name, address and PAN. The table's own HTML is copied, so what
// prints is what is on screen; buttons print as plain text (party names).

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function useCompanyInfo() {
  const companyId = getActiveCompanyId();
  const { data } = useQuery({
    queryKey: ['company', companyId],
    queryFn: () => companyApi.get(companyId).then((r) => r.data),
    enabled: !!companyId,
    staleTime: 5 * 60 * 1000,
  });
  return data || {};
}

export function sectionHtml({ company = {}, title, subtitle, body }) {
  const details = [company.address, company.phone, company.panVat ? `PAN/VAT: ${company.panVat}` : ''].filter(Boolean).map(esc).join(' · ');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
  body{font-family:system-ui,sans-serif;color:#111;margin:24px;font-size:12px}
  .head{text-align:center;border-bottom:2px solid #333;padding-bottom:8px;margin-bottom:10px}
  .head h1{font-size:18px;margin:0}.head .d{color:#555;font-size:11px;margin-top:2px}
  h2{font-size:14px;margin:8px 0 2px}.sub{color:#555;margin-bottom:8px}
  table{width:100%;border-collapse:collapse}
  th,td{padding:4px 6px;border:1px solid #ccc;text-align:left;vertical-align:top}
  thead th{background:#f2f2f2}
  .text-right{text-align:right}.text-center{text-align:center}
  .font-mono{font-variant-numeric:tabular-nums}.font-semibold,.font-medium,tfoot td{font-weight:600}
  .text-muted-foreground{color:#666}.whitespace-nowrap{white-space:nowrap}
  button{all:unset}svg{display:none}
  .ml-2{margin-left:6px}.mr-1\\.5{margin-right:6px}.uppercase{text-transform:uppercase;font-size:9px;color:#666}
  .printed{margin-top:10px;color:#888;font-size:10px}
  @page{margin:12mm}
</style></head><body>
<div class="head"><h1>${esc(company.name)}</h1>${details ? `<div class="d">${details}</div>` : ''}</div>
<h2>${esc(title)}</h2>${subtitle ? `<div class="sub">${esc(subtitle)}</div>` : ''}
${body}
<div class="printed">Printed ${esc(new Date().toLocaleString())}</div>
</body></html>`;
}

// element: the DOM node to print (its HTML is copied).
export function printSection({ company, title, subtitle, element }) {
  if (!element) return false;
  const w = window.open('', '_blank', 'width=1000,height=750');
  if (!w) return false;
  w.document.write(sectionHtml({ company, title, subtitle, body: element.innerHTML }));
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 300);
  return true;
}
