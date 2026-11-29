// Which Ledger tab an account belongs to. The app's own (system) accounts sit
// with the work that fills them — buying, selling, expenses — and what is
// left (cash, bank, wages and taxes owed, opening equity…) is "Cash, Bank & Other".
// Accounts a user creates go by their type (purchase = LIABILITY,
// sales = INCOME, expense = EXPENSE — see Ledger createAccount()).

const PURCHASE_SYSTEM = ['Purchase Expenses', 'Purchase Returns', 'Accounts Payable', 'VAT Receivable', 'TDS Payable'];
const SALES_SYSTEM = ['Sales Revenue', 'Sales Returns', 'Accounts Receivable', 'VAT Payable', 'TDS Receivable'];
const USER_TYPE_TAB = { LIABILITY: 'purchase', INCOME: 'sales', EXPENSE: 'expense' };

export function ledgerTabFor(account) {
  const name = account?.account_name || '';
  const type = String(account?.account_type || '').toUpperCase();
  if (account?.is_system) {
    if (PURCHASE_SYSTEM.includes(name)) return 'purchase';
    if (SALES_SYSTEM.includes(name)) return 'sales';
    if (type === 'EXPENSE') return 'expense';
    return 'system';
  }
  return USER_TYPE_TAB[type] || 'system';
}
