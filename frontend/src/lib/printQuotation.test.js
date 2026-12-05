import { describe, it, expect } from 'vitest';
import { quotationHtml, whatsappNumber, whatsappText, whatsappUrl } from './printQuotation';
import { remarksFor, toQuotationPayload } from './quotations';

const q = {
  quotationNumber: 'JBL/QT/2083-84/0001', clientName: 'Ram <b>', clientContact: '9841 234567', dateAd: '2026-12-05T00:00:00.000Z',
  validUntil: '2026-12-20T00:00:00.000Z', isVat: true, subtotal: '750', discountTotal: '0', laborCharges: '0', vatAmount: '97.5', totalAmount: '847.5',
  items: [{ description: 'Rice <script>', quantity: 5, unit: 'kg', unitPrice: 150 }], company: { name: 'JBL Retail', panVat: '600000001' },
};

describe('quotation print and share', () => {
  it('prints the company, number, items and total — typed text stays text', () => {
    const html = quotationHtml(q);
    expect(html).toContain('JBL Retail');
    expect(html).toContain('JBL/QT/2083-84/0001');
    expect(html).toContain('NPR 847.50');
    expect(html).toContain('Rice &lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).toContain('Ram &lt;b&gt;');
  });

  it('Nepal mobiles get 977; short or empty numbers let WhatsApp ask', () => {
    expect(whatsappNumber('9841 234567')).toBe('9779841234567');
    expect(whatsappNumber('+977-9801234567')).toBe('9779801234567');
    expect(whatsappNumber('01-4412345')).toBe('');
    expect(whatsappNumber(null)).toBe('');
  });

  it('the WhatsApp message has the number, items, total and validity', () => {
    const text = whatsappText(q);
    expect(text).toContain('JBL/QT/2083-84/0001 (JBL Retail)');
    expect(text).toContain('• Rice <script> — 5 kg');
    expect(text).toContain('Total: NPR 847.50 (incl. VAT)');
    expect(text).toContain('Valid until: 2026-12-20');
    expect(whatsappUrl(q)).toMatch(/^https:\/\/wa\.me\/9779841234567\?text=/);
  });

  it('"Billed" can only come from turning the quote into a sale', () => {
    expect(remarksFor({ status: 'ACTIVE', remark: 'QUOTED' })).not.toContain('BILLED');
    expect(remarksFor({ status: 'CONVERTED', remark: 'BILLED' })).toContain('BILLED');
    expect(toQuotationPayload({ remark: 'BILLED', items: [], labor_items: [] }).remark).toBe('QUOTED');
  });
});
