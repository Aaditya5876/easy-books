import apiClient from './client';

const companyId = () => localStorage.getItem('easybooks_active_company') || '';

// Auth
export const authApi = {
  login: (data: { email: string; password: string }) => apiClient.post('/api/v1/auth/login', data),
  register: (data: object) => apiClient.post('/api/v1/auth/register', data),
  verifyOtp: (email: string, otp: string) => apiClient.post('/api/v1/auth/verify-otp', { email, otp }),
  resendOtp: (email: string) => apiClient.post('/api/v1/auth/resend-otp', { email }),
  // "Enter your password to continue" prompts — 403 if wrong, 429 if locked.
  verifyPassword: (password: string) => apiClient.post('/api/v1/auth/verify-password', { password }),
  changePassword: (currentPassword: string, newPassword: string) =>
    apiClient.post('/api/v1/auth/change-password', { currentPassword, newPassword }),
  logout: () => apiClient.post('/api/v1/auth/logout'),
  me: () => apiClient.get('/api/v1/auth/me'),
  refresh: () => apiClient.post('/api/v1/auth/refresh'),
  // Login-page quick attendance — validates credentials and marks the check
  // in/out without starting a session (no redirect into the app).
  quickAttendance: (email: string, password: string, action: 'IN' | 'OUT') =>
    apiClient.post('/api/v1/auth/quick-attendance', { email, password, action }),
};

