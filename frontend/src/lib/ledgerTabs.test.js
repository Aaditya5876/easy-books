import { describe, it, expect } from 'vitest';
import { ledgerTabFor } from './ledgerTabs';

const sys = (account_name, account_type) => ({ account_name, account_type, is_system: true });

describe('ledgerTabFor', () => {
  it('buying accounts go to Purchase', () => {
    for (const n of ['Purchase Expenses', 'Accounts Payable', 'VAT Receivable', 'TDS Payable', 'Purchase Returns']) {
      expect(ledgerTabFor(sys(n, 'ASSET'))).toBe('purchase');
    }
  });
  it('selling accounts go to Sales', () => {
    for (const n of ['Sales Revenue', 'Accounts Receivable', 'VAT Payable', 'TDS Receivable', 'Sales Returns']) {
      expect(ledgerTabFor(sys(n, 'INCOME'))).toBe('sales');
    }
  });
  it('other system expenses go to Expenses', () => {
    expect(ledgerTabFor(sys('Salary Expense', 'EXPENSE'))).toBe('expense');
    expect(ledgerTabFor(sys('SSF Expense', 'EXPENSE'))).toBe('expense');
  });
  it('cash, bank and the rest stay in Cash, Bank & Other', () => {
    for (const [n, ty] of [['Cash in Hand', 'ASSET'], ['Bank Account', 'ASSET'], ['Salary Payable', 'LIABILITY'], ['Tax Payable', 'LIABILITY'], ['Opening Balance Equity', 'EQUITY']]) {
      expect(ledgerTabFor(sys(n, ty))).toBe('system');
    }
  });
  it("a user's own accounts go by their type", () => {
    expect(ledgerTabFor({ account_name: 'Himal Traders', account_type: 'LIABILITY' })).toBe('purchase');
    expect(ledgerTabFor({ account_name: 'Counter sales', account_type: 'INCOME' })).toBe('sales');
    expect(ledgerTabFor({ account_name: 'Shop Rent', account_type: 'EXPENSE' })).toBe('expense');
  });
});
