import { describe, it, expect } from 'vitest';
import { salePhone, saleEmail, saleWhatsappText, saleWhatsappUrl } from './saleShare';

const row = {
  invoice_number: 'INV-0007', client_name: 'Ram Kirana', client_contact: '9841234567', is_vat: true,
  total_amount: '2260', paid_amount: '1000', due_date: '2026-12-31T00:00:00.000Z',
  items: [{ description: 'Rice 25kg', quantity: '2', unit: 'Bag' }],
  client: { phone: '9800000000', email: 'ram@example.com' },
};

describe('sending a sales bill', () => {
  it('picks the phone and email', () => {
    expect(salePhone(row)).toBe('9841234567');
    expect(salePhone({ client: { phone: '9800000000' } })).toBe('9800000000');
    expect(saleEmail(row)).toBe('ram@example.com');
    expect(saleEmail({ client_contact: 'a@b.np', client: { email: 'x@y.np' } })).toBe('a@b.np');
    expect(saleEmail({})).toBe('');
  });

  it('writes the WhatsApp message with total, received and due', () => {
    const text = saleWhatsappText(row, 'My Shop');
    expect(text).toContain('Namaste Ram Kirana,');
    expect(text).toContain('Here is your bill INV-0007 (My Shop).');
    expect(text).toContain('• Rice 25kg — 2 Bag');
    expect(text).toContain('Total: NPR 2,260.00 (incl. VAT)');
    expect(text).toContain('Received: NPR 1,000.00');
    expect(text).toContain('Amount due: NPR 1,260.00 · Due by 2026-12-31');
    expect(saleWhatsappText({ ...row, paid_amount: '2260' })).not.toContain('Amount due');
  });

  it('opens WhatsApp to the Nepal number', () => {
    expect(saleWhatsappUrl(row, 'My Shop')).toMatch(/^https:\/\/wa\.me\/9779841234567\?text=Namaste/);
  });
});

describe('quotationEmailTo', () => {
  it('a typed email on the quotation first, then the saved client\'s', async () => {
    const { quotationEmailTo } = await import('./saleShare');
    const clients = [{ id: 'c1', email: 'gopal@example.com' }];
    expect(quotationEmailTo({ clientContact: 'sita@example.com', clientId: 'c1' }, clients)).toBe('sita@example.com');
    expect(quotationEmailTo({ clientContact: '9800000000', clientId: 'c1' }, clients)).toBe('gopal@example.com');
    expect(quotationEmailTo({ client_contact: '9800000000', client_id: 'c1' }, clients)).toBe('gopal@example.com');
    expect(quotationEmailTo({ clientContact: '' }, clients)).toBe('');
    expect(quotationEmailTo(null, null)).toBe('');
  });
});