// Inventory
export const inventoryApi = {
  list: () => apiClient.get('/api/v1/inventory', { params: { companyId: companyId() } }),
  get: (id: string) => apiClient.get(`/api/v1/inventory/${id}`, { params: { companyId: companyId() } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/inventory', data, config),
  update: (id: string, data: object) => apiClient.put(`/api/v1/inventory/${id}`, data, { params: { companyId: companyId() } }),
  remove: (id: string) => apiClient.delete(`/api/v1/inventory/${id}`, { params: { companyId: companyId() } }),
  adjust: (id: string, data: { adjustmentType: string; quantityChange: number; reason: string }) =>
    apiClient.patch(`/api/v1/inventory/${id}/adjust`, data, { params: { companyId: companyId() } }),
  getAdjustments: (id: string) =>
    apiClient.get(`/api/v1/inventory/${id}/adjustments`, { params: { companyId: companyId() } }),
};

// Sales
export const salesApi = {
  // A saved bill with the letterhead and print design (reprint / PDF).
  print: (id: string) => apiClient.get(`/api/v1/sales/${id}/print`, { params: { companyId: companyId() } }),
  // Count a print of the bill: { printCount } — 1 = the original, more = copies.
  printed: (id: string) => apiClient.post(`/api/v1/sales/${id}/printed`, {}, { params: { companyId: companyId() } }),
  list: () => apiClient.get('/api/v1/sales', { params: { companyId: companyId() } }),
  // Dashboard reminder: overdue and due-this-week money clients still owe.
  toCollect: () => apiClient.get('/api/v1/sales/to-collect', { params: { companyId: companyId() } }),
  get: (id: string) => apiClient.get(`/api/v1/sales/${id}`, { params: { companyId: companyId() } }),
  // Email a saved bill to the customer: { to, note? }.
  // pdf: base64 of the printed bill (lib/documentPdf), attached to the email.
  email: (id: string, data: { to: string; note?: string; pdf?: string }) => apiClient.post(`/api/v1/sales/${id}/email`, data, { params: { companyId: companyId() } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/sales', data, config),
  update: (id: string, data: object) => apiClient.put(`/api/v1/sales/${id}`, data, { params: { companyId: companyId() } }),
  // Issued bills are never deleted (VAT Act s.29): cancelled with a reason, kept on record.
  cancel: (id: string, reason: string) => apiClient.post(`/api/v1/sales/${id}/cancel`, { reason }, { params: { companyId: companyId() } }),
  // { amount, paymentMethod, dateAd, referenceNumber? } — pass { idempotencyKey } so a retry never records it twice.
  recordPayment: (id: string, data: object, config?: object) =>
    apiClient.post(`/api/v1/sales/${id}/payment`, data, { ...config, params: { companyId: companyId() } }),
};

// Transactions → Purchase Account / Sales Account: pay a vendor / receive from
// a client, spread over the opening balance and bills (oldest first, or the
// ones given in allocations: [{ billId | 'OPENING', amount }]).
export const partyPaymentApi = {
  list: () => apiClient.get('/api/v1/party-payments', { params: { companyId: companyId() } }),
  // kind: 'VENDOR' | 'CLIENT'
  outstanding: (kind: string, partyId: string) => apiClient.get('/api/v1/party-payments/outstanding', { params: { companyId: companyId(), kind, partyId } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/party-payments', data, { ...config, params: { companyId: companyId() } }),
  remove: (groupId: string) => apiClient.delete(`/api/v1/party-payments/${groupId}`, { params: { companyId: companyId() } }),
};

// Purchases
export const purchaseApi = {
  list: () => apiClient.get('/api/v1/purchases', { params: { companyId: companyId() } }),
  // Dashboard reminder: overdue and due-this-week bills still to pay.
  toPay: () => apiClient.get('/api/v1/purchases/to-pay', { params: { companyId: companyId() } }),
  // Dashboard: unpaid VAT bills near their 180-day VAT claim deadline, and credit lost this fiscal year.
  vatCreditAtRisk: () => apiClient.get('/api/v1/purchases/vat-credit-at-risk', { params: { companyId: companyId() } }),
  get: (id: string) => apiClient.get(`/api/v1/purchases/${id}`, { params: { companyId: companyId() } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/purchases', data, config),
  update: (id: string, data: object) => apiClient.put(`/api/v1/purchases/${id}`, data, { params: { companyId: companyId() } }),
  // Issued bills are never deleted (VAT Act s.29): cancelled with a reason, kept on record.
  cancel: (id: string, reason: string) => apiClient.post(`/api/v1/purchases/${id}/cancel`, { reason }, { params: { companyId: companyId() } }),
  // { amount, paymentMethod, dateAd, referenceNumber? } — pass { idempotencyKey } so a retry never records it twice.
  recordPayment: (id: string, data: object, config?: object) =>
    apiClient.post(`/api/v1/purchases/${id}/payment`, data, { ...config, params: { companyId: companyId() } }),
};

// Returns against a bill: credit notes (sales) and debit notes (purchases).
// create body: { salesOrderId | purchaseOrderId, dateAd, reason, lines?: [{ orderItemId, quantity }], amount?, refund?: { amount, paymentMethod } }
export const creditNoteApi = {
  listForBill: (salesOrderId: string) => apiClient.get('/api/v1/credit-notes', { params: { companyId: companyId(), salesOrderId } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/credit-notes', data, { ...config, params: { companyId: companyId() } }),
  cancel: (id: string, reason: string) => apiClient.patch(`/api/v1/credit-notes/${id}/cancel`, { reason }, { params: { companyId: companyId() } }),
};
export const debitNoteApi = {
  listForBill: (purchaseOrderId: string) => apiClient.get('/api/v1/debit-notes', { params: { companyId: companyId(), purchaseOrderId } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/debit-notes', data, { ...config, params: { companyId: companyId() } }),
  cancel: (id: string, reason: string) => apiClient.patch(`/api/v1/debit-notes/${id}/cancel`, { reason }, { params: { companyId: companyId() } }),
};

// Clients
export const clientApi = {
  list: () => apiClient.get('/api/v1/clients', { params: { companyId: companyId() } }),
  get: (id: string) => apiClient.get(`/api/v1/clients/${id}`, { params: { companyId: companyId() } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/clients', data, config),
  update: (id: string, data: object) => apiClient.put(`/api/v1/clients/${id}`, data, { params: { companyId: companyId() } }),
  remove: (id: string) => apiClient.delete(`/api/v1/clients/${id}`, { params: { companyId: companyId() } }),
  // Opening balance, bills, payments and returns with a running balance.
  // period: { dateFrom, dateTo } (AD 'YYYY-MM-DD'); earlier lines come back as "Balance brought forward".
  statement: (id: string, period: { dateFrom?: string; dateTo?: string } = {}) => apiClient.get(`/api/v1/clients/${id}/statement`, { params: { companyId: companyId(), ...period } }),
};

// Vendors
export const vendorApi = {
  list: () => apiClient.get('/api/v1/vendors', { params: { companyId: companyId() } }),
  get: (id: string) => apiClient.get(`/api/v1/vendors/${id}`, { params: { companyId: companyId() } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/vendors', data, config),
  update: (id: string, data: object) => apiClient.put(`/api/v1/vendors/${id}`, data, { params: { companyId: companyId() } }),
  remove: (id: string) => apiClient.delete(`/api/v1/vendors/${id}`, { params: { companyId: companyId() } }),
  // Opening balance, bills, payments and returns with a running balance.
  statement: (id: string, period: { dateFrom?: string; dateTo?: string } = {}) => apiClient.get(`/api/v1/vendors/${id}/statement`, { params: { companyId: companyId(), ...period } }),
};

// Employees
export const employeeApi = {
  list: () => apiClient.get('/api/v1/employees', { params: { companyId: companyId() } }),
  // Name-only listing — safe for roles (TEACHER, plain STAFF) that shouldn't
  // see salary/PAN/bank data but still need to resolve/pick an employee by name.
  directory: () => apiClient.get('/api/v1/employees/directory', { params: { companyId: companyId() } }),
  get: (id: string) => apiClient.get(`/api/v1/employees/${id}`, { params: { companyId: companyId() } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/employees', data, config),
  update: (id: string, data: object) => apiClient.put(`/api/v1/employees/${id}`, data, { params: { companyId: companyId() } }),
  remove: (id: string) => apiClient.delete(`/api/v1/employees/${id}`, { params: { companyId: companyId() } }),
};

// Attendance
export const attendanceApi = {
  list: (employeeId?: string) => apiClient.get('/api/v1/attendance', { params: { companyId: companyId(), employeeId } }),
  get: (id: string) => apiClient.get(`/api/v1/attendance/${id}`, { params: { companyId: companyId() } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/attendance', data, config),
  update: (id: string, data: object) => apiClient.put(`/api/v1/attendance/${id}`, data, { params: { companyId: companyId() } }),
  remove: (id: string) => apiClient.delete(`/api/v1/attendance/${id}`, { params: { companyId: companyId() } }),
  // Self-service — open to every role, unlike the HR endpoints above.
  selfToday: () => apiClient.get('/api/v1/attendance/self/today', { params: { companyId: companyId() } }),
  selfMark: (action: 'IN' | 'OUT') => apiClient.post('/api/v1/attendance/self', { action }, { params: { companyId: companyId() } }),
};

// Leave
export const leaveApi = {
  // Self-service — open to every role.
  selfContext: () => apiClient.get('/api/v1/leave/self/context', { params: { companyId: companyId() } }),
  selfRequests: () => apiClient.get('/api/v1/leave/self/requests', { params: { companyId: companyId() } }),
  // attachments: medical certificate / proof (this company's upload urls), kept on the request only.
  applySelf: (data: { leaveTypeId: string; startDate: string; endDate: string; reason?: string; halfDay?: boolean; attachments?: string[] }) =>
    apiClient.post('/api/v1/leave/self/requests', data, { params: { companyId: companyId() } }),
  // Working days, paid and unpaid days of a leave before asking for it.
  previewSelf: (data: { leaveTypeId: string; startDate: string; endDate: string; halfDay?: boolean }) =>
    apiClient.post('/api/v1/leave/self/preview', data, { params: { companyId: companyId() } }),
  // Holidays — everyone reads; ADMIN / ACCOUNTANT / HR staff manage.
  listHolidays: (year?: string) => apiClient.get('/api/v1/leave/holidays', { params: { companyId: companyId(), year } }),
  createHoliday: (data: { date: string; name: string }) => apiClient.post('/api/v1/leave/holidays', data, { params: { companyId: companyId() } }),
  removeHoliday: (id: string) => apiClient.delete(`/api/v1/leave/holidays/${id}`, { params: { companyId: companyId() } }),
  cancelSelf: (id: string) => apiClient.patch(`/api/v1/leave/self/requests/${id}/cancel`, {}, { params: { companyId: companyId() } }),
  // Leave types — ADMIN manages, everyone can list (needed to populate the apply form).
  listTypes: () => apiClient.get('/api/v1/leave/types', { params: { companyId: companyId() } }),
  createType: (data: { name: string; daysPerYear: number; isPaid?: boolean }) =>
    apiClient.post('/api/v1/leave/types', data, { params: { companyId: companyId() } }),
  updateType: (id: string, data: object) => apiClient.put(`/api/v1/leave/types/${id}`, data, { params: { companyId: companyId() } }),
  removeType: (id: string) => apiClient.delete(`/api/v1/leave/types/${id}`, { params: { companyId: companyId() } }),
  // HR approvals — ACCOUNTANT/ADMIN.
  listRequests: (params?: { employeeId?: string; status?: string }) =>
    apiClient.get('/api/v1/leave/requests', { params: { companyId: companyId(), ...params } }),
  approve: (id: string) => apiClient.patch(`/api/v1/leave/requests/${id}/approve`, {}, { params: { companyId: companyId() } }),
  // Balances — ACCOUNTANT/ADMIN override one employee's yearly allowance.
  balances: (employeeId: string) => apiClient.get(`/api/v1/leave/balances/${employeeId}`, { params: { companyId: companyId() } }),
  allocate: (data: { employeeId: string; leaveTypeId: string; fiscalYear: string; totalDays: number }) =>
    apiClient.post('/api/v1/leave/balances/allocate', data, { params: { companyId: companyId() } }),
  reject: (id: string) => apiClient.patch(`/api/v1/leave/requests/${id}/reject`, {}, { params: { companyId: companyId() } }),
};

// Payroll
export const payrollApi = {
  summary: (month: string) => apiClient.get('/api/v1/payroll/summary', { params: { companyId: companyId(), month } }),
  calculate: (employeeId: string, month: string) =>
    apiClient.post('/api/v1/payroll/calculate', { companyId: companyId(), employeeId, month }),
  process: (month: string) => apiClient.post('/api/v1/payroll/process', { companyId: companyId(), month }),
  // pay: { paymentMethod: CASH | BANK_TRANSFER | QR, bankAccountId? }
  markPaid: (id: string, pay: object = {}) => apiClient.patch(`/api/v1/payroll/${id}/mark-paid`, pay, { params: { companyId: companyId() } }),
  // "Pay all": every worked-out, not-on-hold payslip of the month.
  payMonth: (month: string, pay: object = {}) => apiClient.post('/api/v1/payroll/pay-month', { month, ...pay }, { params: { companyId: companyId() } }),
  setHold: (id: string, isOnHold: boolean, holdReason?: string) =>
    apiClient.patch(`/api/v1/payroll/${id}/hold`, { isOnHold, holdReason }, { params: { companyId: companyId() } }),
  adjust: (id: string, otherDeductions: number) =>
    apiClient.patch(`/api/v1/payroll/${id}/adjust`, { otherDeductions }, { params: { companyId: companyId() } }),
  gratuity: (employeeId: string) => apiClient.get('/api/v1/payroll/gratuity', { params: { companyId: companyId(), employeeId } }),
};

// Ledger
// TDS kept back (e-TDS report) and tax deposited with IRD.
export const tdsApi = {
  report: (month: string) => apiClient.get('/api/v1/tds/report', { params: { companyId: companyId(), month } }),
  deposit: (data: object, config?: object) => apiClient.post('/api/v1/tds/deposit', data, { ...(config || {}), params: { companyId: companyId() } }),
};

export const ledgerApi = {
  // Bills / expenses / cash book with totals, and one voucher's Dr/Cr lines.
  vouchers: {
    list: (params: { kind: string; month?: string; q?: string; status?: string; page?: number; pageSize?: number }) => apiClient.get('/api/v1/ledger/vouchers', { params: { companyId: companyId(), ...params } }),
    detail: (refType: string, refId: string) => apiClient.get('/api/v1/ledger/vouchers/detail', { params: { companyId: companyId(), refType, refId } }),
  },
  accounts: {
    list: () => apiClient.get('/api/v1/ledger/accounts', { params: { companyId: companyId() } }),
    get: (id: string) => apiClient.get(`/api/v1/ledger/accounts/${id}`, { params: { companyId: companyId() } }),
    // The account's own entries with the party of each line (paged, searchable).
    entries: (id: string, params: { q?: string; page?: number; pageSize?: number } = {}) => apiClient.get(`/api/v1/ledger/accounts/${id}/entries`, { params: { companyId: companyId(), ...params } }),
    create: (data: object, config?: object) => apiClient.post('/api/v1/ledger/accounts', data, config),
    update: (id: string, data: object) => apiClient.put(`/api/v1/ledger/accounts/${id}`, data, { params: { companyId: companyId() } }),
    remove: (id: string) => apiClient.delete(`/api/v1/ledger/accounts/${id}`, { params: { companyId: companyId() } }),
    toggleHidden: (id: string, password: string) =>
      apiClient.post(`/api/v1/ledger/accounts/${id}/toggle-hidden`, { password }, { params: { companyId: companyId() } }),
    searchHidden: (accountName: string, password: string) =>
      apiClient.post('/api/v1/ledger/accounts/hidden/search', { accountName, password }, { params: { companyId: companyId() } }),
    removeHidden: (id: string, password: string) =>
      apiClient.delete(`/api/v1/ledger/accounts/${id}/hidden`, { data: { password }, params: { companyId: companyId() } }),
  },
  entries: {
    list: (accountId?: string) => apiClient.get('/api/v1/ledger/entries', { params: { companyId: companyId(), accountId } }),
    get: (id: string) => apiClient.get(`/api/v1/ledger/entries/${id}`, { params: { companyId: companyId() } }),
    // Always a balanced double-entry pair — backend creates both the debit and credit rows atomically.
    createJournal: (data: { debitAccountId: string; creditAccountId: string; amount: number; dateAd: string; description?: string }) =>
      apiClient.post('/api/v1/ledger/entries', { ...data, companyId: companyId() }),
    remove: (id: string) => apiClient.delete(`/api/v1/ledger/entries/${id}`, { params: { companyId: companyId() } }),
  },
};

// Transactions
export const transactionApi = {
  list: () => apiClient.get('/api/v1/transactions', { params: { companyId: companyId() } }),
  get: (id: string) => apiClient.get(`/api/v1/transactions/${id}`, { params: { companyId: companyId() } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/transactions', data, config),
  update: (id: string, data: object) => apiClient.put(`/api/v1/transactions/${id}`, data, { params: { companyId: companyId() } }),
  remove: (id: string) => apiClient.delete(`/api/v1/transactions/${id}`, { params: { companyId: companyId() } }),
};

// Quotations
export const quotationApi = {
  list: () => apiClient.get('/api/v1/quotations', { params: { companyId: companyId() } }),
  get: (id: string) => apiClient.get(`/api/v1/quotations/${id}`, { params: { companyId: companyId() } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/quotations', data, config),
  update: (id: string, data: object) => apiClient.put(`/api/v1/quotations/${id}`, data, { params: { companyId: companyId() } }),
  remove: (id: string) => apiClient.delete(`/api/v1/quotations/${id}`, { params: { companyId: companyId() } }),
  // body: { dueDate?, tdsRate?, acceptExpired? } — see the backend convertToSalesOrder.
  convert: (id: string, body: object = {}) => apiClient.post(`/api/v1/quotations/${id}/convert`, body, { params: { companyId: companyId() } }),
  // The quotation with the company letterhead, for print / PDF / WhatsApp.
  print: (id: string) => apiClient.get(`/api/v1/quotations/${id}/print`, { params: { companyId: companyId() } }),
  // Email to the client; pdf: base64 of the printed quotation (lib/documentPdf).
  email: (id: string, data: { to: string; note?: string; pdf?: string }) => apiClient.post(`/api/v1/quotations/${id}/email`, data, { params: { companyId: companyId() } }),
};

// Memos
export const memoApi = {
  list: () => apiClient.get('/api/v1/memos', { params: { companyId: companyId() } }),
  get: (id: string) => apiClient.get(`/api/v1/memos/${id}`, { params: { companyId: companyId() } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/memos', data, config),
  update: (id: string, data: object) => apiClient.put(`/api/v1/memos/${id}`, data, { params: { companyId: companyId() } }),
  remove: (id: string) => apiClient.delete(`/api/v1/memos/${id}`, { params: { companyId: companyId() } }),
};

// Bank Accounts
// Fixed assets: bought through a purchase bill, depreciated by "Run depreciation", sold / scrapped by Dispose.
export const fixedAssetApi = {
  list: () => apiClient.get('/api/v1/fixed-assets', { params: { companyId: companyId() } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/fixed-assets', data, { ...config, params: { companyId: companyId() } }),
  update: (id: string, data: object) => apiClient.patch(`/api/v1/fixed-assets/${id}`, data, { params: { companyId: companyId() } }),
  remove: (id: string) => apiClient.delete(`/api/v1/fixed-assets/${id}`, { params: { companyId: companyId() } }),
  previewDepreciation: (asOfDateAd: string) =>
    apiClient.get('/api/v1/fixed-assets/depreciation/preview', { params: { companyId: companyId(), asOfDateAd } }),
  runDepreciation: (asOfDateAd: string) =>
    apiClient.post('/api/v1/fixed-assets/run-depreciation', { asOfDateAd }, { params: { companyId: companyId() } }),
  runs: () => apiClient.get('/api/v1/fixed-assets/depreciation/runs', { params: { companyId: companyId() } }),
  undoLastRun: () => apiClient.post('/api/v1/fixed-assets/depreciation/undo-last', {}, { params: { companyId: companyId() } }),
  dispose: (id: string, data: object) => apiClient.post(`/api/v1/fixed-assets/${id}/dispose`, data, { params: { companyId: companyId() } }),
};

// Bank guarantees given (our bank, margin + commission) and received (a vendor's bank).
export const bankGuaranteeApi = {
  list: (params: { direction?: string; status?: string } = {}) =>
    apiClient.get('/api/v1/bank-guarantees', { params: { companyId: companyId(), ...params } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/bank-guarantees', data, { ...config, params: { companyId: companyId() } }),
  update: (id: string, data: object) => apiClient.patch(`/api/v1/bank-guarantees/${id}`, data, { params: { companyId: companyId() } }),
  extend: (id: string, data: { expiryDateAd: string; commission?: number }) =>
    apiClient.post(`/api/v1/bank-guarantees/${id}/extend`, data, { params: { companyId: companyId() } }),
  release: (id: string) => apiClient.post(`/api/v1/bank-guarantees/${id}/release`, {}, { params: { companyId: companyId() } }),
  expire: (id: string) => apiClient.post(`/api/v1/bank-guarantees/${id}/expire`, {}, { params: { companyId: companyId() } }),
  claim: (id: string, data: { amount: number; dateAd?: string; bankAccountId?: string }) =>
    apiClient.post(`/api/v1/bank-guarantees/${id}/claim`, data, { params: { companyId: companyId() } }),
};

// Cheques from bill payments and transactions: In hand / Issued → Deposited → Cleared, or Bounced / Cancelled.
export const chequeApi = {
  list: (params: { isReceivable?: boolean; status?: string; bankAccountId?: string } = {}) =>
    apiClient.get('/api/v1/cheques', { params: { companyId: companyId(), ...params } }),
  // status: DEPOSITED | CLEARED | BOUNCED | CANCELLED; bankAccountId for deposit / clear.
  setStatus: (id: string, data: { status: string; bankAccountId?: string; notes?: string }) =>
    apiClient.patch(`/api/v1/cheques/${id}/status`, data, { params: { companyId: companyId() } }),
  // The cheque's photo (urls of this company's uploads); [] removes it. Filed in Memo → Supporting Documents.
  setAttachments: (id: string, attachments: string[]) =>
    apiClient.patch(`/api/v1/cheques/${id}/attachments`, { attachments }, { params: { companyId: companyId() } }),
};

export const bankAccountApi = {
  list: () => apiClient.get('/api/v1/bank-accounts', { params: { companyId: companyId() } }),
  get: (id: string) => apiClient.get(`/api/v1/bank-accounts/${id}`, { params: { companyId: companyId() } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/bank-accounts', data, config),
  update: (id: string, data: object) => apiClient.put(`/api/v1/bank-accounts/${id}`, data, { params: { companyId: companyId() } }),
  remove: (id: string) => apiClient.delete(`/api/v1/bank-accounts/${id}`, { params: { companyId: companyId() } }),
};

// Tasks
export const taskApi = {
  list: () => apiClient.get('/api/v1/tasks', { params: { companyId: companyId() } }),
  get: (id: string) => apiClient.get(`/api/v1/tasks/${id}`, { params: { companyId: companyId() } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/tasks', { companyId: companyId(), ...data }, config),
  update: (id: string, data: object) => apiClient.put(`/api/v1/tasks/${id}`, data, { params: { companyId: companyId() } }),
  remove: (id: string) => apiClient.delete(`/api/v1/tasks/${id}`, { params: { companyId: companyId() } }),
  // Everything connected to the job: quotations, purchases, bills, payments, people, documents.
  links: (id: string) => apiClient.get(`/api/v1/tasks/${id}/links`, { params: { companyId: companyId() } }),
};

// Spaces — rooms, tables, beds, chairs… (occupy/reserve, charges, close & bill)
export const spacesApi = {
  list: () => apiClient.get('/api/v1/spaces', { params: { companyId: companyId() } }),
  create: (data: object) => apiClient.post('/api/v1/spaces', { companyId: companyId(), ...data }),
  bulk: (data: object) => apiClient.post('/api/v1/spaces/bulk', { companyId: companyId(), ...data }),
  update: (id: string, data: object) => apiClient.put(`/api/v1/spaces/${id}`, data, { params: { companyId: companyId() } }),
  remove: (id: string) => apiClient.delete(`/api/v1/spaces/${id}`, { params: { companyId: companyId() } }),
  setStatus: (id: string, status: string) => apiClient.patch(`/api/v1/spaces/${id}/status`, { status }, { params: { companyId: companyId() } }),
  start: (id: string, data: object) => apiClient.post(`/api/v1/spaces/${id}/sessions`, data, { params: { companyId: companyId() } }),
  session: (id: string) => apiClient.get(`/api/v1/space-sessions/${id}`, { params: { companyId: companyId() } }),
  history: (spaceId?: string) => apiClient.get('/api/v1/space-sessions', { params: { companyId: companyId(), spaceId } }),
  checkIn: (id: string) => apiClient.post(`/api/v1/space-sessions/${id}/check-in`, {}, { params: { companyId: companyId() } }),
  cancel: (id: string) => apiClient.post(`/api/v1/space-sessions/${id}/cancel`, {}, { params: { companyId: companyId() } }),
  addCharge: (id: string, data: object) => apiClient.post(`/api/v1/space-sessions/${id}/charges`, data, { params: { companyId: companyId() } }),
  removeCharge: (id: string, chargeId: string) => apiClient.delete(`/api/v1/space-sessions/${id}/charges/${chargeId}`, { params: { companyId: companyId() } }),
  // config: { idempotencyKey } — closing makes a bill; reuse the key on retry.
  close: (id: string, data: object, config: object = {}) =>
    apiClient.post(`/api/v1/space-sessions/${id}/close`, data, { ...config, params: { companyId: companyId() } }),
};

// Dashboard
export const dashboardApi = {
  // Everything the home dashboard shows, for business and school companies.
  overview: () => apiClient.get('/api/v1/dashboard/overview', { params: { companyId: companyId() } }),
  salesTrend: (cid: string) => apiClient.get('/api/v1/dashboard/sales-trend', { params: { companyId: cid } }),
  alerts: (cid: string) => apiClient.get('/api/v1/dashboard/alerts', { params: { companyId: cid } }),
  hrSummary: (cid: string) => apiClient.get('/api/v1/dashboard/hr-summary', { params: { companyId: cid } }),
  recentActivity: (cid: string) => apiClient.get('/api/v1/dashboard/recent-activity', { params: { companyId: cid } }),
  vatSummary: (cid: string) => apiClient.get('/api/v1/dashboard/vat-summary', { params: { companyId: cid } }),
};

// Notifications — user-scoped (resolved from the JWT server-side), unlike most
// resources above there is deliberately no companyId param here.
export const notificationsApi = {
  list: (params: { page?: number; pageSize?: number; unreadOnly?: boolean } = {}) =>
    apiClient.get('/api/v1/notifications', { params }),
  unreadCount: () => apiClient.get('/api/v1/notifications/unread-count'),
  markRead: (id: string) => apiClient.patch(`/api/v1/notifications/${id}/read`),
  markAllRead: () => apiClient.patch('/api/v1/notifications/mark-all-read'),
  getPreferences: () => apiClient.get('/api/v1/notifications/preferences'),
  updatePreferences: (data: { transactions?: boolean; reminders?: boolean; system?: boolean }) =>
    apiClient.put('/api/v1/notifications/preferences', data),
};

// Companies
export const companyApi = {
  list: () => apiClient.get('/api/v1/companies'),
  userCompanies: () => apiClient.get('/api/v1/companies/user-companies'),
  getDefault: () => apiClient.get('/api/v1/companies/default'),
  get: (id: string) => apiClient.get(`/api/v1/companies/${id}`),
  create: (data: object, config?: object) => apiClient.post('/api/v1/companies', data, config),
  update: (id: string, data: object) => apiClient.put(`/api/v1/companies/${id}`, data),
  getPayrollSettings: (id: string) => apiClient.get(`/api/v1/companies/${id}/payroll-settings`),
  // Unit list (Kg, Strip, Plate…) — every member reads it; the company's ADMIN edits it.
  getUnits: (id: string) => apiClient.get(`/api/v1/companies/${id}/units`),
  setUnits: (id: string, units: string[]) => apiClient.put(`/api/v1/companies/${id}/units`, { units }),
  // Custom item fields (Size, Colour…) — members read; the company's ADMIN edits.
  getItemFields: (id: string) => apiClient.get(`/api/v1/companies/${id}/item-fields`),
  setItemFields: (id: string, fields: object[]) => apiClient.put(`/api/v1/companies/${id}/item-fields`, { fields }),
  // SUPER_ADMIN — default unit list per business type, for the create-client form.
  unitPresets: () => apiClient.get('/api/v1/companies/unit-presets'),
  upsertPayrollSettings: (id: string, data: object) => apiClient.patch(`/api/v1/companies/${id}/payroll-settings`, data),
  // SUPER_ADMIN only — sets which package (Base/Standard/Premium) a company is on.
  updatePackage: (id: string, enabledModules: string[]) => apiClient.patch(`/api/v1/companies/${id}/package`, { enabledModules }),
  // SUPER_ADMIN only — every company on the platform (client directory), not just ones this account is linked to.
  listAll: () => apiClient.get('/api/v1/companies/all'),
  // SUPER_ADMIN only — suspend/restore a client company (blocks their users' login while inactive).
  setActive: (id: string, isActive: boolean) => apiClient.patch(`/api/v1/companies/${id}/active`, { isActive }),
  // SUPER_ADMIN only — set (ISO string) or clear (null) a company's automatic subscription expiry.
  setSubscriptionExpiry: (id: string, expiresAt: string | null) => apiClient.patch(`/api/v1/companies/${id}/subscription`, { expiresAt }),
  // ADMIN only — "Request Renewal" button shown once a company loses access. Notifies every SUPER_ADMIN.
  // Optional wish: { period: 'QUARTERLY', planTier: 'STANDARD' } (Settings → Subscription).
  requestRenewal: (id: string, wish?: { period?: string; planTier?: string }) => apiClient.post(`/api/v1/companies/${id}/request-renewal`, wish ?? {}),
  // ADMIN only — claim the one-time three-day extension after expiry.
  extendSubscription: (id: string) => apiClient.post(`/api/v1/companies/${id}/extend-subscription`),
};

// OneBook plans. Keyed on the company id (not the companyId param) so an admin
// whose plan ran out can still open Settings → Subscription.
export const subscriptionApi = {
  get: (id: string) => apiClient.get(`/api/v1/subscriptions/company/${id}`),
  // SUPER_ADMIN only from here down.
  prices: () => apiClient.get('/api/v1/subscriptions/prices'),
  updatePrice: (priceId: string, data: object) => apiClient.put(`/api/v1/subscriptions/prices/${priceId}`, data),
  activate: (id: string, data: object) => apiClient.post(`/api/v1/subscriptions/company/${id}/activate`, data),
  renew: (id: string, data: object) => apiClient.post(`/api/v1/subscriptions/company/${id}/renew`, data),
};

// File Upload
export const uploadApi = {
  // forCompanyId: the company the file belongs to when it isn't the active one
  // (e.g. an admin editing another company's logo in Settings).
  upload: (file: File, forCompanyId?: string) => {
    const formData = new FormData();
    formData.append('file', file);
    return apiClient.post('/api/v1/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      params: { companyId: forCompanyId || companyId() }, // files are stored under, and readable only by, this company
    });
  },
};

// Recycle Bin (ADMIN only)
export const recycleBinApi = {
  verify: (password: string) => apiClient.post('/api/v1/recycle-bin/verify', { password }),
  list: (cid: string) => apiClient.get('/api/v1/recycle-bin', { params: { companyId: cid } }),
  restore: (id: string, type: string, cid: string) =>
    apiClient.post('/api/v1/recycle-bin/restore', { id, type, companyId: cid }),
  permanentDelete: (id: string, type: string, cid: string) =>
    apiClient.delete(`/api/v1/recycle-bin/${id}`, { params: { type, companyId: cid } }),
  emptyBin: (cid: string) => apiClient.delete('/api/v1/recycle-bin/empty', { params: { companyId: cid } }),
  cleanup: (cid: string, days: number) =>
    apiClient.post('/api/v1/recycle-bin/cleanup', { companyId: cid, days }),
  restoreMany: (cid: string, items: { id: string; type: string }[]) =>
    apiClient.post('/api/v1/recycle-bin/restore-many', { companyId: cid, items }),
  deleteMany: (cid: string, items: { id: string; type: string }[]) =>
    apiClient.post('/api/v1/recycle-bin/delete-many', { companyId: cid, items }),
  restoreAll: (cid: string) => apiClient.post('/api/v1/recycle-bin/restore-all', { companyId: cid }),
  // Auto-delete period, stored on the company and applied by the nightly job.
  getSettings: (cid: string) => apiClient.get('/api/v1/recycle-bin/settings', { params: { companyId: cid } }),
  updateSettings: (cid: string, retentionDays: number) =>
    apiClient.put('/api/v1/recycle-bin/settings', { companyId: cid, retentionDays }, { params: { companyId: cid } }),
};

// ── School APIs ──────────────────────────────────────────────────────────────

export const schoolDashboardApi = {
  summary: () => apiClient.get('/api/v1/school/dashboard', { params: { companyId: companyId() } }),
};

export const academicYearsApi = {
  list: () => apiClient.get('/api/v1/school/academic-years', { params: { companyId: companyId() } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/school/academic-years', data, config),
  update: (id: string, data: object) =>
    apiClient.put(`/api/v1/school/academic-years/${id}`, data, { params: { companyId: companyId() } }),
  remove: (id: string) =>
    apiClient.delete(`/api/v1/school/academic-years/${id}`, { params: { companyId: companyId() } }),
};

export const studentsApi = {
  list: (params?: { classId?: string; search?: string; page?: number; pageSize?: number } | string) => {
    // Back-compat: many call sites still pass a bare classId string
    const p = typeof params === 'string' ? { classId: params } : params;
    return apiClient.get('/api/v1/school/students', { params: { companyId: companyId(), ...p } });
  },
  get: (id: string) => apiClient.get(`/api/v1/school/students/${id}`, { params: { companyId: companyId() } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/school/students', data, config),
  update: (id: string, data: object) => apiClient.put(`/api/v1/school/students/${id}`, data, { params: { companyId: companyId() } }),
  remove: (id: string) => apiClient.delete(`/api/v1/school/students/${id}`, { params: { companyId: companyId() } }),
  promote: (data: object) => apiClient.post('/api/v1/school/students/promote', data),
};

export const classesApi = {
  list: () => apiClient.get('/api/v1/school/classes', { params: { companyId: companyId() } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/school/classes', data, config),
  update: (id: string, data: object) => apiClient.put(`/api/v1/school/classes/${id}`, data, { params: { companyId: companyId() } }),
  remove: (id: string) => apiClient.delete(`/api/v1/school/classes/${id}`, { params: { companyId: companyId() } }),
};

export const subjectsApi = {
  list: (classId?: string) => apiClient.get('/api/v1/school/subjects', { params: { companyId: companyId(), classId: classId || undefined } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/school/subjects', data, config),
  update: (id: string, data: object) => apiClient.put(`/api/v1/school/subjects/${id}`, data, { params: { companyId: companyId() } }),
  remove: (id: string) => apiClient.delete(`/api/v1/school/subjects/${id}`, { params: { companyId: companyId() } }),
};

export const studentAttendanceApi = {
  get: (classId: string, date: string) =>
    apiClient.get('/api/v1/school/attendance', { params: { companyId: companyId(), classId, date } }),
  save: (data: object) => apiClient.post('/api/v1/school/attendance', data),
  report: (classId: string, startDate: string, endDate: string) =>
    apiClient.get('/api/v1/school/attendance/report', { params: { companyId: companyId(), classId, startDate, endDate } }),
  summary: (studentId: string, month?: string) =>
    apiClient.get('/api/v1/school/attendance/summary', { params: { companyId: companyId(), studentId, month } }),
};

export const feesApi = {
  listStructures: (classId?: string) =>
    apiClient.get('/api/v1/school/fee-structures', { params: { companyId: companyId(), classId } }),
  createStructure: (data: object) => apiClient.post('/api/v1/school/fee-structures', data),
  updateStructure: (id: string, data: object) => apiClient.put(`/api/v1/school/fee-structures/${id}`, data, { params: { companyId: companyId() } }),
  removeStructure: (id: string) =>
    apiClient.delete(`/api/v1/school/fee-structures/${id}`, { params: { companyId: companyId() } }),
  listInvoices: (params?: object) =>
    apiClient.get('/api/v1/school/fee-invoices', { params: { companyId: companyId(), ...params } }),
  createInvoice: (data: object) => apiClient.post('/api/v1/school/fee-invoices', data),
  // config: { idempotencyKey } — reuse it when retrying the same payment.
  recordPayment: (id: string, data: object, config: object = {}) =>
    apiClient.patch(`/api/v1/school/fee-invoices/${id}/payment`, data, { ...config, params: { companyId: companyId() } }),
  generateBulk: (data: object) => apiClient.post('/api/v1/school/fee-invoices/bulk', data),
  receipt: (id: string) =>
    apiClient.get(`/api/v1/school/fee-invoices/${id}/receipt`, { params: { companyId: companyId() } }),
  sendFeeReminderSms: (invoiceId: string) =>
    apiClient.post(`/api/v1/school/sms/fee-reminder/${invoiceId}`, { companyId: companyId() }),
  release: (id: string) =>
    apiClient.patch(`/api/v1/school/fee-invoices/${id}/release`, {}, { params: { companyId: companyId() } }),
  releaseBulk: () =>
    apiClient.post('/api/v1/school/fee-invoices/release-bulk', { companyId: companyId() }),
  listPendingProofs: () =>
    apiClient.get('/api/v1/school/fee-payments/pending', { params: { companyId: companyId() } }),
  confirmProof: (id: string) =>
    apiClient.patch(`/api/v1/school/fee-payments/${id}/confirm`, {}, { params: { companyId: companyId() } }),
  rejectProof: (id: string, reason: string) =>
    apiClient.patch(`/api/v1/school/fee-payments/${id}/reject`, { reason }, { params: { companyId: companyId() } }),
  verifyByCode: (code: string) =>
    apiClient.get(`/api/v1/school/fee-payments/verify/${encodeURIComponent(code)}`, { params: { companyId: companyId() } }),
};

export const examResultsApi = {
  list: (params?: object) =>
    apiClient.get('/api/v1/school/exam-results', { params: { companyId: companyId(), ...params } }),
  reportCard: (studentId: string, examName: string) =>
    apiClient.get('/api/v1/school/exam-results/report-card', {
      params: { companyId: companyId(), studentId, examName },
    }),
  create: (data: object) => apiClient.post('/api/v1/school/exam-results', { ...data, companyId: companyId() }),
  update: (id: string, data: object) =>
    apiClient.put(`/api/v1/school/exam-results/${id}`, data, { params: { companyId: companyId() } }),
  remove: (id: string) =>
    apiClient.delete(`/api/v1/school/exam-results/${id}`, { params: { companyId: companyId() } }),
  bulkUpsert: (data: object) => apiClient.post('/api/v1/school/exam-results/bulk', { ...data, companyId: companyId() }),
};

export const examsApi = {
  list: () => apiClient.get('/api/v1/school/exams', { params: { companyId: companyId() } }),
  create: (data: { name: string; examDate?: string; notes?: string }) =>
    apiClient.post('/api/v1/school/exams', { ...data, companyId: companyId() }),
  remove: (id: string) => apiClient.delete(`/api/v1/school/exams/${id}`, { params: { companyId: companyId() } }),
};

export const schoolFinanceApi = {
  listFeeHeads: () => apiClient.get('/api/v1/school/fee-heads', { params: { companyId: companyId() } }),
  createFeeHead: (data: object) => apiClient.post('/api/v1/school/fee-heads', { ...data, companyId: companyId() }),
  createDefaultFeeHeads: () => apiClient.post('/api/v1/school/fee-heads/defaults', { companyId: companyId() }),
  updateFeeHead: (id: string, data: object) =>
    apiClient.put(`/api/v1/school/fee-heads/${id}`, data, { params: { companyId: companyId() } }),
  removeFeeHead: (id: string) =>
    apiClient.delete(`/api/v1/school/fee-heads/${id}`, { params: { companyId: companyId() } }),

  studentFeeProfile: (studentId: string) =>
    apiClient.get(`/api/v1/school/students/${studentId}/fee-profile`, { params: { companyId: companyId() } }),
  addScholarship: (studentId: string, data: object) =>
    apiClient.post(`/api/v1/school/students/${studentId}/scholarships`, data, { params: { companyId: companyId() } }),
  removeScholarship: (id: string) =>
    apiClient.delete(`/api/v1/school/scholarships/${id}`, { params: { companyId: companyId() } }),

  listPackages: () => apiClient.get('/api/v1/school/fee-packages', { params: { companyId: companyId() } }),
  createPackage: (data: object) => apiClient.post('/api/v1/school/fee-packages', { ...data, companyId: companyId() }),
  updatePackage: (id: string, data: object) =>
    apiClient.put(`/api/v1/school/fee-packages/${id}`, data, { params: { companyId: companyId() } }),
  removePackage: (id: string) =>
    apiClient.delete(`/api/v1/school/fee-packages/${id}`, { params: { companyId: companyId() } }),
  assignPackage: (studentId: string, packageId: string | null) =>
    apiClient.patch(`/api/v1/school/students/${studentId}/package`, { packageId }, { params: { companyId: companyId() } }),

  billingRun: (data: { classId?: string; dueDate?: string; invoiceDate?: string }) =>
    apiClient.post('/api/v1/school/billing-run', { ...data, companyId: companyId() }),

  listInvoicePayments: (invoiceId: string) =>
    apiClient.get(`/api/v1/school/fee-invoices/${invoiceId}/payments`, { params: { companyId: companyId() } }),
};

export const schoolAnalyticsApi = {
  attendance: (month?: string, startDate?: string, endDate?: string) =>
    apiClient.get('/api/v1/school/analytics/attendance', { params: { companyId: companyId(), month, startDate, endDate } }),
  fees: (startDate?: string, endDate?: string) =>
    apiClient.get('/api/v1/school/analytics/fees', { params: { companyId: companyId(), startDate, endDate } }),
  academics: (examName?: string, startDate?: string, endDate?: string) =>
    apiClient.get('/api/v1/school/analytics/academics', { params: { companyId: companyId(), examName, startDate, endDate } }),
  operations: (startDate?: string, endDate?: string) =>
    apiClient.get('/api/v1/school/analytics/operations', { params: { companyId: companyId(), startDate, endDate } }),
};

export const bulkImportApi = {
  import: (entity: string, rows: object[]) =>
    apiClient.post(`/api/v1/bulk/${entity}`, { companyId: companyId(), rows }),
};

export const examSchedulesApi = {
  list: (params?: object) =>
    apiClient.get('/api/v1/school/exam-schedules', { params: { companyId: companyId(), ...params } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/school/exam-schedules', data, config),
  createBulk: (data: { classId: string; examName: string; rows: object[] }) =>
    apiClient.post('/api/v1/school/exam-schedules/bulk', { ...data, companyId: companyId() }),
  update: (id: string, data: object) =>
    apiClient.put(`/api/v1/school/exam-schedules/${id}`, data, { params: { companyId: companyId() } }),
  remove: (id: string) =>
    apiClient.delete(`/api/v1/school/exam-schedules/${id}`, { params: { companyId: companyId() } }),
};

export const timetableApi = {
  get: (classId: string) =>
    apiClient.get('/api/v1/school/timetable', { params: { companyId: companyId(), classId } }),
  upsert: (data: object) => apiClient.post('/api/v1/school/timetable', data),
  remove: (id: string) =>
    apiClient.delete(`/api/v1/school/timetable/${id}`, { params: { companyId: companyId() } }),
};

export const noticesApi = {
  list: () => apiClient.get('/api/v1/school/notices', { params: { companyId: companyId() } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/school/notices', data, config),
  update: (id: string, data: object) =>
    apiClient.put(`/api/v1/school/notices/${id}`, data, { params: { companyId: companyId() } }),
  remove: (id: string) =>
    apiClient.delete(`/api/v1/school/notices/${id}`, { params: { companyId: companyId() } }),
  broadcastSms: (id: string) =>
    apiClient.post(`/api/v1/school/notices/${id}/broadcast-sms`, { companyId: companyId() }),
};

export const schoolEventsApi = {
  list: (month?: string) =>
    apiClient.get('/api/v1/school/events', { params: { companyId: companyId(), month } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/school/events', data, config),
  update: (id: string, data: object) =>
    apiClient.put(`/api/v1/school/events/${id}`, data, { params: { companyId: companyId() } }),
  remove: (id: string) =>
    apiClient.delete(`/api/v1/school/events/${id}`, { params: { companyId: companyId() } }),
};

export const studyMaterialsApi = {
  list: (classId?: string, subjectId?: string) =>
    apiClient.get('/api/v1/school/study-materials', { params: { companyId: companyId(), classId, subjectId } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/school/study-materials', data, config),
  remove: (id: string) =>
    apiClient.delete(`/api/v1/school/study-materials/${id}`, { params: { companyId: companyId() } }),
};

export const homeworkApi = {
  list: (classId?: string, subjectId?: string) =>
    apiClient.get('/api/v1/school/homework', { params: { companyId: companyId(), classId, subjectId } }),
  create: (data: object, config?: object) => apiClient.post('/api/v1/school/homework', data, config),
  update: (id: string, data: object) =>
    apiClient.put(`/api/v1/school/homework/${id}`, data, { params: { companyId: companyId() } }),
  remove: (id: string) =>
    apiClient.delete(`/api/v1/school/homework/${id}`, { params: { companyId: companyId() } }),
};

export const libraryApi = {
  listBooks: () => apiClient.get('/api/v1/school/library/books', { params: { companyId: companyId() } }),
  createBook: (data: object) => apiClient.post('/api/v1/school/library/books', data),
  updateBook: (id: string, data: object) =>
    apiClient.put(`/api/v1/school/library/books/${id}`, data, { params: { companyId: companyId() } }),
  removeBook: (id: string) =>
    apiClient.delete(`/api/v1/school/library/books/${id}`, { params: { companyId: companyId() } }),
  listIssues: (status?: string) =>
    apiClient.get('/api/v1/school/library/issues', { params: { companyId: companyId(), status } }),
  issueBook: (data: object) => apiClient.post('/api/v1/school/library/issues', data),
  returnBook: (id: string, fine?: number) =>
    apiClient.patch(`/api/v1/school/library/issues/${id}/return`, { fine }, { params: { companyId: companyId() } }),
};

export const hostelApi = {
  listRooms: () => apiClient.get('/api/v1/school/hostel/rooms', { params: { companyId: companyId() } }),
  createRoom: (data: object) => apiClient.post('/api/v1/school/hostel/rooms', data),
  updateRoom: (id: string, data: object) =>
    apiClient.put(`/api/v1/school/hostel/rooms/${id}`, data, { params: { companyId: companyId() } }),
  removeRoom: (id: string) =>
    apiClient.delete(`/api/v1/school/hostel/rooms/${id}`, { params: { companyId: companyId() } }),
  listAllocations: (roomId?: string) =>
    apiClient.get('/api/v1/school/hostel/allocations', { params: { companyId: companyId(), roomId } }),
  allocate: (data: object) => apiClient.post('/api/v1/school/hostel/allocations', data),
  deallocate: (id: string) =>
    apiClient.delete(`/api/v1/school/hostel/allocations/${id}`, { params: { companyId: companyId() } }),
};

export const transportApi = {
  listRoutes: () => apiClient.get('/api/v1/school/transport/routes', { params: { companyId: companyId() } }),
  createRoute: (data: object) => apiClient.post('/api/v1/school/transport/routes', data),
  updateRoute: (id: string, data: object) =>
    apiClient.put(`/api/v1/school/transport/routes/${id}`, data, { params: { companyId: companyId() } }),
  removeRoute: (id: string) =>
    apiClient.delete(`/api/v1/school/transport/routes/${id}`, { params: { companyId: companyId() } }),
  listAssignments: (routeId?: string) =>
    apiClient.get('/api/v1/school/transport/assignments', { params: { companyId: companyId(), routeId } }),
  assign: (data: object) => apiClient.post('/api/v1/school/transport/assignments', data),
  unassign: (id: string) =>
    apiClient.delete(`/api/v1/school/transport/assignments/${id}`, { params: { companyId: companyId() } }),
};

// Users (ADMIN only)
export const usersApi = {
  list: (cid: string) => apiClient.get('/api/v1/users', { params: { companyId: cid } }),
  invite: (cid: string, data: object) => apiClient.post('/api/v1/users/invite', data, { params: { companyId: cid } }),
  changeRole: (userId: string, cid: string, role: string, staffTags?: string[]) =>
    apiClient.patch(`/api/v1/users/${userId}/role`, { role, staffTags }, { params: { companyId: cid } }),
  remove: (userId: string, cid: string) =>
    apiClient.delete(`/api/v1/users/${userId}`, { params: { companyId: cid } }),
  // SUPER_ADMIN only — sales-led onboarding: new company + its first ADMIN login.
  // plan (optional): the client already paid — start on that plan instead of the free trial.
  provisionClient: (data: { companyName: string; businessType: string; adminName: string; adminEmail: string; enabledModules?: string[]; units?: string[]; plan?: object }) =>
    apiClient.post('/api/v1/users/provision-client', data),
  // SUPER_ADMIN only — how many companies this user may self-serve create.
  updateMaxCompanies: (userId: string, maxCompanies: number) =>
    apiClient.patch(`/api/v1/users/${userId}/max-companies`, { maxCompanies }),
  // ADMIN (or SUPER_ADMIN) — generates a fresh temp password for a user who lost theirs.
  resetPassword: (userId: string, cid: string) =>
    apiClient.post(`/api/v1/users/${userId}/reset-password`, {}, { params: { companyId: cid } }),
  // ADMIN (or SUPER_ADMIN) — suspend/restore a single user login.
  setStatus: (userId: string, cid: string, isActive: boolean) =>
    apiClient.patch(`/api/v1/users/${userId}/status`, { isActive }, { params: { companyId: cid } }),
};

// ── Portal API (parent/student token-based auth) ─────────────────────────────

// The portal session rides in an HttpOnly cookie (sent via withCredentials).

export const portalApi = {
  login: (data: object) => apiClient.post('/api/v1/portal/login', data),
  setPassword: (data: object) => apiClient.post('/api/v1/portal/set-password', data),
  bulkSetAccess: (data: object) => apiClient.post('/api/v1/portal/bulk-set-access', data),
  changePassword: (data: { currentPassword: string; newPassword: string }) =>
    apiClient.patch('/api/v1/portal/change-password', data),
  me: () => apiClient.get('/api/v1/portal/me'),
  logout: () => apiClient.post('/api/v1/portal/logout', {}),
  attendance: () => apiClient.get('/api/v1/portal/attendance'),
  fees: () => apiClient.get('/api/v1/portal/fees'),
  feeReceipt: (invoiceId: string) => apiClient.get(`/api/v1/portal/fees/${invoiceId}/receipt`),
  paymentQrCodes: () => apiClient.get('/api/v1/portal/payment-qr-codes'),
  paymentGateways: () => apiClient.get('/api/v1/portal/payment-gateways'),
  notifications: () => apiClient.get('/api/v1/portal/notifications'),
  notificationsUnreadCount: () => apiClient.get('/api/v1/portal/notifications/unread-count'),
  markNotificationRead: (id: string) => apiClient.patch(`/api/v1/portal/notifications/${id}/read`, {}),
  markAllNotificationsRead: () => apiClient.patch('/api/v1/portal/notifications/mark-all-read', {}),
  results: () => apiClient.get('/api/v1/portal/results'),
  homework: (classId?: string) => apiClient.get('/api/v1/portal/homework', { params: { classId } }),
  notices: () => apiClient.get('/api/v1/portal/notices'),
  timetable: (classId?: string) => apiClient.get('/api/v1/portal/timetable', { params: { classId } }),
  studyMaterials: (classId?: string, subjectId?: string) =>
    apiClient.get('/api/v1/portal/study-materials', { params: { classId, subjectId } }),
  examSchedule: (classId?: string) =>
    apiClient.get('/api/v1/portal/exam-schedule', { params: { classId } }),
  events: () => apiClient.get('/api/v1/portal/events'),
  initiateEsewa: (invoiceId: string) =>
    apiClient.post(`/api/v1/portal/pay/esewa/${invoiceId}`, {}),
  verifyEsewa: (data: { data: string }) =>
    apiClient.post('/api/v1/portal/pay/esewa/verify', data),
  initiateKhalti: (invoiceId: string) =>
    apiClient.post(`/api/v1/portal/pay/khalti/${invoiceId}`, {}),
  verifyKhalti: (data: { pidx: string }) =>
    apiClient.post('/api/v1/portal/pay/khalti/verify', data),
  uploadProof: (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return apiClient.post('/api/v1/portal/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  submitPaymentProof: (invoiceId: string, data: object) =>
    apiClient.post(`/api/v1/portal/fees/${invoiceId}/payment-proof`, data),
};

// ── AI API (admin only, requires GEMINI_API_KEY on server) ───────────────────

export const aiApi = {
  generateNotice: (data: object) => apiClient.post('/api/v1/ai/generate-notice', data),
  reportCardComment: (data: object) => apiClient.post('/api/v1/ai/report-card-comment', data),
  classInsights: (data: object) => apiClient.post('/api/v1/ai/class-insights', data),
  feeReminder: (data: object) => apiClient.post('/api/v1/ai/fee-reminder', data),
  homeworkDescription: (data: object) => apiClient.post('/api/v1/ai/homework-description', data),
};

// ── Reports ──────────────────────────────────────────────────────────────────
// Trial Balance is the only one surfaced in the UI (Reports > Audit tab) — it's
// real, computed server-side from ledger entries (see backend ReportsService).
// Day Book / Party Statement / Balance Sheet / Cash Flow exist on the backend
// but have no frontend consumer right now.

// Financial statements from the books. Dates are AD 'YYYY-MM-DD'.
export const reportsApi = {
  trialBalance: (asOf?: string) => apiClient.get('/api/v1/reports/trial-balance', { params: { companyId: companyId(), asOf } }),
  balanceSheet: (asOf?: string, compareAsOf?: string) => apiClient.get('/api/v1/reports/balance-sheet', { params: { companyId: companyId(), asOf, compareAsOf } }),
  profitAndLoss: (from: string, to: string, compareFrom?: string, compareTo?: string) =>
    apiClient.get('/api/v1/reports/profit-and-loss', { params: { companyId: companyId(), from, to, compareFrom, compareTo } }),
  cashFlow: (from: string, to: string) => apiClient.get('/api/v1/reports/cash-flow', { params: { companyId: companyId(), dateFrom: from, dateTo: to } }),
  dayBook: (from: string, to: string) => apiClient.get('/api/v1/reports/day-book', { params: { companyId: companyId(), dateFrom: from, dateTo: to } }),
  vatRegister: (from: string, to: string) => apiClient.get('/api/v1/reports/vat-register', { params: { companyId: companyId(), from, to } }),
  monthlyProfit: (from: string, to: string) => apiClient.get('/api/v1/reports/monthly-profit', { params: { companyId: companyId(), from, to } }),
  analysis: (from: string, to: string) => apiClient.get('/api/v1/reports/analysis', { params: { companyId: companyId(), from, to } }),
  // Each vendor / client for a period: opening, sales or purchases, received or paid, receivable or payable.
  ledgerSummary: (from: string, to: string) => apiClient.get('/api/v1/reports/ledger-summary', { params: { companyId: companyId(), dateFrom: from, dateTo: to } }),
  // One ledger account's entries between two dates (AD 'YYYY-MM-DD').
  accountStatement: (accountId: string, from?: string, to?: string) => apiClient.get('/api/v1/reports/party-statement', { params: { companyId: companyId(), accountId, dateFrom: from, dateTo: to } }),
};

export const fiscalYearApi = {
  status: () => apiClient.get('/api/v1/fiscal-year/status', { params: { companyId: companyId() } }),
  close: (fiscalYear: string, password: string) =>
    apiClient.post('/api/v1/fiscal-year/close', { companyId: companyId(), fiscalYear, password }),
  reopen: (fiscalYear: string, password: string) =>
    apiClient.post('/api/v1/fiscal-year/reopen', { companyId: companyId(), fiscalYear, password }),
};

// Client data is private: GeoInfosys support access (Settings → Security for
// the client; support sessions for GeoInfosys). See lib/supportAccess.js.
export const supportApi = {
  getAccess: () => apiClient.get('/api/v1/support/access', { params: { companyId: companyId() } }),
  // access: OFF | VIEW | FULL; duration: 24h | 7d | untilOff
  setAccess: (access: string, duration?: string) =>
    apiClient.put('/api/v1/support/access', { access, duration }, { params: { companyId: companyId() } }),
  history: () => apiClient.get('/api/v1/support/history', { params: { companyId: companyId() } }),
  activity: (sessionId: string) => apiClient.get(`/api/v1/support/sessions/${sessionId}/activity`, { params: { companyId: companyId() } }),
  // GeoInfosys: the company is given explicitly (not the active one yet).
  start: (data: { companyId: string; reason: string; emergency?: boolean; confirmName?: string }) =>
    apiClient.post('/api/v1/support/sessions', data),
  // GeoInfosys asks the client for access (notification + email); opens nothing.
  request: (data: { companyId: string; reason: string; level: string; duration: string }) => apiClient.post('/api/v1/support/requests', data),
  pendingRequest: (cid: string) => apiClient.get('/api/v1/support/requests/pending', { params: { companyId: cid } }),
  // GeoInfosys: what the client allows right now + the request waiting for them.
  clientAccess: (cid: string) => apiClient.get('/api/v1/support/client-access', { params: { companyId: cid } }),
  // The client's admin: GeoInfosys requests, accept or reject.
  requests: () => apiClient.get('/api/v1/support/requests', { params: { companyId: companyId() } }),
  accept: (id: string) => apiClient.post(`/api/v1/support/requests/${id}/accept`, {}, { params: { companyId: companyId() } }),
  reject: (id: string) => apiClient.post(`/api/v1/support/requests/${id}/reject`, {}, { params: { companyId: companyId() } }),
  // Help: the client's admin asks GeoInfosys (the request is the permission).
  askHelp: (data: { problem: string; duration: string; files?: string[] }) =>
    apiClient.post('/api/v1/support/help', data, { params: { companyId: companyId() } }),
  helpList: () => apiClient.get('/api/v1/support/help', { params: { companyId: companyId() } }),
  cancelHelp: (id: string) => apiClient.post(`/api/v1/support/help/${id}/cancel`, {}, { params: { companyId: companyId() } }),
  // GeoInfosys: help requests from every client.
  openHelp: () => apiClient.get('/api/v1/support/help/open'),
  acceptHelp: (id: string) => apiClient.post(`/api/v1/support/help/${id}/accept`, {}),
  solveHelp: (id: string, note?: string) => apiClient.post(`/api/v1/support/help/${id}/solve`, { note }),
  current: (cid: string) => apiClient.get('/api/v1/support/sessions/current', { params: { companyId: cid } }),
  end: (sessionId: string) => apiClient.post(`/api/v1/support/sessions/${sessionId}/end`, {}),
};
