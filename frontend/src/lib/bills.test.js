import { describe, it, expect } from 'vitest';
import { billDue, billStatusKey, buildPayNow, validatePayNow, validatePayment, apiErrorMessage, partyPayload, billTds, tdsPreview, isBillOverdue, dueFromTerms, owedOnBill, creditCheck, billOverpaid, returnTotals, vatCreditState, canRetainVat, billVatPreview, returnVatPreview, newBillVatDeadline, partPayLeavesVatAtRisk } from './bills';

// Rs 10,000 + 13% VAT = 11,300; TDS 1.5% (on 10,000) = 150 kept back when paid.
const tdsBill = { total_amount: 11300, vat_amount: 1300, tds_rate: 1.5, tds_amount: 150, tds_withheld: 0, paid_amount: 0 };

describe('TDS on a bill', () => {
  it('billTds: the TDS on the amount before VAT', () => {
    expect(billTds({ total: 11300, vat: 1300, rate: 1.5 })).toBe(150);
    expect(billTds({ total: 11300, vat: 1300, rate: 0 })).toBe(0);
  });
  it('the cash due is the total less the TDS still to keep back', () => {
    expect(billDue(tdsBill)).toBe(11150);
    expect(billStatusKey(tdsBill)).toBe('PENDING');
  });
  it('after a part payment of 5,000 (cleared 5,067.26, TDS 67.26)', () => {
    const part = { ...tdsBill, paid_amount: 5067.26, tds_withheld: 67.26 };
    expect(billDue(part)).toBe(6150);
    expect(billStatusKey(part)).toBe('PARTIAL');
  });
  it('fully settled: nothing due, paid', () => {
    const done = { ...tdsBill, paid_amount: 11300, tds_withheld: 150 };
    expect(billDue(done)).toBe(0);
    expect(billStatusKey(done)).toBe('PAID');
  });
  it('tdsPreview: what a payment keeps back and clears', () => {
    expect(tdsPreview(tdsBill, 11150)).toEqual({ tds: 150, settles: 11300 });
    expect(tdsPreview(tdsBill, 5000)).toEqual({ tds: 67.26, settles: 5067.26 });
    expect(tdsPreview(tdsBill, 99999)).toBeNull();
    expect(tdsPreview({ total_amount: 500, paid_amount: 0 }, 200)).toEqual({ tds: 0, settles: 200 });
  });
});

describe('billDue', () => {
  it('is total minus paid, never below 0, rounded to paisa', () => {
    expect(billDue({ total_amount: 50000, paid_amount: 20000 })).toBe(30000);
    expect(billDue({ total_amount: '1130.10', paid_amount: '1000.05' })).toBe(130.05);
    expect(billDue({ total_amount: 100, paid_amount: 100 })).toBe(0);
    expect(billDue({ total_amount: 100 })).toBe(100);
  });

  // A cancelled bill is kept on record but nothing is owed on it.
  it('is 0 for a cancelled bill, whatever was paid', () => {
    expect(billDue({ total_amount: 1130, tds_amount: 15, status: 'CANCELLED' })).toBe(0);
    expect(billDue({ total_amount: 1130, status: 'cancelled' })).toBe(0);
  });
});

describe('billStatusKey', () => {
  it('follows the money, not the stored label', () => {
    expect(billStatusKey({ status: 'PENDING', total_amount: 100, paid_amount: 0 })).toBe('PENDING');
    expect(billStatusKey({ status: 'PARTIALLY_PAID', total_amount: 100, paid_amount: 40 })).toBe('PARTIAL');
    expect(billStatusKey({ status: 'COMPLETED', total_amount: 100, paid_amount: 100 })).toBe('PAID');
    expect(billStatusKey({ status: 'CANCELLED', total_amount: 100, paid_amount: 0 })).toBe('CANCELLED');
  });
});

