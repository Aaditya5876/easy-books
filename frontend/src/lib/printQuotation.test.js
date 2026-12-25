import { describe, it, expect } from 'vitest';
import { quotationHtml, invoiceHtml, invoiceQrText, letterHtml, whatsappNumber, whatsappText, whatsappUrl } from './printQuotation';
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

describe('invoice print with the company design', () => {
  const sale = {
    invoiceNumber: 'INV/2083-84/0007', clientName: 'Sita <i>', clientPanVat: '601234567', dateAd: '2026-12-05T00:00:00.000Z', dateBs: '2083-08-19',
    isVat: true, subtotal: '1000', discountTotal: '0', laborCharges: '0', vatAmount: '130', totalAmount: '1130', paidAmount: '500',
    items: [{ description: 'Sugar', quantity: '10', unit: 'kg', unitPrice: '100', discountPercent: '0', lineTotal: '1000' }],
    company: { name: 'JBL Retail', panVat: '600000001' },
    design: { accentColor: '#1f3a8a', invoiceTerms: 'No returns after 7 days', bankDetails: 'Nabil Bank A/c 001', footerNote: 'Thank you!', showSignature: true, signatureLabel: 'For JBL' },
  };

  it('a VAT bill prints as TAX INVOICE with both PANs, VAT, paid and balance', () => {
    const html = invoiceHtml(sale);
    for (const text of ['TAX INVOICE', 'INV/2083-84/0007', 'PAN/VAT: 600000001', 'PAN/VAT: 601234567', 'VAT (13%)', 'NPR 130.00', 'NPR 1,130.00', 'NPR 630.00', '2083-08-19']) {
      expect(html).toContain(text);
    }
    expect(html).toContain('Sita &lt;i&gt;');
    expect(html).not.toContain('COPY');
  });

  it('the design shows: colour, terms, payment details, footer, signature; a reprint says COPY', () => {
    const html = invoiceHtml(sale, {}, { copy: true });
    for (const text of ['#1f3a8a', 'No returns after 7 days', 'Nabil Bank A/c 001', 'Thank you!', 'For JBL', 'COPY']) expect(html).toContain(text);
    expect(invoiceHtml({ ...sale, isVat: false, design: {} })).toContain('>INVOICE<');
  });

  it('a bad colour falls back to the default; quotation terms stay off invoices', () => {
    const html = invoiceHtml({ ...sale, design: { accentColor: 'red;}</style><script>', quotationTerms: 'Quote only' } });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('Quote only');
  });

  it('a VAT bill with a VAT-exempt line marks it and shows taxable and exempt totals', () => {
    const mixed = {
      ...sale, subtotal: '1500', vatAmount: '130', totalAmount: '1630', taxableAmount: '1000', exemptAmount: '500',
      items: [...sale.items, { description: 'Rice', quantity: '5', unit: 'kg', unitPrice: '100', discountPercent: '0', lineTotal: '500', vatExempt: true }],
    };
    const html = invoiceHtml(mixed);
    expect(html).toContain('Rice <small>(VAT exempt)</small>');
    expect(html).not.toContain('Sugar <small>');
    expect(html).toContain('Taxable amount');
    expect(html).toContain('NPR 1,000.00');
    expect(html).toContain('VAT-exempt amount');
    expect(html).toContain('NPR 500.00');
    // A bill with nothing exempt keeps today's look.
    expect(invoiceHtml(sale)).not.toContain('VAT-exempt amount');
    // A non-VAT bill never marks lines (all of it is outside VAT).
    expect(invoiceHtml({ ...mixed, isVat: false })).not.toContain('(VAT exempt)');
  });

  it('an NPR export with a taxed service: its goods print as zero-rated, not exempt', () => {
    const exp = {
      ...sale, isExport: true, subtotal: '1500', vatAmount: '65', totalAmount: '1565', taxableAmount: '500', exemptAmount: '1000',
      items: [{ description: 'Tea', quantity: '2', unitPrice: '500', lineTotal: '1000', vatExempt: true }, { description: 'Packing', quantity: '1', unitPrice: '500', lineTotal: '500' }],
    };
    const html = invoiceHtml(exp);
    expect(html).toContain('Tea <small>(Zero-rated (export))</small>');
    expect(html).toContain('Zero-rated (export) amount');
    expect(html).not.toContain('VAT exempt');
  });
});

