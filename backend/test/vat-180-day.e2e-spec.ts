import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';
import { ledgerTotals } from './helpers/school';
import { ScheduledTasksService } from '../src/application/services/scheduled-tasks.service';
import { PurchaseServiceImpl } from '../src/application/services/purchase.service.impl';

// VAT Act s.17(9) (Finance Ordinance 2083, in force 23 Mangsir 2083 =
// 9 Dec 2026): a VAT-registered buyer who has not paid a VAT bill in full
// within 180 days of its date loses the input VAT credit on it — reversed in
// the first period after day 180, never given back by paying later. A
// written credit agreement made before the supply, with a longer period, moves
// the deadline to that period. Plus credit terms (NET-90 / NET-180 / custom)
// on vendors and clients, and the "keep VAT" option on a late return.
describe('180-day input VAT rule and credit terms', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  const today = nepalToday();
  const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(JSON.stringify(r.body)); return r.body; };
  const plus = (date: string, n: number) => {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const day = (v: any) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
  const balance = async (name: string) => Number((await ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName: name } }))?.currentBalance ?? 0);
  const tasks = () => ctx.app.get(ScheduledTasksService);
  const line = (unitPrice = 1000) => [{ description: 'Cement', quantity: 1, unitPrice }];
  const vatPurchase = (extra: Record<string, unknown> = {}) => ok(admin.post('/api/v1/purchases', { dateAd: today, isVat: true, vendorName: 'Plain Vendor', items: line(), ...extra }));
  const bill = (id: string) => ctx.prisma.purchaseOrder.findUniqueOrThrow({ where: { id } });
  const notes = (type = 'VAT_CREDIT') => ctx.prisma.notification.findMany({ where: { companyId, type: type as any, user: { role: 'ADMIN' } }, orderBy: { createdAt: 'asc' } });
  const balanced = async () => {
    const t = await ledgerTotals(admin);
    expect(t.debit).toBeCloseTo(t.credit, 2);
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'VAT Co', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
  });
  afterAll(async () => { await ctx.app.close(); });

  describe('credit terms on vendors and clients', () => {
    it('NET-90, NET-180 and a custom number of days give the due date of an udharo bill', async () => {
      const v180 = await ok(admin.post('/api/v1/vendors', { name: 'Long Credit Traders', paymentTerms: 'NET-180' }));
      const p = await ok(admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorId: v180.id, vendorName: v180.name, items: line() }));
      expect(day(p.dueDate)).toBe(plus(today, 180));

      const custom = await ok(admin.post('/api/v1/vendors', { name: 'Agreed Terms Co', paymentTerms: 'CUSTOM', creditDays: 240 }));
      expect([custom.paymentTerms, custom.creditDays]).toEqual(['CUSTOM', 240]);
      const p2 = await ok(admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorId: custom.id, vendorName: custom.name, items: line() }));
      expect(day(p2.dueDate)).toBe(plus(today, 240));

      const c90 = await ok(admin.post('/api/v1/clients', { name: 'Ninety Day Client', paymentTerms: 'NET-90' }));
      const s = await ok(admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientId: c90.id, clientName: c90.name, items: line() }));
      expect(day(s.dueDate)).toBe(plus(today, 90));
    });

    it('custom terms need the number of days (1–3650); the days are dropped for other terms', async () => {
      expect((await admin.post('/api/v1/vendors', { name: 'No Days', paymentTerms: 'CUSTOM' })).status).toBe(400);
      expect((await admin.post('/api/v1/clients', { name: 'Zero Days', paymentTerms: 'CUSTOM', creditDays: 0 })).status).toBe(400);
      expect((await admin.post('/api/v1/clients', { name: 'Too Long', paymentTerms: 'CUSTOM', creditDays: 4000 })).status).toBe(400);
      const v = await ok(admin.post('/api/v1/vendors', { name: 'Net Thirty', paymentTerms: 'NET-30', creditDays: 99 }));
      expect(v.creditDays).toBeNull();
    });

    it('the written credit agreement date is saved on a vendor and a client', async () => {
      const v = await ok(admin.post('/api/v1/vendors', { name: 'Agreement Vendor', paymentTerms: 'CUSTOM', creditDays: 365, creditAgreementDate: plus(today, -10) }));
      expect(day(v.creditAgreementDate)).toBe(plus(today, -10));
      const c = await ok(admin.post('/api/v1/clients', { name: 'Agreement Client', creditAgreementDate: plus(today, -3) }));
      expect(day(c.creditAgreementDate)).toBe(plus(today, -3));
      expect((await admin.post('/api/v1/vendors', { name: 'Bad Date', creditAgreementDate: 'not-a-date' })).status).toBe(400);
    });
  });

  describe('the VAT claim deadline on a purchase bill', () => {
    it('a VAT bill: bill date + 180 days; a non-VAT bill has none', async () => {
      const p = await vatPurchase();
      expect(day(p.vatCreditDeadline)).toBe(plus(today, 180));
      const plain = await ok(admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorName: 'Plain Vendor', items: line() }));
      expect(plain.vatCreditDeadline).toBeNull();
    });

    it('a vendor\'s outstanding bills (Transactions → pay) carry the deadline, so a part payment can warn', async () => {
      const v = await ok(admin.post('/api/v1/vendors', { name: 'Outstanding Traders' }));
      const p = await vatPurchase({ vendorId: v.id, vendorName: v.name });
      await ok(admin.post('/api/v1/purchases', { dateAd: today, isVat: false, vendorId: v.id, vendorName: v.name, items: line() }));
      const owed = await ok(admin.get('/api/v1/party-payments/outstanding', { kind: 'VENDOR', partyId: v.id }));
      const byId = new Map(owed.items.map((i: any) => [i.id, i]));
      expect(day((byId.get(p.id) as any).vatCreditDeadline)).toBe(plus(today, 180));
      expect(owed.items.filter((i: any) => i.id !== p.id).every((i: any) => i.vatCreditDeadline == null)).toBe(true);
    });

    it('a written agreement made before the bill with a longer period moves the deadline to that period', async () => {
      const v = await ok(admin.post('/api/v1/vendors', { name: 'Year Credit Co', paymentTerms: 'CUSTOM', creditDays: 365, creditAgreementDate: plus(today, -5) }));
      const p = await vatPurchase({ vendorId: v.id, vendorName: v.name });
      expect(day(p.vatCreditDeadline)).toBe(plus(today, 365));
    });

    it('…but not a shorter period (the 180 days still apply), nor an agreement dated after the bill', async () => {
      const short = await ok(admin.post('/api/v1/vendors', { name: 'Sixty Day Co', paymentTerms: 'NET-60', creditAgreementDate: plus(today, -5) }));
      expect(day((await vatPurchase({ vendorId: short.id, vendorName: short.name })).vatCreditDeadline)).toBe(plus(today, 180));
      const late = await ok(admin.post('/api/v1/vendors', { name: 'Late Paper Co', paymentTerms: 'CUSTOM', creditDays: 365, creditAgreementDate: plus(today, 2) }));
      expect(day((await vatPurchase({ vendorId: late.id, vendorName: late.name })).vatCreditDeadline)).toBe(plus(today, 180));
    });

    it('an agreement recorded on the vendor later (dated before the bill) updates the deadline of its open bills', async () => {
      const v = await ok(admin.post('/api/v1/vendors', { name: 'Paper Later Co' }));
      const p = await vatPurchase({ vendorId: v.id, vendorName: v.name });
      expect(day(p.vatCreditDeadline)).toBe(plus(today, 180));
      await ok(admin.put(`/api/v1/vendors/${v.id}`, { paymentTerms: 'CUSTOM', creditDays: 300, creditAgreementDate: plus(today, -1) }));
      expect(day((await bill(p.id)).vatCreditDeadline)).toBe(plus(today, 300));
    });
  });

  describe('nightly: input VAT reversed on day 181 if the bill is not paid in full', () => {
    let unpaid: any;
    let partPaid: any;
    let paidOnTime: any;
    let paidLate: any;
    let returned: any;
    let deadline: string;
    let lost = 0;

    beforeAll(async () => {
      unpaid = await vatPurchase({ vendorName: 'Unpaid Traders' });
      partPaid = await vatPurchase({ vendorName: 'Part Paid Traders', payment: { type: 'PARTIAL', paymentMethod: 'CASH', amount: 500 } });
      paidOnTime = await vatPurchase({ vendorName: 'On Time Traders', payment: { type: 'FULL', paymentMethod: 'CASH' } });
      paidLate = await vatPurchase({ vendorName: 'Late Payer Traders' });
      returned = await vatPurchase({ vendorName: 'Returned Traders', items: [{ description: 'Cement', quantity: 10, unitPrice: 100 }] });
      // 4 of 10 sent back before the deadline (a normal debit note: VAT 52 comes off).
      await ok(admin.post('/api/v1/debit-notes', { purchaseOrderId: returned.id, dateAd: today, reason: 'Damaged', lines: [{ orderItemId: returned.items[0].id, quantity: 4 }] }));
      deadline = day(unpaid.vatCreditDeadline)!;
    });

    it('nothing happens on the deadline day itself', async () => {
      await tasks().reverseLapsedInputVat(deadline);
      expect((await bill(unpaid.id)).vatCreditReversedAt).toBeNull();
    });

    it('the day after: unpaid and part-paid bills lose the credit; a bill paid in full in time keeps it', async () => {
      const vatBefore = await balance('VAT Receivable');
      // Paid in full — but after the deadline: does not count.
      await ok(admin.post(`/api/v1/purchases/${paidLate.id}/payment`, { amount: 1130, paymentMethod: 'CASH', dateAd: plus(deadline, 1) }));

      await tasks().reverseLapsedInputVat(plus(deadline, 1));
      const [u, pp, ok1, late, ret] = await Promise.all([bill(unpaid.id), bill(partPaid.id), bill(paidOnTime.id), bill(paidLate.id), bill(returned.id)]);
      expect([u.vatCreditReversedAt, pp.vatCreditReversedAt, late.vatCreditReversedAt].every(Boolean)).toBe(true);
      expect(ok1.vatCreditReversedAt).toBeNull();
      expect([Number(u.vatCreditReversedAmount), Number(pp.vatCreditReversedAmount), Number(late.vatCreditReversedAmount)]).toEqual([130, 130, 130]);
      // Only the VAT left after the debit note: 130 − 52.
      expect(Number(ret.vatCreditReversedAmount)).toBe(78);
      // Every unpaid VAT bill made today (earlier tests too) shares this deadline.
      const reversed = await ctx.prisma.purchaseOrder.findMany({ where: { companyId, vatCreditReversedAt: { not: null } } });
      expect(reversed.every((b) => day(b.vatCreditDeadline) === deadline)).toBe(true);
      lost = reversed.reduce((s, b) => s + Number(b.vatCreditReversedAmount), 0);
      expect(lost).toBeGreaterThanOrEqual(130 * 3 + 78);
      expect(await balance('VAT Receivable')).toBeCloseTo(vatBefore - lost, 2);
      expect(await balance('VAT Credit Lost')).toBeCloseTo(lost, 2);

      const entries = await ctx.prisma.ledgerEntry.findMany({ where: { companyId, referenceType: 'INPUT_VAT_REVERSAL', referenceId: unpaid.id } });
      expect(entries).toHaveLength(2);
      expect(entries.every((e) => day(e.dateAd) === plus(deadline, 1))).toBe(true);
      await balanced();
    });

    it('runs once: a second night books nothing more', async () => {
      const count = await ctx.prisma.ledgerEntry.count({ where: { companyId, referenceType: 'INPUT_VAT_REVERSAL' } });
      await tasks().reverseLapsedInputVat(plus(deadline, 2));
      expect(await ctx.prisma.ledgerEntry.count({ where: { companyId, referenceType: 'INPUT_VAT_REVERSAL' } })).toBe(count);
    });

    it('paying later does not bring the credit back', async () => {
      const vat = await balance('VAT Receivable');
      await ok(admin.post(`/api/v1/purchases/${unpaid.id}/payment`, { amount: 1130, paymentMethod: 'CASH', dateAd: plus(deadline, 3) }));
      await tasks().reverseLapsedInputVat(plus(deadline, 4));
      expect(await balance('VAT Receivable')).toBeCloseTo(vat, 2);
      expect(Number((await bill(unpaid.id)).vatCreditReversedAmount)).toBe(130);
    });

    it('admins are told which bills lost the credit', async () => {
      const sent = await notes();
      expect(sent.some((n) => /VAT credit lost/i.test(n.title) && n.message.includes('Unpaid Traders'))).toBe(true);
    });

    it('the VAT register shows the reversal in the period it was booked: VAT to pay goes up', async () => {
      const reg = await ok(admin.get('/api/v1/reports/vat-register', { from: plus(deadline, 1), to: plus(deadline, 1) }));
      const row = reg.purchases.find((r: any) => r.isVatReversal && r.ourNumber === unpaid.orderNumber);
      expect(row).toMatchObject({ vat: -130 });
      expect(reg.purchaseTotals.vat).toBeCloseTo(-lost, 2);
      expect(reg.vatPayable).toBeCloseTo(lost, 2);
    });

    it('a cancelled bill is never reversed', async () => {
      const p = await vatPurchase({ vendorName: 'Cancelled Traders' });
      await ok(admin.post(`/api/v1/purchases/${p.id}/cancel`, { reason: 'Entered twice' }));
      await tasks().reverseLapsedInputVat(plus(day(p.vatCreditDeadline)!, 1));
      expect((await bill(p.id)).vatCreditReversedAt).toBeNull();
    });

    it('cancelling a bill whose credit was taken back undoes that too (VAT Receivable is not reduced twice)', async () => {
      const p = await vatPurchase({ vendorName: 'Reversed Then Cancelled' });
      await tasks().reverseLapsedInputVat(plus(day(p.vatCreditDeadline)!, 1));
      expect(Number((await bill(p.id)).vatCreditReversedAmount)).toBe(130);
      const vat = await balance('VAT Receivable');
      const lostBefore = await balance('VAT Credit Lost');
      await ok(admin.post(`/api/v1/purchases/${p.id}/cancel`, { reason: 'Never received' }));
      // The bill's own +130 is reversed (−130) and the lost-credit −130 is undone (+130).
      expect(await balance('VAT Receivable')).toBeCloseTo(vat, 2);
      expect(await balance('VAT Credit Lost')).toBeCloseTo(lostBefore - 130, 2);
      expect(await ctx.prisma.ledgerEntry.count({ where: { companyId, referenceType: 'INPUT_VAT_REVERSAL_CANCEL', referenceId: p.id } })).toBe(2);
      const reg = await ok(admin.get('/api/v1/reports/vat-register', { from: today, to: today }));
      const rows = reg.purchases.filter((r: any) => r.ourNumber === p.orderNumber && r.isCancellation);
      // Cancel lines today: the bill (VAT −130) and the reversal undone (VAT +130).
      expect(rows.map((r: any) => r.vat).sort()).toEqual([-130, 130]);
      await balanced();
    });

    it('a deadline in a closed fiscal year is skipped (not marked) and the admin is told', async () => {
      const p = await vatPurchase({ vendorName: 'Closed Year Traders' });
      // Pretend the deadline fell inside a year that is now closed.
      await ctx.prisma.purchaseOrder.update({ where: { id: p.id }, data: { vatCreditDeadline: new Date('2025-07-01T00:00:00Z') } });
      const user = await ctx.prisma.user.findFirstOrThrow({ where: { role: 'ADMIN', userCompanies: { some: { companyId } } } });
      await ctx.prisma.fiscalYearClose.create({ data: { companyId, fiscalYear: '2081-82', closedByUserId: user.id, totalIncome: 0, totalExpense: 0, netProfit: 0 } });
      await tasks().reverseLapsedInputVat(today);
      expect((await bill(p.id)).vatCreditReversedAt).toBeNull();
      expect((await notes()).some((n) => n.message.includes('Closed Year Traders') && /closed/i.test(n.message))).toBe(true);
      await ctx.prisma.fiscalYearClose.deleteMany({ where: { companyId } });
    });
  });

  describe('reminders before the deadline', () => {
    it('30, 15 and 7 days before: one reminder per stage, never repeated', async () => {
      const p = await vatPurchase({ vendorName: 'Reminder Traders' });
      const deadline = day(p.vatCreditDeadline)!;
      const count = async () => (await notes()).filter((n) => n.message.includes('Reminder Traders') && /claim deadline/i.test(n.title)).length;
      const before = await count();
      await tasks().notifyVatCreditDeadlines(plus(deadline, -31));
      expect(await count()).toBe(before);
      await tasks().notifyVatCreditDeadlines(plus(deadline, -30));
      expect(await count()).toBe(before + 1);
      await tasks().notifyVatCreditDeadlines(plus(deadline, -29));
      expect(await count()).toBe(before + 1);
      await tasks().notifyVatCreditDeadlines(plus(deadline, -7));
      expect(await count()).toBe(before + 2);
      expect((await bill(p.id)).vatCreditReminder).toBe('7');
    });

    it('a bill paid in full gets no reminder', async () => {
      const p = await vatPurchase({ vendorName: 'Settled Traders', payment: { type: 'FULL', paymentMethod: 'CASH' } });
      await tasks().notifyVatCreditDeadlines(plus(day(p.vatCreditDeadline)!, -7));
      expect((await bill(p.id)).vatCreditReminder).toBeNull();
    });

    it('the dashboard lists VAT credit at risk (unpaid VAT bills within 30 days of the deadline, and lost)', async () => {
      expect((await admin.get('/api/v1/purchases/vat-credit-at-risk')).status).toBe(200);
      const res = await ctx.app.get(PurchaseServiceImpl).vatCreditAtRisk(companyId, plus(today, 160));
      expect(res.atRisk.some((b: any) => b.vendorName === 'Reminder Traders' && b.daysLeft === 20 && b.vat === 130)).toBe(true);
      expect(res.atRisk.every((b: any) => b.vendorName !== 'Settled Traders')).toBe(true);
      expect(res.totals.atRiskVat).toBeGreaterThan(0);
    });
  });

  describe('"keep VAT" on a return made after the credit term (partner\'s rule)', () => {
    let expired: any;
    let inTerm: any;
    beforeAll(async () => {
      // Bill dated yesterday, due yesterday: the credit term is over today.
      expired = await vatPurchase({ dateAd: plus(today, -1), dueDate: plus(today, -1), vendorName: 'Expired Term Traders', items: [{ description: 'Cement', quantity: 10, unitPrice: 100 }] });
      inTerm = await vatPurchase({ dueDate: plus(today, 30), vendorName: 'In Term Traders', items: [{ description: 'Cement', quantity: 10, unitPrice: 100 }] });
    });

    it('refused while the bill is still within its credit term', async () => {
      const res = await admin.post('/api/v1/debit-notes', { purchaseOrderId: inTerm.id, dateAd: today, reason: 'Damaged', vatRetained: true, lines: [{ orderItemId: inTerm.items[0].id, quantity: 1 }] });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/credit term/i);
    });

    it('after the term: the return takes off only the amount before VAT; the VAT stays owed on the bill', async () => {
      const [vat, ap, pr] = [await balance('VAT Receivable'), await balance('Accounts Payable'), await balance('Purchase Returns')];
      const note = await ok(admin.post('/api/v1/debit-notes', { purchaseOrderId: expired.id, dateAd: today, reason: 'Damaged', vatRetained: true, lines: [{ orderItemId: expired.items[0].id, quantity: 2 }] }));
      expect([note.vatRetained, Number(note.amount), Number(note.vatAmount)]).toEqual([true, 200, 0]);
      expect(await balance('VAT Receivable')).toBeCloseTo(vat, 2);
      expect(await balance('Accounts Payable')).toBeCloseTo(ap - 200, 2);
      expect(await balance('Purchase Returns')).toBeCloseTo(pr + 200, 2);
      const b = await ok(admin.get(`/api/v1/purchases/${expired.id}`));
      // 1130 − 200: the 130 VAT is still owed.
      expect([Number(b.returnedAmount), Number(b.returnedVat)]).toEqual([200, 0]);
      const reg = await ok(admin.get('/api/v1/reports/vat-register', { from: today, to: today }));
      expect(reg.purchases.find((r: any) => r.number === note.debitNoteNumber)).toMatchObject({ total: -200, taxable: -200, exempt: 0, vat: 0 });
      await balanced();
    });

    it('goods returned with the VAT kept can\'t be returned again as an amount (the kept VAT is not goods)', async () => {
      const p = await vatPurchase({ dateAd: plus(today, -1), dueDate: plus(today, -1), vendorName: 'All Back Traders', items: [{ description: 'Cement', quantity: 10, unitPrice: 100 }] });
      await ok(admin.post('/api/v1/debit-notes', { purchaseOrderId: p.id, dateAd: today, reason: 'All back', vatRetained: true, lines: [{ orderItemId: p.items[0].id, quantity: 10 }] }));
      // 130 VAT is all that is left on the bill: an amount return of 115 (+15 VAT = 130) is refused.
      const res = await admin.post('/api/v1/debit-notes', { purchaseOrderId: p.id, dateAd: today, reason: 'Discount', amount: 115 });
      expect(res.status).toBe(400);
      const b = await ok(admin.get(`/api/v1/purchases/${p.id}`));
      expect([Number(b.returnedAmount), Number(b.returnedVat)]).toEqual([1000, 0]);
    });

    it('without the option, a late return still takes the VAT off as usual', async () => {
      const note = await ok(admin.post('/api/v1/debit-notes', { purchaseOrderId: expired.id, dateAd: today, reason: 'Damaged', lines: [{ orderItemId: expired.items[0].id, quantity: 1 }] }));
      expect([note.vatRetained, Number(note.vatAmount)]).toEqual([false, 13]);
    });

    it('a purchase whose VAT credit was already reversed: the option is forced on (no second reversal)', async () => {
      const p = await vatPurchase({ vendorName: 'Reversed Then Returned', items: [{ description: 'Cement', quantity: 10, unitPrice: 100 }] });
      await tasks().reverseLapsedInputVat(plus(day(p.vatCreditDeadline)!, 1));
      const vat = await balance('VAT Receivable');
      const note = await ok(admin.post('/api/v1/debit-notes', { purchaseOrderId: p.id, dateAd: today, reason: 'Damaged', lines: [{ orderItemId: p.items[0].id, quantity: 3 }] }));
      expect([note.vatRetained, Number(note.vatAmount), Number(note.amount)]).toEqual([true, 0, 300]);
      expect(await balance('VAT Receivable')).toBeCloseTo(vat, 2);
      await balanced();
    });

    it('a credit note on a sale works the same way (VAT Payable stays)', async () => {
      const s = await ok(admin.post('/api/v1/sales', { dateAd: plus(today, -1), dueDate: plus(today, -1), isVat: true, clientName: 'Late Return Client', items: [{ description: 'Cement', quantity: 5, unitPrice: 100 }] }));
      const vat = await balance('VAT Payable');
      const note = await ok(admin.post('/api/v1/credit-notes', { salesOrderId: s.id, dateAd: today, reason: 'Returned', vatRetained: true, lines: [{ orderItemId: s.items[0].id, quantity: 1 }] }));
      expect([note.vatRetained, Number(note.amount), Number(note.vatAmount)]).toEqual([true, 100, 0]);
      expect(await balance('VAT Payable')).toBeCloseTo(vat, 2);
      await balanced();
    });

    it('the option means nothing on a bill without VAT: refused', async () => {
      const s = await ok(admin.post('/api/v1/sales', { dateAd: plus(today, -1), dueDate: plus(today, -1), isVat: false, clientName: 'No VAT Client', items: [{ description: 'Cement', quantity: 5, unitPrice: 100 }] }));
      expect((await admin.post('/api/v1/credit-notes', { salesOrderId: s.id, dateAd: today, reason: 'Returned', vatRetained: true, amount: 100 })).status).toBe(400);
    });
  });
});