describe('validatePayNow / buildPayNow', () => {
  it('udharo needs nothing and sends CREDIT', () => {
    expect(validatePayNow({ mode: 'CREDIT' }, 500)).toBeNull();
    expect(buildPayNow({ mode: 'CREDIT', method: 'CASH', amount: 99 })).toEqual({ type: 'CREDIT' });
  });
  it('paid in full sends the method, not an amount (the server uses its own total)', () => {
    expect(validatePayNow({ mode: 'FULL', method: 'CASH' }, 500)).toBeNull();
    expect(buildPayNow({ mode: 'FULL', method: 'BANK_TRANSFER', reference: ' TXN-1 ' })).toEqual({ type: 'FULL', paymentMethod: 'BANK_TRANSFER', referenceNumber: 'TXN-1' });
  });
  it('part paid needs an amount above 0 and not above the total', () => {
    expect(validatePayNow({ mode: 'PARTIAL', method: 'CASH', amount: '' }, 500)).toBe('amountRequired');
    expect(validatePayNow({ mode: 'PARTIAL', method: 'CASH', amount: 0 }, 500)).toBe('amountRequired');
    expect(validatePayNow({ mode: 'PARTIAL', method: 'CASH', amount: -5 }, 500)).toBe('amountRequired');
    expect(validatePayNow({ mode: 'PARTIAL', method: 'CASH', amount: 501 }, 500)).toBe('amountTooHigh');
    expect(validatePayNow({ mode: 'PARTIAL', method: 'CASH', amount: 200 }, 500)).toBeNull();
    expect(buildPayNow({ mode: 'PARTIAL', method: 'QR', amount: '200' })).toEqual({ type: 'PARTIAL', amount: 200, paymentMethod: 'QR' });
  });
  it('sends the payment proof as file paths; none when empty or udharo', () => {
    const proof = [{ url: '/uploads/c_1.jpg', originalName: 'qr.jpg' }, '/uploads/c_2.jpg'];
    expect(buildPayNow({ mode: 'FULL', method: 'QR', proof })).toEqual({ type: 'FULL', paymentMethod: 'QR', attachments: ['/uploads/c_1.jpg', '/uploads/c_2.jpg'] });
    expect(buildPayNow({ mode: 'FULL', method: 'QR', proof: [] })).toEqual({ type: 'FULL', paymentMethod: 'QR' });
    expect(buildPayNow({ mode: 'CREDIT', method: 'QR', proof })).toEqual({ type: 'CREDIT' });
  });
  it('paying now needs a method', () => {
    expect(validatePayNow({ mode: 'FULL', method: '' }, 500)).toBe('methodRequired');
  });
});

describe('validatePayment (record a payment later)', () => {
  it('amount above 0 and within the due; a date and method are required', () => {
    const ok = { amount: 300, method: 'CASH', date: '2026-11-18' };
    expect(validatePayment(ok, 300)).toBeNull();
    expect(validatePayment({ ...ok, amount: 0 }, 300)).toBe('amountRequired');
    expect(validatePayment({ ...ok, amount: 300.01 }, 300)).toBe('amountTooHigh');
    expect(validatePayment({ ...ok, date: '' }, 300)).toBe('dateRequired');
    expect(validatePayment({ ...ok, method: '' }, 300)).toBe('methodRequired');
  });
});

describe('partyPayload', () => {
  it('sends the saved vendor/client id only when the name still matches it', () => {
    const saved = [{ id: 'v1', name: 'Ram Traders' }];
    expect(partyPayload('v1', 'Ram Traders', saved)).toEqual({ id: 'v1' });
    expect(partyPayload('v1', '  ram traders ', saved)).toEqual({ id: 'v1' });
    // Picked Ram, then typed someone else: let the server match/create by name.
    expect(partyPayload('v1', 'Gita Suppliers', saved)).toEqual({ id: undefined });
    expect(partyPayload('', 'Gita', saved)).toEqual({ id: undefined });
  });
});

describe('apiErrorMessage', () => {
  it('reads the server message in its different shapes', () => {
    expect(apiErrorMessage({ response: { data: { message: 'Payment is more than the amount due (30)' } } }, 'x')).toBe('Payment is more than the amount due (30)');
    expect(apiErrorMessage({ response: { data: { message: ['a', 'b'] } } }, 'x')).toBe('a, b');
    expect(apiErrorMessage({ response: { data: { message: { fieldErrors: { openingBalance: ['Too small'] } } } } }, 'x')).toBe('openingBalance: Too small');
    expect(apiErrorMessage(new Error('Network Error'), 'Could not save')).toBe('Could not save');
  });
});