// IRD invoice notice (7 Sep 2026): total in words, payment method, a QR code
// to check the bill, HS code, original / copy number; a cancelled bill says so.
describe('invoice requirements (IRD notice)', () => {
  const sale = {
    id: 's1', invoiceNumber: 'VAT-0007', clientName: 'Sita', clientPanVat: '601234567', dateAd: '2026-12-05T00:00:00.000Z', dateBs: '2083-08-19',
    isVat: true, subtotal: '1000', discountTotal: '0', laborCharges: '0', vatAmount: '130', totalAmount: '1130', paidAmount: '0', paymentMethod: 'CASH',
    items: [{ description: 'Tea', quantity: '2', unit: 'kg', unitPrice: '500', lineTotal: '1000', hsCode: '0902.30' }],
    company: { name: 'JBL Retail', panVat: '600000001', irdBillingApprovalNumber: 'IRD-EB-2083-118' },
    design: {},
  };

  it('prints the total in words and how it was paid', () => {
    const html = invoiceHtml(sale);
    expect(html).toContain('Rupees One Thousand One Hundred Thirty Only');
    expect(html).toContain('Payment:</b> Cash');
    expect(invoiceHtml({ ...sale, paymentMethod: 'CREDIT' })).toContain('Payment:</b> Credit');
    expect(invoiceHtml({ ...sale, paymentMethod: 'BANK_TRANSFER' })).toContain('Payment:</b> Bank transfer');
  });

  it('a QR code carries seller PAN, buyer PAN, number, BS date, total and VAT', () => {
    expect(invoiceQrText(sale)).toBe('SellerPAN:600000001|BuyerPAN:601234567|Invoice:VAT-0007|DateBS:2083-08-19|Total:1130.00|VAT:130.00');
    const html = invoiceHtml(sale);
    expect(html).toMatch(/<svg[^>]*class="qr"/);
    // A quotation is not a bill: no QR, no words.
    expect(quotationHtml({ ...sale, quotationNumber: 'Q-1' })).not.toContain('class="qr"');
  });

  it('a line shows its HS code; the header shows the IRD e-billing approval number', () => {
    const html = invoiceHtml(sale);
    expect(html).toContain('HS 0902.30');
    expect(html).toContain('IRD approval no.: IRD-EB-2083-118');
    expect(invoiceHtml({ ...sale, company: { name: 'X' } })).not.toContain('IRD approval');
  });

  it('the first print is the original; later prints are numbered copies', () => {
    expect(invoiceHtml(sale, {}, { copyNumber: 0 })).not.toContain('COPY');
    expect(invoiceHtml(sale, {}, { copyNumber: 2 })).toContain('COPY OF ORIGINAL — 2');
  });

  it('a cancelled bill prints with a CANCELLED mark', () => {
    expect(invoiceHtml({ ...sale, status: 'CANCELLED' })).toContain('class="void"');
    expect(invoiceHtml(sale)).not.toContain('class="void"');
  });
});

describe('letter on the letterhead', () => {
  const company = { name: 'JBL Retail', address: 'Baglung', panVat: '600000001' };
  it('prints the letterhead, date (AD and BS), to, subject, body and signer; typed text stays text', () => {
    const html = letterHtml({
      refNo: '2083/84-12', dateAd: '2026-12-05', to: 'The Manager <b>', address: 'Nabil Bank\nBaglung', subject: 'Statement request',
      body: 'Please send our statement.\nThank you.', signerName: 'Ram Thapa', signerTitle: 'Proprietor', company,
      design: { accentColor: '#1f3a8a', footerNote: 'Baglung-2, Nepal' },
    });
    for (const text of ['JBL Retail', 'PAN: 600000001', '2083/84-12', '2026-12-05', '2083-08-19', 'Statement request', 'Please send our statement.<br>Thank you.', 'Ram Thapa', 'Proprietor', '#1f3a8a', 'Baglung-2, Nepal', 'Nabil Bank<br>Baglung']) {
      expect(html).toContain(text);
    }
    expect(html).toContain('The Manager &lt;b&gt;');
  });

  it('a form prints its title as the heading', () => {
    expect(letterHtml({ title: 'Delivery Note', body: 'x', company })).toContain('<h2>Delivery Note</h2>');
  });
});
