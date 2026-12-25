import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday } from './helpers/app';
import { ledgerTotals } from './helpers/school';

// Finance Ordinance No. 21 of 2083 (in force 9 Dec 2026): a service exported
// is zero-rated only when billed in foreign currency. An export billed in NPR
// charges 13% on its services (and labour); its goods stay zero-rated. A line
// is GOODS when it is a stock item, else SERVICE, unless it says otherwise.
describe('Exported services: zero-rated only in foreign currency', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  let tea: string;
  const today = nepalToday();
  const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const fail = async (p: Promise<any>) => { const r = await p; return [r.status, r.body.message]; };
  const balance = async (name: string) => Number((await ctx.prisma.ledgerAccount.findFirst({ where: { companyId, accountName: name } }))?.currentBalance ?? 0);
  const balanced = async () => { const t = await ledgerTotals(admin); expect(t.debit).toBeCloseTo(t.credit, 2); };
  const registerRow = async (number: string, day = today) =>
    (await ok(admin.get('/api/v1/reports/vat-register', { from: day, to: day }))).sales.find((r: any) => r.number === number);
  const sale = (items: any[], trade: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Overseas Client', items, trade: { country: 'USA', ...trade }, ...extra });
  const design = { description: 'Website design', quantity: 1, unitPrice: 10_000 };

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'Himal Exports', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
    tea = (await ok(admin.post('/api/v1/inventory', { itemName: 'Tea', unit: 'kg', quantity: 100, unitPurchasePrice: 300, unitSellingPrice: 500 }))).id;
  });
  afterAll(async () => { await ctx.app.close(); });

  it('a service billed in USD stays zero-rated', async () => {
    const s = await ok(sale([{ ...design, unitPrice: 100 }], { currency: 'USD', exchangeRate: 133 }));
    expect([s.isVat, Number(s.vatAmount), Number(s.totalAmount)]).toEqual([false, 0, 13_300]);
    expect(s.items[0].lineType).toBe('SERVICE');
    expect(await registerRow(s.invoiceNumber)).toMatchObject({ export: 13_300, taxable: 0, vat: 0 });
  });

  it('a service billed in NPR is charged 13% VAT (posted to VAT Payable, taxable in the register)', async () => {
    const vat = await balance('VAT Payable');
    const s = await ok(sale([design], { currency: 'NPR' }));
    expect([s.isVat, Number(s.vatAmount), Number(s.totalAmount)]).toEqual([true, 1_300, 11_300]);
    expect([Number(s.taxableAmount), Number(s.exemptAmount)]).toEqual([10_000, 0]);
    expect(await balance('VAT Payable')).toBeCloseTo(vat + 1_300, 2);
    expect(await registerRow(s.invoiceNumber)).toMatchObject({ total: 11_300, taxable: 10_000, export: 0, exempt: 0, vat: 1_300 });
    await balanced();
  });

  it('goods billed in NPR stay zero-rated (a stock item is GOODS; a typed line can say GOODS)', async () => {
    const s = await ok(sale([
      { inventoryItemId: tea, description: 'Tea', quantity: 2, unitPrice: 500 },
      { description: 'Pashmina shawl', quantity: 1, unitPrice: 4_000, lineType: 'GOODS' },
    ], { currency: 'NPR' }));
    expect([s.isVat, Number(s.vatAmount), Number(s.totalAmount)]).toEqual([false, 0, 5_000]);
    expect(s.items.map((i: any) => i.lineType)).toEqual(['GOODS', 'GOODS']);
    expect(await registerRow(s.invoiceNumber)).toMatchObject({ export: 5_000, taxable: 0, vat: 0 });
  });

  describe('goods and a service on one NPR export', () => {
    let s: any;
    it('VAT on the service and labour only; the register shows goods as export, the service as taxable', async () => {
      s = await ok(sale([
        { inventoryItemId: tea, description: 'Tea', quantity: 4, unitPrice: 500 },
        { description: 'Packing & handling', quantity: 1, unitPrice: 1_000 },
      ], { currency: 'NPR' }, { laborCharges: 500 }));
      // Taxed: 1000 service + 500 labour = 1500 → VAT 195. Zero-rated: 2000 tea.
      expect([s.isVat, Number(s.vatAmount), Number(s.totalAmount), Number(s.taxableAmount), Number(s.exemptAmount)]).toEqual([true, 195, 3_695, 1_500, 2_000]);
      expect(await registerRow(s.invoiceNumber)).toMatchObject({ total: 3_695, taxable: 1_500, export: 2_000, exempt: 0, vat: 195 });
      await balanced();
    });

    it('returning the zero-rated goods takes off no VAT; returning the service takes off 13%', async () => {
      const [teaLine, svcLine] = s.items;
      const g = await ok(admin.post('/api/v1/credit-notes', { salesOrderId: s.id, dateAd: today, reason: 'Damaged', lines: [{ orderItemId: teaLine.id, quantity: 1 }] }));
      expect([Number(g.amount), Number(g.vatAmount)]).toEqual([500, 0]);
      const v = await ok(admin.post('/api/v1/credit-notes', { salesOrderId: s.id, dateAd: today, reason: 'Not done', lines: [{ orderItemId: svcLine.id, quantity: 1 }] }));
      // A note's amount includes its VAT.
      expect([Number(v.amount), Number(v.vatAmount)]).toEqual([1_130, 130]);
      await balanced();
    });
  });

  it('an NPR export dated before 9 Dec 2026 keeps the old treatment (all zero-rated)', async () => {
    const s = await ok(sale([design], { currency: 'NPR' }, { dateAd: '2026-12-01' }));
    expect([s.isVat, Number(s.vatAmount)]).toEqual([false, 0]);
  });

  it('refused: VAT asked on an export that has nothing taxable; an unknown line type', async () => {
    expect((await fail(sale([{ ...design, unitPrice: 100 }], { currency: 'USD', exchangeRate: 133 }, { isVat: true })))[0]).toBe(400);
    expect((await fail(sale([{ inventoryItemId: tea, description: 'Tea', quantity: 1, unitPrice: 500 }], { currency: 'NPR' }, { isVat: true })))[0]).toBe(400);
    expect(await fail(sale([{ ...design, lineType: 'MAGIC' }], { currency: 'NPR' }))).toEqual([400, 'Line type must be GOODS or SERVICE']);
  });

  it('a home (non-export) bill keeps a line type too, but it changes nothing', async () => {
    const s = await ok(admin.post('/api/v1/sales', { dateAd: today, isVat: true, clientName: 'Local', items: [design] }));
    expect([Number(s.vatAmount), s.items[0].lineType]).toEqual([1_300, 'SERVICE']);
  });
});