describe('isBillOverdue', () => {
  const today = '2026-11-29';
  it('unpaid and past its due date', () => {
    expect(isBillOverdue({ total_amount: 1000, paid_amount: 0, due_date: '2026-11-28T00:00:00.000Z' }, today)).toBe(true);
    expect(isBillOverdue({ total_amount: 1000, paid_amount: 400, due_date: '2026-11-01' }, today)).toBe(true);
  });
  it('not overdue on the due date itself, before it, when paid, without a due date, or cancelled', () => {
    expect(isBillOverdue({ total_amount: 1000, paid_amount: 0, due_date: '2026-11-29T00:00:00.000Z' }, today)).toBe(false);
    expect(isBillOverdue({ total_amount: 1000, paid_amount: 0, due_date: '2026-12-10' }, today)).toBe(false);
    expect(isBillOverdue({ total_amount: 1000, paid_amount: 1000, due_date: '2026-11-01' }, today)).toBe(false);
    expect(isBillOverdue({ total_amount: 1000, paid_amount: 0, due_date: null }, today)).toBe(false);
    expect(isBillOverdue({ total_amount: 1000, paid_amount: 0, due_date: '2026-11-01', status: 'CANCELLED' }, today)).toBe(false);
  });
});

describe('payment terms and credit limit', () => {
  it('dueFromTerms: bill date + the NET days; none for Immediate / no terms', () => {
    expect(dueFromTerms('2026-11-29', 'NET-30')).toBe('2026-12-29');
    expect(dueFromTerms('2026-11-29', 'NET-15')).toBe('2026-12-14');
    expect(dueFromTerms('2026-11-29', 'Immediate')).toBe('');
    expect(dueFromTerms('2026-11-29', null)).toBe('');
  });
  it('dueFromTerms: NET-90 / NET-180, and custom terms use the agreed days', () => {
    expect(dueFromTerms('2026-12-25', 'NET-90')).toBe('2027-03-25');
    expect(dueFromTerms('2026-12-25', 'NET-180')).toBe('2027-06-23');
    expect(dueFromTerms('2026-12-25', 'CUSTOM', 240)).toBe('2027-08-22');
    expect(dueFromTerms('2026-12-25', 'CUSTOM', null)).toBe('');
  });
  it('owedOnBill: what this bill leaves owing', () => {
    expect(owedOnBill({ mode: 'CREDIT' }, 11300)).toBe(11300);
    expect(owedOnBill({ mode: 'PARTIAL', amount: '5000' }, 11300)).toBe(6300);
    expect(owedOnBill({ mode: 'FULL' }, 11300)).toBe(0);
  });
  it('creditCheck: owed now, after this bill, and whether the limit is crossed', () => {
    const party = { credit_limit: '30000', balance: { due: 25000 } };
    expect(creditCheck(party, 4000)).toEqual({ limit: 30000, owed: 25000, after: 29000, left: 1000, over: false });
    expect(creditCheck(party, 8000)).toEqual({ limit: 30000, owed: 25000, after: 33000, left: -3000, over: true });
    expect(creditCheck({ credit_limit: null, balance: { due: 5 } }, 100)).toBeNull();
  });
});

describe('returns (credit / debit notes)', () => {
  it('due counts what was returned', () => {
    expect(billDue({ total_amount: 1130, returned_amount: 565, paid_amount: 0 })).toBe(565);
    expect(billDue({ total_amount: 1130, returned_amount: 565, paid_amount: 565 })).toBe(0);
  });

  it('paid more than what is left = can be refunded', () => {
    expect(billOverpaid({ total_amount: 1130, returned_amount: 226, paid_amount: 1130 })).toBe(226);
    expect(billOverpaid({ total_amount: 1130, returned_amount: 226, paid_amount: 0 })).toBe(0);
  });

  it('a fully returned bill shows as Returned', () => {
    expect(billStatusKey({ total_amount: 1130, returned_amount: 1130, paid_amount: 0 })).toBe('RETURNED');
    expect(billStatusKey({ total_amount: 1130, returned_amount: 565, paid_amount: 565 })).toBe('PAID');
  });

  it('return totals: 13% VAT on a VAT bill, none otherwise', () => {
    expect(returnTotals(500, true)).toEqual({ net: 500, vat: 65, total: 565 });
    expect(returnTotals(500, false)).toEqual({ net: 500, vat: 0, total: 500 });
  });

  it('TDS preview works on what is left after returns', () => {
    // 10,000 + VAT 1,300, 1.5% TDS; 4,000 returned (+520 VAT) → left 6,780, TDS 90.
    const row = { total_amount: 11300, vat_amount: 1300, tds_rate: 1.5, tds_amount: 90, tds_withheld: 0, paid_amount: 0, returned_amount: 4520, returned_vat: 520 };
    expect(billDue(row)).toBe(6690);
    expect(tdsPreview(row, 6690)).toEqual({ tds: 90, settles: 6780 });
  });
});

