import { createTestApp, resetDb, createCompany, loginAs, Api, TestContext, nepalToday, PREMIUM } from './helpers/app';

// Files can be attached wherever a paper exists, and each lands where people
// look for it:
//   Quotations           → Memo → Quotations (every quotation, files or not)
//   Memo, any tab        → several files, only this company's uploads
//   Clients / Vendors    → Memo → Supporting Documents (party papers)
//   Cheques              → Memo → Supporting Documents (cheque photo), plus the payment's proof
//   Employees / My Leave → kept on the record only (private: not in Memo)
describe('Attachments everywhere', () => {
  let ctx: TestContext;
  let admin: Api;
  let companyId: string;
  let otherCompanyId: string;
  const today = nepalToday();
  let seq = 0;
  const file = (company = companyId) => `/uploads/${company}_${String(++seq).padStart(8, '0')}-1111-4111-8111-${'1'.repeat(12)}.jpg`;
  const ok = async (p: Promise<any>) => { const r = await p; if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const memos = (referenceId: string, all = false) => ctx.prisma.memoDocument.findMany({ where: { companyId, referenceId, ...(all ? {} : { deletedAt: null }) }, orderBy: { createdAt: 'asc' } });
  const quote = (extra: object = {}) => ok(admin.post('/api/v1/quotations', {
    clientName: 'Gopal Store', clientContact: '9800000000', dateAd: today, totalAmount: 0,
    items: [{ description: 'Cement', quantity: 10, unitPrice: 800 }], ...extra,
  }));

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    companyId = (await createCompany(ctx.prisma, { name: 'Attach Co', businessType: 'RETAIL', modules: [] })).id;
    otherCompanyId = (await createCompany(ctx.prisma, { name: 'Other Co', businessType: 'RETAIL', modules: [] })).id;
    admin = (await loginAs(ctx, companyId, 'ADMIN')).api;
  });
  afterAll(async () => { await ctx.app.close(); });

  describe('Quotations → Memo → Quotations', () => {
    it('a quotation without files is still listed in Memo with its number, client, amount and status', async () => {
      const q = await quote();
      const [memo] = await memos(q.id);
      expect(memo).toMatchObject({
        category: 'quotation', clientName: 'Gopal Store', clientContact: '9800000000',
        linkedReference: q.quotationNumber, status: 'Quoted',
      });
      expect(memo.title).toBe(`Quotation - Gopal Store - ${q.quotationNumber}`);
      expect(Number(memo.amount)).toBe(8000);
      expect(memo.attachments).toBeNull();
      const row = (await ok(admin.get('/api/v1/quotations'))).find((x: any) => x.id === q.id);
      expect(row.files).toEqual([]);
    });

    it('files attached to a quotation are filed with it and shown on the list (📎)', async () => {
      const f1 = file(); const f2 = file();
      const q = await quote({ attachments: [{ url: f1 }, f2] });
      const [memo] = await memos(q.id);
      expect(memo.attachments).toEqual([f1, f2]);
      expect(memo.documentUrl).toBe(f1);
      const row = (await ok(admin.get('/api/v1/quotations'))).find((x: any) => x.id === q.id);
      expect(row.files).toEqual([f1, f2]);
      expect((await ok(admin.get(`/api/v1/quotations/${q.id}`))).files).toEqual([f1, f2]);
    });

    it("only this company's uploads can be attached", async () => {
      const res = await admin.post('/api/v1/quotations', {
        clientName: 'X', dateAd: today, totalAmount: 0, items: [{ description: 'A', quantity: 1, unitPrice: 1 }],
        attachments: [file(otherCompanyId)],
      });
      expect(res.status).toBe(400);
      const bad = await admin.post('/api/v1/quotations', {
        clientName: 'X', dateAd: today, totalAmount: 0, items: [{ description: 'A', quantity: 1, unitPrice: 1 }],
        attachments: ['https://evil.example/x.jpg'],
      });
      expect(bad.status).toBe(400);
    });

    it('editing the quotation keeps its Memo entry up to date; files change only when sent', async () => {
      const f1 = file(); const f2 = file();
      const q = await quote({ attachments: [f1] });
      await ok(admin.put(`/api/v1/quotations/${q.id}`, { remark: 'REVISED', clientName: 'Gopal Traders', items: [{ description: 'Cement', quantity: 5, unitPrice: 800 }] }));
      let [memo] = await memos(q.id);
      expect(memo).toMatchObject({ status: 'Revised', clientName: 'Gopal Traders', attachments: [f1] });
      expect(Number(memo.amount)).toBe(4000);
      expect(memo.title).toBe(`Quotation - Gopal Traders - ${q.quotationNumber}`);

      await ok(admin.put(`/api/v1/quotations/${q.id}`, { attachments: [f2] }));
      [memo] = await memos(q.id);
      expect(memo.attachments).toEqual([f2]);

      // Removing every file keeps the quotation in Memo, without files.
      await ok(admin.put(`/api/v1/quotations/${q.id}`, { attachments: [] }));
      const all = await memos(q.id);
      expect(all).toHaveLength(1);
      expect(all[0].attachments).toBeNull();
      expect(all[0].documentUrl).toBeNull();
    });

    it('To Sale: Memo says Billed and the files go to the new bill in Sales Bills; deleting the bill puts it back to Quoted, restoring to Billed', async () => {
      const f1 = file();
      const q = await quote({ attachments: [f1] });
      const sale = await ok(admin.post(`/api/v1/quotations/${q.id}/convert`, {}));
      expect((await memos(q.id))[0].status).toBe('Billed');
      const [billMemo] = await memos(sale.id);
      expect(billMemo).toMatchObject({ category: 'sales_bill', linkedReference: sale.invoiceNumber, attachments: [f1] });
      expect((await ok(admin.get('/api/v1/sales'))).find((b: any) => b.id === sale.id).billFiles).toEqual([f1]);

      await ok(admin.del(`/api/v1/sales/${sale.id}`));
      expect((await memos(q.id))[0].status).toBe('Quoted');
      expect(await memos(sale.id)).toHaveLength(0);

      await ok(admin.post('/api/v1/recycle-bin/restore', { id: sale.id, type: 'sales', companyId }));
      expect((await memos(q.id))[0].status).toBe('Billed');
      expect(await memos(sale.id)).toHaveLength(1);
    });

    it('a quotation billed without files files nothing in Sales Bills', async () => {
      const q = await quote();
      const sale = await ok(admin.post(`/api/v1/quotations/${q.id}/convert`, {}));
      expect(await memos(sale.id)).toHaveLength(0);
    });

    it('deleting a quotation sends its Memo entry to the Recycle Bin', async () => {
      const q = await quote({ attachments: [file()] });
      await ok(admin.del(`/api/v1/quotations/${q.id}`));
      expect(await memos(q.id)).toHaveLength(0);
      expect((await memos(q.id, true))[0].deletedAt).not.toBeNull();
    });
  });

  describe('Memo → Add Document', () => {
    it('every tab takes several files; the first one is the main document', async () => {
      for (const category of ['quotation', 'job_card', 'order_slip', 'extra_work', 'letter']) {
        const f1 = file(); const f2 = file();
        const doc = await ok(admin.post('/api/v1/memos', { category, dateAd: today, clientName: 'Hari', attachments: [f1, f2] }));
        expect(doc.attachments).toEqual([f1, f2]);
        expect(doc.documentUrl).toBe(f1);
      }
    });

    it("refuses files that aren't this company's uploads", async () => {
      expect((await admin.post('/api/v1/memos', { category: 'job_card', dateAd: today, attachments: [file(otherCompanyId)] })).status).toBe(400);
      expect((await admin.post('/api/v1/memos', { category: 'job_card', dateAd: today, documentUrl: 'https://evil.example/a.pdf' })).status).toBe(400);
    });

    it('editing replaces the files; an empty list removes them', async () => {
      const doc = await ok(admin.post('/api/v1/memos', { category: 'order_slip', dateAd: today, attachments: [file()] }));
      const f2 = file();
      expect((await ok(admin.put(`/api/v1/memos/${doc.id}`, { attachments: [f2] }))).documentUrl).toBe(f2);
      const cleared = await ok(admin.put(`/api/v1/memos/${doc.id}`, { attachments: [] }));
      expect(cleared.attachments).toBeNull();
      expect(cleared.documentUrl).toBeNull();
    });
  });

  describe('Clients / Vendors → Memo → Supporting Documents', () => {
    it("a client's papers are filed under Supporting Documents and shown on the list", async () => {
      const f1 = file();
      const client = await ok(admin.post('/api/v1/clients', { name: 'Shyam Hardware', phone: '9811111111', panVat: '123456789', attachments: [f1] }));
      const [memo] = await memos(client.id);
      expect(memo).toMatchObject({ category: 'supporting_doc', docType: 'party', clientName: 'Shyam Hardware', attachments: [f1] });
      expect(memo.title).toBe('Client papers - Shyam Hardware');
      expect((await ok(admin.get('/api/v1/clients'))).find((c: any) => c.id === client.id).files).toEqual([f1]);
    });

    it('editing replaces the papers; removing them all takes the entry out of Memo', async () => {
      const client = await ok(admin.post('/api/v1/clients', { name: 'Ram Traders', attachments: [file()] }));
      const f2 = file();
      await ok(admin.put(`/api/v1/clients/${client.id}`, { name: 'Ram Traders Pvt', attachments: [f2] }));
      let docs = await memos(client.id);
      expect(docs).toHaveLength(1);
      expect(docs[0]).toMatchObject({ attachments: [f2], title: 'Client papers - Ram Traders Pvt', clientName: 'Ram Traders Pvt' });
      // A rename alone (no files sent) keeps the files and renames the entry.
      await ok(admin.put(`/api/v1/clients/${client.id}`, { name: 'Ram & Sons' }));
      docs = await memos(client.id);
      expect(docs[0]).toMatchObject({ attachments: [f2], clientName: 'Ram & Sons' });
      await ok(admin.put(`/api/v1/clients/${client.id}`, { attachments: [] }));
      expect(await memos(client.id)).toHaveLength(0);
    });

    it('deleting a client bins its papers; restoring brings them back', async () => {
      const client = await ok(admin.post('/api/v1/clients', { name: 'Bin Me', attachments: [file()] }));
      await ok(admin.del(`/api/v1/clients/${client.id}`));
      expect(await memos(client.id)).toHaveLength(0);
      await ok(admin.post('/api/v1/recycle-bin/restore', { id: client.id, type: 'client', companyId }));
      expect(await memos(client.id)).toHaveLength(1);
    });

    it("a vendor's papers too", async () => {
      const f1 = file();
      const vendor = await ok(admin.post('/api/v1/vendors', { name: 'Hari Suppliers', attachments: [f1] }));
      const [memo] = await memos(vendor.id);
      expect(memo).toMatchObject({ category: 'supporting_doc', docType: 'party', vendorName: 'Hari Suppliers', attachments: [f1] });
      expect(memo.title).toBe('Vendor papers - Hari Suppliers');
      expect((await ok(admin.get('/api/v1/vendors'))).find((v: any) => v.id === vendor.id).files).toEqual([f1]);
      await ok(admin.del(`/api/v1/vendors/${vendor.id}`));
      expect(await memos(vendor.id)).toHaveLength(0);
      await ok(admin.post('/api/v1/recycle-bin/restore', { id: vendor.id, type: 'vendor', companyId }));
      expect(await memos(vendor.id)).toHaveLength(1);
    });

    it("refuses another company's files", async () => {
      expect((await admin.post('/api/v1/clients', { name: 'Nope', attachments: [file(otherCompanyId)] })).status).toBe(400);
    });
  });

  describe('Cheques', () => {
    it("a cheque shows its payment's proof, and a cheque photo can be added (Memo → Supporting Documents)", async () => {
      const proof = file();
      const sale = await ok(admin.post('/api/v1/sales', { dateAd: today, isVat: false, clientName: 'Cheque Client', items: [{ description: 'Rice', quantity: 1, unitPrice: 5000 }] }));
      await ok(admin.post(`/api/v1/sales/${sale.id}/payment`, { amount: 5000, paymentMethod: 'CHEQUE', dateAd: today, referenceNumber: 'CHQ-77', attachments: [proof] }));
      let cheque = (await ok(admin.get('/api/v1/cheques'))).find((c: any) => c.chequeNumber === 'CHQ-77');
      expect(cheque.files).toEqual([proof]);

      const photo = file();
      await ok(admin.patch(`/api/v1/cheques/${cheque.id}/attachments`, { attachments: [photo] }));
      const [memo] = await memos(cheque.id);
      expect(memo).toMatchObject({ category: 'supporting_doc', docType: 'cheque', linkedReference: 'Cheque CHQ-77', clientName: 'Cheque Client', attachments: [photo] });
      expect(Number(memo.amount)).toBe(5000);
      cheque = (await ok(admin.get('/api/v1/cheques'))).find((c: any) => c.chequeNumber === 'CHQ-77');
      expect(cheque.files).toEqual([photo, proof]);
      expect(cheque.chequeFiles).toEqual([photo]);

      await ok(admin.patch(`/api/v1/cheques/${cheque.id}/attachments`, { attachments: [] }));
      expect(await memos(cheque.id)).toHaveLength(0);
      expect((await admin.patch(`/api/v1/cheques/${cheque.id}/attachments`, { attachments: [file(otherCompanyId)] })).status).toBe(400);
    });
  });

  describe('Employees (private papers)', () => {
    it('papers are kept on the employee, not in Memo; the directory never shows them', async () => {
      const f1 = file(); const f2 = file();
      const emp = await ok(admin.post('/api/v1/employees', {
        name: 'Sita Sharma', basicSalary: 20000,
        documents: [{ url: f1, type: 'citizenship' }, { url: f2, type: 'cv', name: 'Sita CV.pdf' }],
      }));
      expect(emp.documents).toEqual([{ url: f1, type: 'citizenship', name: null }, { url: f2, type: 'cv', name: 'Sita CV.pdf' }]);
      expect(await memos(emp.id)).toHaveLength(0);
      expect((await ok(admin.get('/api/v1/employees'))).find((e: any) => e.id === emp.id).documents).toHaveLength(2);
      const dir = (await ok(admin.get('/api/v1/employees/directory'))).find((e: any) => e.id === emp.id);
      expect(dir.documents).toBeUndefined();

      const updated = await ok(admin.put(`/api/v1/employees/${emp.id}`, { documents: [{ url: f2, type: 'contract' }] }));
      expect(updated.documents).toEqual([{ url: f2, type: 'contract', name: null }]);
      // Other edits keep the papers.
      expect((await ok(admin.put(`/api/v1/employees/${emp.id}`, { phone: '9822222222' }))).documents).toHaveLength(1);
    });

    it('refuses unknown paper types and other companies\' files', async () => {
      expect((await admin.post('/api/v1/employees', { name: 'X', documents: [{ url: file(), type: 'selfie' }] })).status).toBe(400);
      expect((await admin.post('/api/v1/employees', { name: 'X', documents: [{ url: file(otherCompanyId), type: 'cv' }] })).status).toBe(400);
    });
  });

  describe('My Leave (private papers)', () => {
    let school: string;
    let schoolAdmin: Api;
    let teacher: Api;
    let sickId: string;

    beforeAll(async () => {
      school = (await createCompany(ctx.prisma, { modules: PREMIUM })).id;
      schoolAdmin = (await loginAs(ctx, school, 'ADMIN')).api;
      teacher = (await loginAs(ctx, school, 'TEACHER')).api;
      await teacher.get('/api/v1/attendance/self/today');
      sickId = (await ok(schoolAdmin.post('/api/v1/leave/types', { name: 'Sick Leave', daysPerYear: 12, isPaid: true }))).id;
    });

    it('a teacher can upload a file (for the medical certificate)', async () => {
      const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
      const res = await teacher.agent.post('/api/v1/upload').query({ companyId: school }).attach('file', PNG, 'certificate.png');
      expect(res.status).toBe(201);
      expect(res.body.url).toMatch(new RegExp(`^/uploads/${school}_`));
    });

    it('the certificate is kept on the request; the approver sees it; nothing goes to Memo', async () => {
      const cert = file(school);
      const req = await ok(teacher.post('/api/v1/leave/self/requests', { leaveTypeId: sickId, startDate: '2026-11-02', endDate: '2026-11-03', reason: 'Fever', attachments: [cert] }));
      expect(req.attachments).toEqual([cert]);
      const mine = (await ok(teacher.get('/api/v1/leave/self/requests'))).find((r: any) => r.id === req.id);
      expect(mine.attachments).toEqual([cert]);
      const forApprover = (await ok(schoolAdmin.get('/api/v1/leave/requests'))).find((r: any) => r.id === req.id);
      expect(forApprover.attachments).toEqual([cert]);
      expect(await ctx.prisma.memoDocument.count({ where: { companyId: school } })).toBe(0);
    });

    it("refuses another company's file", async () => {
      const res = await teacher.post('/api/v1/leave/self/requests', { leaveTypeId: sickId, startDate: '2026-11-09', endDate: '2026-11-09', attachments: [file(companyId)] });
      expect(res.status).toBe(400);
    });
  });
});
