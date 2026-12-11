import { describe, it, expect, vi } from 'vitest';

vi.mock('@/api', () => ({ companyApi: {} }));
vi.mock('@/lib/companyContext', () => ({ getActiveCompanyId: () => 'c1' }));
const { sectionHtml } = await import('./printSection');

describe('sectionHtml — a printed statement / summary', () => {
  it('heads the page with the company and the title; typed text is escaped', () => {
    const html = sectionHtml({
      company: { name: 'Ram <Traders>', address: 'Baglung', panVat: '609876543' },
      title: 'Hari — Statement', subtitle: 'Fiscal year 2083-84', body: '<table><tr><td>1</td></tr></table>',
    });
    expect(html).toContain('<h1>Ram &lt;Traders&gt;</h1>');
    expect(html).toContain('Baglung · PAN/VAT: 609876543');
    expect(html).toContain('<h2>Hari — Statement</h2>');
    expect(html).toContain('<table><tr><td>1</td></tr></table>');
  });
});