describe('bank and cheque on a payment', () => {
  it('sends which bank, and for a cheque its date; never a bank for cash', () => {
    expect(buildPayNow({ mode: 'FULL', method: 'BANK_TRANSFER', reference: '', bank_account_id: 'b1' }))
      .toEqual({ type: 'FULL', paymentMethod: 'BANK_TRANSFER', bankAccountId: 'b1' });
    expect(buildPayNow({ mode: 'FULL', method: 'CHEQUE', reference: '0012', bank_account_id: 'b1', cheque_date: '2026-12-20' }))
      .toEqual({ type: 'FULL', paymentMethod: 'CHEQUE', referenceNumber: '0012', bankAccountId: 'b1', chequeDate: '2026-12-20' });
    expect(buildPayNow({ mode: 'FULL', method: 'CASH', reference: '', bank_account_id: 'b1' }))
      .toEqual({ type: 'FULL', paymentMethod: 'CASH' });
  });

  it('a cheque needs its number', () => {
    expect(validatePayNow({ mode: 'FULL', method: 'CHEQUE', reference: ' ' }, 100)).toBe('chequeNumberRequired');
    expect(validatePayment({ amount: '100', method: 'CHEQUE', date: '2026-12-01', reference: '' }, 100)).toBe('chequeNumberRequired');
    expect(validatePayment({ amount: '100', method: 'CHEQUE', date: '2026-12-01', reference: 'C1' }, 100)).toBeNull();
  });
});

describe('vatCreditState (180-day VAT rule on a purchase bill)', () => {
  const bill = (extra = {}) => ({ is_vat: true, total_amount: 1130, paid_amount: 0, tds_amount: 0, tds_withheld: 0, returned_amount: 0, vat_amount: 130, returned_vat: 0, vat_credit_deadline: '2027-06-07T00:00:00.000Z', ...extra });
  it('days left until the deadline; soon within 30 days; lapsed after', () => {
    expect(vatCreditState(bill(), '2027-01-01')).toMatchObject({ state: 'open', daysLeft: 157, deadline: '2027-06-07' });
    expect(vatCreditState(bill(), '2027-05-08')).toMatchObject({ state: 'soon', daysLeft: 30 });
    expect(vatCreditState(bill(), '2027-06-07')).toMatchObject({ state: 'soon', daysLeft: 0 });
    expect(vatCreditState(bill(), '2027-06-08')).toMatchObject({ state: 'lapsed', daysLeft: -1 });
  });
  it('lost once reversed (even if paid later); nothing for a paid, cancelled or non-VAT bill', () => {
    expect(vatCreditState(bill({ vat_credit_reversed_at: '2027-06-08T01:00:00Z', vat_credit_reversed_amount: 130, paid_amount: 1130 }), '2027-07-01')).toMatchObject({ state: 'lost', amount: 130 });
    expect(vatCreditState(bill({ paid_amount: 1130 }), '2027-06-01')).toBeNull();
    expect(vatCreditState(bill({ status: 'CANCELLED' }), '2027-06-01')).toBeNull();
    expect(vatCreditState(bill({ vat_credit_deadline: null }), '2027-06-01')).toBeNull();
  });
});

describe('canRetainVat ("keep VAT" on a late return)', () => {
  it('a VAT bill once its credit term (due date) is over, or with no due date', () => {
    expect(canRetainVat({ is_vat: true, due_date: '2027-01-10T00:00:00Z' }, '2027-01-10')).toEqual({ allowed: false, forced: false });
    expect(canRetainVat({ is_vat: true, due_date: '2027-01-10T00:00:00Z' }, '2027-01-11')).toEqual({ allowed: true, forced: false });
    expect(canRetainVat({ is_vat: true, due_date: null }, '2027-01-11')).toEqual({ allowed: true, forced: false });
    expect(canRetainVat({ is_vat: false, due_date: null }, '2027-01-11')).toEqual({ allowed: false, forced: false });
  });
  it('forced on for a purchase whose VAT credit was already reversed', () => {
    expect(canRetainVat({ is_vat: true, due_date: '2030-01-01T00:00:00Z', vat_credit_reversed_at: '2027-01-01T00:00:00Z' }, '2027-01-11')).toEqual({ allowed: true, forced: true });
  });
});

describe('VAT-exempt lines in previews', () => {
  it('bill: VAT on taxable lines + labour only', () => {
    expect(billVatPreview([{}, { vat_exempt: true }], [1000, 500], 200, true)).toEqual({ taxable: 1200, exempt: 500, vat: 156, total: 1856 });
    expect(billVatPreview([{}], [1000], 0, false).vat).toBe(0);
  });
  it('return: lines by their flag; amount by the taxable share; none when VAT is kept', () => {
    expect(returnVatPreview({ isVat: true, lines: [{ amount: 100 }, { amount: 50, vatExempt: true }] })).toBe(13);
    expect(returnVatPreview({ isVat: true, amount: 100, bill: { taxableAmount: 1200, exemptAmount: 500 } })).toBe(9.18);
    expect(returnVatPreview({ isVat: true, amount: 100, bill: {} })).toBe(13);
    expect(returnVatPreview({ isVat: true, retain: true, amount: 100 })).toBe(0);
  });
});

// Purchase form: the VAT claim deadline a new VAT bill on credit will get, and
// a part payment that leaves the credit at risk (same rule as the server).
describe('VAT credit hints on purchases', () => {
  it('a VAT bill on credit dated from 9 Dec 2026: deadline 180 days on', () => {
    expect(newBillVatDeadline({ isVat: true, vatAmount: 130, billDate: '2026-12-20', payMode: 'CREDIT' })).toBe('2027-06-18');
    expect(newBillVatDeadline({ isVat: true, vatAmount: 130, billDate: '2026-12-20', payMode: 'PART' })).toBe('2027-06-18');
  });

  it('none when paid in full now, not a VAT bill, or dated before the rule', () => {
    expect(newBillVatDeadline({ isVat: true, vatAmount: 130, billDate: '2026-12-20', payMode: 'FULL' })).toBeNull();
    expect(newBillVatDeadline({ isVat: false, vatAmount: 0, billDate: '2026-12-20', payMode: 'CREDIT' })).toBeNull();
    expect(newBillVatDeadline({ isVat: true, vatAmount: 130, billDate: '2026-12-01', payMode: 'CREDIT' })).toBeNull();
  });

  it("a vendor's written agreement signed on or before the bill gives the longer term", () => {
    const vendor = { payment_terms: 'CUSTOM', credit_days: 240, credit_agreement_date: '2026-12-01' };
    expect(newBillVatDeadline({ isVat: true, vatAmount: 130, billDate: '2026-12-20', payMode: 'CREDIT', vendor })).toBe('2027-08-17');
    expect(newBillVatDeadline({ isVat: true, vatAmount: 130, billDate: '2026-12-20', payMode: 'CREDIT', vendor: { ...vendor, credit_agreement_date: '2026-12-25' } })).toBe('2027-06-18');
  });

  it('a part payment on a VAT bill still inside its deadline leaves the credit at risk', () => {
    const bill = { is_vat: true, total_amount: 1130, paid_amount: 0, vat_credit_deadline: '2027-06-18' };
    expect(partPayLeavesVatAtRisk(bill, 500)).toBe(true);
    expect(partPayLeavesVatAtRisk(bill, 1130)).toBe(false);
    expect(partPayLeavesVatAtRisk({ ...bill, vat_credit_deadline: null }, 500)).toBe(false);
    expect(partPayLeavesVatAtRisk({ ...bill, vat_credit_reversed_at: '2027-06-19' }, 500)).toBe(false);
  });
});
