import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { PaymentProofLinks } from '../components/shared/PaymentProof';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/adapter';
import { salesApi } from '@/api';
import { getActiveCompanyId } from '@/lib/companyContext';
import { adToBs, getCurrentFiscalYear } from '@/lib/nepaliDate';
import { formatDate } from '@/lib/utils';
import PageHeader from '../components/shared/PageHeader';
import DataTable from '../components/shared/DataTable';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue
} from "@/components/ui/select";
import { Plus, Trash2, Receipt, Printer, MessageCircle, Mail } from 'lucide-react';
import { saleEmail, saleWhatsappUrl, salePhone } from '@/lib/saleShare';
import PageLoader from '../components/PageLoader';
import EmptyState from '../components/EmptyState';
import { SmartNumberInput } from "@/components/ui/smart-number-input";
import { FileAttachmentZone } from "@/components/ui/file-attachment-zone";
import { useRole } from "@/lib/useRole";
import { WorkflowJobPicker, TaskBadge, useWorkflowTasks } from '../components/shared/TaskLinkSelect';
import { useIdempotencyKey } from '@/lib/useIdempotencyKey';
import { toast } from 'sonner';
import PayNowSection, { EMPTY_PAY_NOW } from '../components/shared/PayNowSection';
import { TdsField, EMPTY_TDS, tdsRateOf, tdsError } from '../components/shared/TaxFields';
// CIF / import-export is hidden for now (to be released later) — restore the TradeSection import with the box below.
// import TradeSection from '../components/shared/TradeFields';
import { EMPTY_TRADE, chargesTotal, isForeign, nprLineTotals, tradeError, tradePayload, tradeRate } from '../components/shared/TradeFields';
import BillStatusBadge, { BillDueDate, billStatusLabel } from '../components/shared/BillStatusBadge';
import BillPaymentDialog from '../components/shared/BillPaymentDialog';
import ReturnNoteDialog from '../components/shared/ReturnNoteDialog';
import { apiErrorMessage, billDue, billStatusKey, billTds, buildPayNow, creditCheck, dueFromTerms, owedOnBill, partyPayload, round2, validatePayNow } from '@/lib/bills';
import { useCompanyUnits } from '@/lib/useCompanyUnits';
import { useFromJob } from '@/lib/useFromJob';
import { printInvoice } from '@/lib/printQuotation';
import { invoiceLabels } from '@/lib/printLabels';
import { prefillParty } from '@/lib/tasks';
import { useRequiredFields, RequiredNote, missingLines } from '@/lib/useRequiredFields';
import { nepalToday } from '@/lib/nepalToday';

const EMPTY_FORM = {
  task_id: '', // Workflow job this record is for (optional)
  create_job: false, // "Also create a workflow job" — made by the server with the bill
  client_id: '', // saved client picked from the dropdown
  client_name: '', client_contact: '', client_address: '', client_pan: '',
  invoice_number: '', is_vat: false,
  // Ticked: the invoice number is typed by hand (e.g. a printed bill book) instead of the next in the series.
  manual_invoice: false, manual_invoice_number: '',
  tds: { ...EMPTY_TDS }, // TDS the customer keeps back when paying
  trade: { ...EMPTY_TRADE }, // Export: currency, rate, declaration, costs we pay
  pay_now: { ...EMPTY_PAY_NOW }, // Udharo / Received in full / Part received
  date_ad: nepalToday(),
  due_date: '',
  notes: '',
  items: [{ inventory_item_id: '', description: '', quantity: 1, unit: '', unit_price: 0, total: 0 }],
  labor_items: [{ description: '', amount: 0 }],
  attachments: [],
};

export default function Sales() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { canSell: canCreate, canCreate: canCreateJobs, canEdit: canReturn } = useRole(); // canSell: ADMIN, ACCOUNTANT or STAFF with the Sales/Counter tag
  const companyId = getActiveCompanyId();
  const [orders, setOrders] = useState([]);
  const [inventory, setInventory] = useState([]);
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [colFilters, setColFilters] = useState({ client_name: '', invoice_number: '', status: '' });
  const setCol = (key, val) => setColFilters(f => ({ ...f, [key]: val }));
  const [showNew, setShowNew] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [emailFor, setEmailFor] = useState(null); // { row, to, note, sending } — the Email bill dialog
  const [returnBillId, setReturnBillId] = useState(null); // Return / credit or debit note dialog
  const [paymentBillId, setPaymentBillId] = useState(null);
  // ?open=<bill id> (from Memo): open that bill straight away.
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    const id = searchParams.get('open');
    if (!id) return;
    setPaymentBillId(id);
    setSearchParams((p) => { p.delete('open'); return p; }, { replace: true });
  }, [searchParams, setSearchParams]); // Receive Payment / history dialog
  const UNITS = useCompanyUnits(); // this company's own unit list
  const workflowTasks = useWorkflowTasks();
  const saveKey = useIdempotencyKey(); // one key per bill; reused if the save is retried

  useEffect(() => {
    if (companyId) loadData();
  }, [companyId]);

  // Opened from a Workflow job ("Create from this job"): the form starts
  // linked to the job, with the job's client and the work filled in.
  useFromJob(async (job) => {
    await openNewSale();
    const c = prefillParty(job, 'CLIENT');
    setForm((f) => ({
      ...f, task_id: job.taskId, client_id: c.id, client_name: c.name, client_contact: c.contact,
      items: [{ ...f.items[0], description: job.title }],
    }));
  });

  async function loadData() {
    setLoading(true);
    const [salesData, invData] = await Promise.all([
      api.SalesOrder.filter({ company_id: companyId }, '-created_date', 500),
      api.InventoryItem.filter({ company_id: companyId }),
    ]);
    setOrders(salesData);
    setInventory(invData);
    setLoading(false);
    return salesData;
  }

  async function loadClients() {
    const clientData = await api.Client.filter({ company_id: companyId });
    setClients(clientData);
  }

  async function generateInvoiceNumber(salesData, isVat = false) {
    const fyLabel = getCurrentFiscalYear();
    const shortLabel = fyLabel.replace(/\d{2}(\d{2})\/(\d{2})(\d{2})/, '$1/$3');
    const prefix = isVat ? `VAT-${shortLabel}-` : `INV-${shortLabel}-`;
    const fyOrders = (salesData || orders).filter(o => o.invoice_number?.startsWith(prefix));
    const maxSerial = fyOrders.reduce((max, o) => {
      const num = parseInt(o.invoice_number?.replace(prefix, '') || '0');
      return num > max ? num : max;
    }, 0);
    return `${prefix}${String(maxSerial + 1).padStart(3, '0')}`;
  }

  async function openNewSale() {
    const [salesData] = await Promise.all([loadData(), loadClients()]);
    const nextInvoice = await generateInvoiceNumber(salesData, false);
    setForm({
      ...EMPTY_FORM,
      pay_now: { ...EMPTY_PAY_NOW },
      invoice_number: nextInvoice,
      date_ad: nepalToday(),
    });
    setShowNew(true);
  }

  // Fields left empty turn red when Save is pressed (fresh each time the form opens).
  const req = useRequiredFields();
  useEffect(() => { if (showNew) req.reset(); }, [showNew]);
  const lines = missingLines(form.items, form.labor_items);
  const noManualNumber = form.manual_invoice && !form.manual_invoice_number.trim();

  function selectClientFromDropdown(clientId) {
    const cl = clients.find(x => x.id === clientId);
    if (cl) {
      setForm(f => ({
        ...f,
        client_id: cl.id,
        client_name: cl.name || '',
        client_contact: cl.contact_person || cl.phone || '',
        client_address: cl.address || '',
        client_pan: cl.pan_vat || '',
        // Their payment terms set the collect-by date (if none typed yet).
        due_date: f.due_date || (f.pay_now.mode !== 'FULL' ? dueFromTerms(f.date_ad, cl.payment_terms) : ''),
      }));
    }
  }

  function selectInventoryItem(index, itemId) {
    const invItem = inventory.find(i => i.id === itemId);
    if (!invItem) return;
    const items = [...form.items];
    items[index] = {
      ...items[index],
      inventory_item_id: itemId,
      description: invItem.description,
      unit: invItem.unit || UNITS[0],
      unit_price: invItem.unit_selling_price || 0,
      total: (items[index].quantity || 1) * (invItem.unit_selling_price || 0),
    };
    setForm({ ...form, items });
  }

  function updateItem(index, field, value) {
    const items = [...form.items];
    items[index] = { ...items[index], [field]: value };
    if (field === 'quantity' || field === 'unit_price') {
      items[index].total = (items[index].quantity || 0) * (items[index].unit_price || 0);
    }
    setForm({ ...form, items });
  }

  function addItem() {
    setForm({
      ...form,
      items: [...form.items, { inventory_item_id: '', description: '', quantity: 1, unit: '', unit_price: 0, total: 0 }],
    });
  }

  function removeItem(index) {
    if (form.items.length <= 1) return;
    setForm({ ...form, items: form.items.filter((_, i) => i !== index) });
  }

  function addLaborItem() {
    setForm({ ...form, labor_items: [...form.labor_items, { description: '', amount: 0 }] });
  }

  function updateLaborItem(index, field, value) {
    const labor_items = [...form.labor_items];
    labor_items[index] = { ...labor_items[index], [field]: value };
    setForm({ ...form, labor_items });
  }

  function removeLaborItem(index) {
    if (form.labor_items.length <= 1) return;
    setForm({ ...form, labor_items: form.labor_items.filter((_, i) => i !== index) });
  }

  async function createOrder(shouldPrint = false) {
    if (!req.check({ client: !form.client_name.trim(), date: !form.date_ad, items: lines.any, invoice: noManualNumber })) return;
    const entryDate = form.date_ad || nepalToday();
    const bsDate = adToBs(new Date(entryDate));
    const tdsRate = exported ? 0 : tdsRateOf(form.tds);
    if (tdsError(form.tds) || tradeError(form.trade)) {
      toast.error(t('bills.fixTax', { defaultValue: 'Check the TDS / customs details' }));
      return;
    }
    if (validatePayNow(form.pay_now, netTotal)) {
      toast.error(t('bills.fixPayment', { defaultValue: 'Check the payment details' }));
      return;
    }

    // Opened on the click itself — a pop-up opened after the save could be blocked.
    const printWin = shouldPrint ? window.open('', '_blank') : null;
    setSaving(true);
    // The invoice number is given by the server; print the one it saved.
    let savedSale = null;
    try {
      savedSale = await api.SalesOrder.create({
        company_id: companyId,
        ...(form.task_id ? { task_id: form.task_id } : {}),
        ...(form.create_job ? { create_job: true } : {}),
        // The saved client (if still the one named) — otherwise the server links
        // the typed name to an existing client, or creates one when money is
        // still owed (a fully paid walk-in sale stays a plain name).
        client_id: partyPayload(form.client_id, form.client_name, clients).id,
        client_name: form.client_name,
        client_contact: form.client_contact,
        client_address: form.client_address,
        // API field names (client_pan / payment_type were silently dropped, so
        // every bill was saved as a CASH sale with no PAN).
        client_pan_vat: form.client_pan || undefined,
        // Udharo / received in full / part received — saved with the bill (status follows from it).
        payment: buildPayNow(form.pay_now),
        tds_rate: tdsRate,
        date_ad: entryDate,
        date_bs: bsDate.formatted,
        // Received in full: nothing is owed, so no due date.
        due_date: form.pay_now.mode !== 'FULL' && form.due_date ? form.due_date : null,
        items: form.items.map(i => ({ ...i, unit: i.unit || UNITS[0] })),
        work_description: form.labor_items.map(li => li.description).filter(Boolean).join('; '),
        labor_charges: totalLabor,
        // An export is zero-rated (no VAT).
        is_vat: exported ? false : form.is_vat,
        trade: tradePayload(form.trade, 'sales'),
        notes: form.notes,
        // Saved by the backend as a linked Sales Bill (Memo → Sales Bills).
        attachments: form.attachments,
        ...(form.manual_invoice ? { manual_invoice_number: form.manual_invoice_number.trim() } : {}),
        subtotal,
        vat_amount: vatAmount,
        total_amount: subtotal + vatAmount,
      }, { idempotencyKey: saveKey.key });
      saveKey.renew();
      toast.success(t('sales.saved', { defaultValue: 'Sale saved' }));
    } catch (err) {
      printWin?.close();
      toast.error(apiErrorMessage(err, t('sales.saveFailed', { defaultValue: 'Could not save the sale' })));
      return;
    } finally {
      setSaving(false);
    }

    // Stock is deducted by the server in the same transaction as the bill.
    // (This page used to deduct it a second time from the browser.)

    setForm({
      ...EMPTY_FORM,
      pay_now: { ...EMPTY_PAY_NOW },
      date_ad: nepalToday(),
    });
    setShowNew(false);
    loadData();

    // The customer's copy, from the saved bill, in the company's print design.
    if (shouldPrint && savedSale?.id) printBill(savedSale.id, { win: printWin });
  }

  // Print / PDF a saved bill. A reprint (from the list) is marked COPY.
  async function printBill(id, { copy = false, win } = {}) {
    const w = win || window.open('', '_blank');
    try {
      const { data } = await salesApi.print(id);
      printInvoice(data, invoiceLabels(t), { copy, win: w });
    } catch (err) {
      w?.close();
      toast.error(apiErrorMessage(err, t('sales.printFailed', { defaultValue: 'Could not open the bill' })));
    }
  }

  // WhatsApp: a message with the bill's details to the customer's number
  // (WhatsApp links can't attach a file; Print / PDF gives the bill itself).
  async function whatsappBill(row) {
    const win = window.open('', '_blank'); // before the await, or the browser blocks it
    let companyName = '';
    try { companyName = (await salesApi.print(row.id)).data?.company?.name || ''; } catch { /* the message works without it */ }
    const url = saleWhatsappUrl(row, companyName, {
      greeting: t('sales.waGreeting', { defaultValue: 'Namaste' }),
      intro: t('sales.waIntro', { defaultValue: 'Here is your bill' }),
      total: t('sales.waTotal', { defaultValue: 'Total' }),
      received: t('sales.waReceived', { defaultValue: 'Received' }),
      due: t('sales.waDue', { defaultValue: 'Amount due' }),
      dueBy: t('sales.waDueBy', { defaultValue: 'Due by' }),
      thanks: t('sales.waThanks', { defaultValue: 'Thank you!' }),
    });
    if (win) win.location.href = url; else window.location.href = url;
  }

  async function sendBillEmail() {
    if (!emailFor?.to?.trim()) return;
    setEmailFor(f => ({ ...f, sending: true }));
    try {
      await salesApi.email(emailFor.row.id, { to: emailFor.to.trim(), note: emailFor.note || undefined });
      toast.success(t('sales.emailSent', { defaultValue: 'Bill emailed to {{to}}', to: emailFor.to.trim() }));
      setEmailFor(null);
    } catch (err) {
      toast.error(apiErrorMessage(err, t('sales.emailFailed', { defaultValue: 'Could not email the bill' })));
      setEmailFor(f => (f ? { ...f, sending: false } : f));
    }
  }

  const filtered = orders.filter(o =>
    (o.client_name?.toLowerCase().includes(search.toLowerCase()) ||
     o.invoice_number?.toLowerCase().includes(search.toLowerCase())) &&
    (!colFilters.client_name || o.client_name?.toLowerCase().includes(colFilters.client_name.toLowerCase())) &&
    (!colFilters.invoice_number || (o.invoice_number || '').toLowerCase().includes(colFilters.invoice_number.toLowerCase())) &&
    (!colFilters.status || billStatusLabel(t, o).toLowerCase().includes(colFilters.status.toLowerCase()))
  );

  // Export priced in a foreign currency: item prices are in it, totals in NPR.
  const exported = form.trade.enabled;
  const foreign = isForeign(form.trade);
  const totalLabor = foreign ? 0 : form.labor_items.reduce((s, li) => s + (Number(li.amount) || 0), 0);
  const foreignSubtotal = round2(form.items.reduce((sum, i) => sum + (i.total || 0), 0));
  const itemsSubtotal = round2(nprLineTotals(form.items, form.trade).reduce((s, x) => s + x, 0));
  const subtotal = itemsSubtotal + totalLabor;
  const vatAmount = form.is_vat && !exported ? subtotal * 0.13 : 0;
  // A customer who keeps back TDS pays the total less the TDS (none on an export).
  const tdsAmount = exported ? 0 : billTds({ total: subtotal + vatAmount, vat: vatAmount, rate: tdsRateOf(form.tds) });
  const exportCosts = chargesTotal(form.trade);
  const netTotal = round2(subtotal + vatAmount - tdsAmount);
  // The picked client's terms and credit limit against what they'd owe after this bill.
  const pickedClient = form.client_id ? clients.find(c => c.id === form.client_id) : null;
  const clientCredit = pickedClient ? creditCheck(pickedClient, owedOnBill(form.pay_now, netTotal)) : null;

  const columns = [
    { key: 'task_id', label: t('workflow.jobColumn', { defaultValue: 'Job' }), render: (row) => <TaskBadge tasks={workflowTasks} taskId={row.task_id} /> },
    {
      key: 'date_ad', label: t('sales.colDate', { defaultValue: 'Date' }), render: (row) => (
        <div className="text-xs">
          <div>{formatDate(row.date_ad)}</div>
          <div className="text-muted-foreground">{row.date_bs}</div>
        </div>
      ),
    },
    { key: 'invoice_number', label: t('sales.colInvoiceNumber', { defaultValue: 'Invoice #' }), filterValue: colFilters.invoice_number, onFilterChange: v => setCol('invoice_number', v),
      render: (row) => <span className="inline-flex items-center gap-1.5">{row.invoice_number}<PaymentProofLinks files={row.bill_files} title={t('sales.viewAttached', { defaultValue: 'View the attached file' })} /></span> },
    { key: 'client_name', label: t('sales.colClient', { defaultValue: 'Client' }), filterValue: colFilters.client_name, onFilterChange: v => setCol('client_name', v), render: (row) => <span className="font-medium">{row.client_name}</span> },
    { key: 'items', label: t('sales.colItems', { defaultValue: 'Items' }), render: (row) => <span>{t('sales.itemsCount', { defaultValue: `${row.items?.length || 0} items`, count: row.items?.length || 0 })}</span> },
    { key: 'is_vat', label: t('sales.colVat', { defaultValue: 'VAT' }), render: (row) => <Badge variant={row.is_vat ? 'default' : 'secondary'}>{row.is_vat ? t('sales.vatBadge', { defaultValue: 'VAT' }) : t('sales.nonVatBadge', { defaultValue: 'Non-VAT' })}</Badge> },
    { key: 'total_amount', label: t('sales.colTotal', { defaultValue: 'Total' }), render: (row) => <span className="font-semibold font-mono">NPR {Number(row.total_amount || 0).toLocaleString()}</span> },
    { key: 'paid_amount', label: t('bills.colReceived', { defaultValue: 'Received' }), render: (row) => <span className="font-mono text-muted-foreground">NPR {Number(row.paid_amount || 0).toLocaleString()}</span> },
    { key: 'due', label: t('bills.colDue', { defaultValue: 'Due' }), render: (row) => {
      const due = billDue(row);
      return <span className={`font-mono font-semibold ${due > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'}`}>NPR {due.toLocaleString()}</span>;
    }},
    { key: 'status', label: t('sales.colStatus', { defaultValue: 'Status' }), filterValue: colFilters.status, onFilterChange: v => setCol('status', v), filterPlaceholder: t('bills.statusFilterPlaceholder', { defaultValue: 'e.g. unpaid' }), render: (row) => <div><BillStatusBadge bill={row} /><BillDueDate bill={row} /></div> },
    { key: 'actions', label: '', render: (row) => (
      <div className="flex items-center justify-end gap-1">
        <Button
          size="icon" variant="ghost" className="h-7 w-7"
          title={t('sales.printCopy', { defaultValue: 'Print / PDF (copy)' })}
          aria-label={t('sales.printCopy', { defaultValue: 'Print / PDF (copy)' })}
          onClick={(e) => { e.stopPropagation(); printBill(row.id, { copy: true }); }}
        ><Printer className="w-3.5 h-3.5" /></Button>
        {billStatusKey(row) !== 'CANCELLED' && (<>
          <Button
            size="icon" variant="ghost" className="h-7 w-7 text-green-600"
            title={salePhone(row) ? t('sales.sendWhatsapp', { defaultValue: 'Send on WhatsApp' }) : t('sales.sendWhatsappNoNumber', { defaultValue: 'Send on WhatsApp (no number saved — WhatsApp will ask)' })}
            aria-label={t('sales.sendWhatsapp', { defaultValue: 'Send on WhatsApp' })}
            onClick={(e) => { e.stopPropagation(); whatsappBill(row); }}
          ><MessageCircle className="w-3.5 h-3.5" /></Button>
          <Button
            size="icon" variant="ghost" className="h-7 w-7"
            title={t('sales.sendEmail', { defaultValue: 'Email the bill' })}
            aria-label={t('sales.sendEmail', { defaultValue: 'Email the bill' })}
            onClick={(e) => { e.stopPropagation(); setEmailFor({ row, to: saleEmail(row), note: '', sending: false }); }}
          ><Mail className="w-3.5 h-3.5" /></Button>
        </>)}
        {canCreate && billDue(row) > 0 && billStatusKey(row) !== 'CANCELLED' && (
          // Money is paid / received in Transactions, with this bill ticked (no saved client: the Payments box explains).
          <Button size="sm" variant="outline" className="h-7 text-xs whitespace-nowrap" onClick={(e) => { e.stopPropagation(); if (row.client_id) navigate(`/transactions?pay=sales&party=${row.client_id}&bill=${row.id}`); else setPaymentBillId(row.id); }}>
            {t('bills.receiveInTransactions', { defaultValue: 'Receive in Transactions' })}
          </Button>
        )}
        {canReturn && billStatusKey(row) !== 'CANCELLED' && (
          <Button size="sm" variant="ghost" className="h-7 text-xs whitespace-nowrap" onClick={(e) => { e.stopPropagation(); setReturnBillId(row.id); }}>
            {t('returns.returnButton', { defaultValue: 'Return' })}
          </Button>
        )}
      </div>
    )},
  ];

  if (loading) return <PageLoader />;

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        title={t('sales.title', { defaultValue: 'Sales' })}
        subtitle={t('sales.subtitle', { defaultValue: 'Sales orders and invoices' })}
        searchValue={search}
        onSearchChange={setSearch}
        onAdd={openNewSale}
        canAdd={canCreate}
        addLabel={t('sales.newSale', { defaultValue: 'New Sale' })}
      />

      {orders.length === 0 ? (
        <EmptyState
          icon={Receipt}
          title={t('sales.emptyTitle', { defaultValue: 'No sales orders yet' })}
          description={t('sales.emptyDescription', { defaultValue: 'Create your first invoice to get started.' })}
          action={canCreate ? <Button onClick={openNewSale}>{t('sales.newSale', { defaultValue: 'New Sale' })}</Button> : null}
        />
      ) : (
        <DataTable columns={columns} data={filtered} onRowClick={(row) => setPaymentBillId(row.id)} emptyMessage={t('sales.noSearchMatch', { defaultValue: 'No sales orders match your search.' })} />
      )}

      {/* Payments: history + Receive Payment (opened from a row) */}
      <ReturnNoteDialog
        kind="sales"
        billId={returnBillId}
        open={!!returnBillId}
        onOpenChange={(open) => { if (!open) setReturnBillId(null); }}
        onSaved={loadData}
        canEdit={canReturn}
      />

      {/* Email a saved bill to the customer */}
      <Dialog open={!!emailFor} onOpenChange={(o) => { if (!o && !emailFor?.sending) setEmailFor(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Mail className="w-4 h-4" />{t('sales.emailBillTitle', { defaultValue: 'Email bill {{n}}', n: emailFor?.row?.invoice_number || '' })}</DialogTitle>
          </DialogHeader>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); sendBillEmail(); }}>
            <div>
              <Label>{t('sales.emailTo', { defaultValue: 'Send to' })} *</Label>
              <Input type="email" name="bill-email-to" autoComplete="off" value={emailFor?.to || ''} placeholder="client@example.com"
                onChange={e => setEmailFor(f => ({ ...f, to: e.target.value }))} autoFocus />
              {!saleEmail(emailFor?.row) && <p className="text-xs text-muted-foreground mt-1">{t('sales.emailNoSaved', { defaultValue: 'No email saved for this client. Add it in Clients to fill it in next time.' })}</p>}
            </div>
            <div>
              <Label>{t('sales.emailNote', { defaultValue: 'Message' })} <span className="text-xs text-muted-foreground">{t('sales.optional', { defaultValue: '(optional)' })}</span></Label>
              <textarea className="w-full min-h-[70px] rounded-md border border-input bg-transparent px-3 py-2 text-sm" maxLength={1000}
                value={emailFor?.note || ''} onChange={e => setEmailFor(f => ({ ...f, note: e.target.value }))}
                placeholder={t('sales.emailNotePlaceholder', { defaultValue: 'e.g. Thank you for your business.' })} />
            </div>
            <p className="text-xs text-muted-foreground">{t('sales.emailHint', { defaultValue: 'The bill (items, VAT, total, received and due) goes in the email. Replies come to your company email.' })}</p>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEmailFor(null)} disabled={emailFor?.sending}>{t('sales.cancel', { defaultValue: 'Cancel' })}</Button>
              <Button type="submit" disabled={emailFor?.sending || !emailFor?.to?.trim()} className="gap-2"><Mail className="w-4 h-4" />{emailFor?.sending ? t('sales.sending', { defaultValue: 'Sending…' }) : t('sales.send', { defaultValue: 'Send' })}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <BillPaymentDialog
        kind="sales"
        billId={paymentBillId}
        open={!!paymentBillId}
        onOpenChange={(open) => { if (!open) setPaymentBillId(null); }}
        onSaved={loadData}
        canPay={canCreate}
      />

      {/* New Sale Dialog — two-column layout */}
      <Dialog open={showNew} onOpenChange={setShowNew}>
        <DialogContent className="max-w-5xl max-h-[90vh] overflow-hidden glass-card flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Receipt className="w-5 h-5 text-primary" />
              {t('sales.newSalesEntry', { defaultValue: 'New Sales Entry' })}
            </DialogTitle>
          </DialogHeader>

          <div className="flex flex-1 min-h-0 gap-6 overflow-hidden">

            {/* LEFT COLUMN — Client + Invoice details */}
            <div className="w-80 shrink-0 flex flex-col gap-4 overflow-y-auto pr-1">

              {/* Client Details */}
              <div>
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">{t('sales.clientDetails', { defaultValue: 'Client Details' })}</p>
                <div className="space-y-3">
                  <div>
                    <Label className="text-xs">{t('sales.selectSavedClient', { defaultValue: 'Select Saved Client' })}</Label>
                    <Select value={form.client_id || undefined} onValueChange={selectClientFromDropdown}>
                      <SelectTrigger>
                        <SelectValue placeholder={t('sales.selectSavedClientPlaceholder', { defaultValue: 'Select saved client (or type below)' })} />
                      </SelectTrigger>
                      <SelectContent>
                        {clients.map(c => (
                          <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <WorkflowJobPicker
                    tasks={workflowTasks}
                    taskId={form.task_id}
                    createJob={form.create_job}
                    onTaskChange={v => setForm(f => ({ ...f, task_id: v }))}
                    onCreateJobChange={v => setForm(f => ({ ...f, create_job: v }))}
                    partyLabel={t('workflow.partyClient', { defaultValue: 'client' })}
                    allowCreate={canCreateJobs}
                  />
                  <div>
                    <Label className="text-xs">{t('sales.clientNameRequired', { defaultValue: 'Client Name *' })}</Label>
                    <Input value={form.client_name} aria-invalid={req.invalid('client', !form.client_name.trim())} onChange={e => setForm({ ...form, client_name: e.target.value })} placeholder={t('sales.clientNamePlaceholder', { defaultValue: 'Full name or business name' })} />
                    <RequiredNote show={req.invalid('client', !form.client_name.trim())} />
                  </div>
                  <div>
                    <Label className="text-xs">{t('sales.contact', { defaultValue: 'Contact' })} <span className="text-muted-foreground">({t('sales.optional', { defaultValue: 'optional' })})</span></Label>
                    <Input value={form.client_contact} onChange={e => setForm({ ...form, client_contact: e.target.value })} placeholder={t('sales.phoneNumberPlaceholder', { defaultValue: 'Phone number' })} />
                  </div>
                  <div>
                    <Label className="text-xs">{t('sales.address', { defaultValue: 'Address' })} <span className="text-muted-foreground">({t('sales.optional', { defaultValue: 'optional' })})</span></Label>
                    <Input value={form.client_address} onChange={e => setForm({ ...form, client_address: e.target.value })} placeholder={t('sales.cityAddressPlaceholder', { defaultValue: 'City / address' })} />
                  </div>
                  <div>
                    <Label className="text-xs">{t('sales.panVatNo', { defaultValue: 'PAN / VAT No.' })} <span className="text-muted-foreground">({t('sales.optional', { defaultValue: 'optional' })})</span></Label>
                    <Input value={form.client_pan} onChange={e => setForm({ ...form, client_pan: e.target.value })} placeholder={t('sales.panVatPlaceholder', { defaultValue: 'e.g. 123456789' })} />
                  </div>
                </div>
              </div>

              {/* Invoice Details */}
              <div>
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">{t('sales.invoiceDetails', { defaultValue: 'Invoice Details' })}</p>
                <div className="space-y-3">
                  <div>
                    <Label className="text-xs">{t('sales.invoiceDateRequired', { defaultValue: 'Invoice Date *' })}</Label>
                    <Input type="date" value={form.date_ad} aria-invalid={req.invalid('date', !form.date_ad)} onChange={e => setForm({ ...form, date_ad: e.target.value })} />
                    <RequiredNote show={req.invalid('date', !form.date_ad)} />
                  </div>
                  <div>
                    <Label className="text-xs">{t('sales.invoiceNumber', { defaultValue: 'Invoice Number' })}</Label>
                    {/* Numbered by the server in order, per fiscal year — unless typed by hand below. */}
                    {form.manual_invoice ? (
                      <>
                        <Input
                          value={form.manual_invoice_number}
                          maxLength={40}
                          aria-invalid={req.invalid('invoice', noManualNumber)}
                          onChange={e => setForm({ ...form, manual_invoice_number: e.target.value })}
                          placeholder={t('sales.manualInvoicePlaceholder', { defaultValue: 'e.g. 0457 from your bill book' })}
                        />
                        <RequiredNote show={req.invalid('invoice', noManualNumber)} />
                      </>
                    ) : (
                      <p className="flex h-9 items-center rounded-md border bg-muted/40 px-3 text-sm text-muted-foreground">{t('sales.invoiceNumberAuto', { defaultValue: 'Given automatically when saved' })}</p>
                    )}
                    <label className="mt-1.5 flex items-center gap-2 text-xs cursor-pointer">
                      <Checkbox
                        checked={form.manual_invoice}
                        onCheckedChange={v => setForm({ ...form, manual_invoice: !!v })}
                      />
                      {t('sales.manualInvoice', { defaultValue: 'Enter invoice number manually' })}
                    </label>
                  </div>
                  {/* Only when money is still owed (receivable / part received). */}
                  {form.pay_now.mode !== 'FULL' && (
                    <div>
                      <Label className="text-xs">{t('sales.collectBy', { defaultValue: 'Collect by (due date)' })} <span className="text-muted-foreground">({t('sales.optional', { defaultValue: 'optional' })})</span></Label>
                      <Input type="date" min={form.date_ad} value={form.due_date} onChange={e => setForm({ ...form, due_date: e.target.value })} />
                    </div>
                  )}
                </div>
              </div>

              {/* VAT Toggle — an export is zero-rated */}
              {!exported && (
                <div className="flex items-center gap-3 p-3 bg-secondary rounded-lg">
                  <Switch
                    checked={form.is_vat}
                    onCheckedChange={async v => {
                      const nextInvoice = await generateInvoiceNumber(orders, v);
                      setForm({ ...form, is_vat: v, invoice_number: nextInvoice });
                    }}
                  />
                  <Label>{t('sales.vatBillLabel', { defaultValue: 'VAT Bill (13%)' })}</Label>
                </div>
              )}

              {/* TDS the customer keeps back (e.g. a company paying for a service) — none on an export */}
              {!exported && <TdsField kind="sales" value={form.tds} onChange={tds => setForm(f => ({ ...f, tds }))} tds={tdsAmount} total={round2(subtotal + vatAmount)} />}

              {/* Export: hidden for now — to be released later. Uncomment (and the TradeSection
                  import at the top) to bring it back; the server already supports it.
              <TradeSection
                kind="sales"
                value={form.trade}
                onChange={trade => setForm(f => ({ ...f, trade, ...(trade.enabled && !f.trade.enabled ? { is_vat: false, tds: { ...EMPTY_TDS } } : {}) }))}
                lines={form.items}
              />
              */}
            </div>

            {/* RIGHT COLUMN — Items + Labour + Summary + Notes */}
            <div className="flex-1 min-w-0 flex flex-col gap-4 overflow-y-auto pl-1">

              {/* Items */}
              <div>
                <div className="flex justify-between items-center mb-2">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('sales.items', { defaultValue: 'Items' })}</p>
                  <Button size="sm" variant="outline" onClick={addItem}><Plus className="w-3 h-3 mr-1" />{t('sales.addItem', { defaultValue: 'Add Item' })}</Button>
                </div>
                <div className="space-y-2">
                  {form.items.map((item, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-end p-3 bg-secondary/50 rounded-lg">
                      <div className="col-span-4">
                        {idx === 0 && <Label className="text-xs">{t('sales.fromInventoryOrDescription', { defaultValue: 'From Inventory / Description' })}</Label>}
                        <Select
                          value={item.inventory_item_id || 'custom'}
                          onValueChange={v => v === 'custom' ? updateItem(idx, 'inventory_item_id', '') : selectInventoryItem(idx, v)}
                        >
                          <SelectTrigger><SelectValue placeholder={t('sales.selectItemPlaceholder', { defaultValue: 'Select item' })} /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="custom">{t('sales.customItem', { defaultValue: 'Custom Item' })}</SelectItem>
                            {inventory.map(inv => (
                              <SelectItem key={inv.id} value={inv.id}>{inv.description} ({inv.quantity} {inv.unit})</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="col-span-2">
                        {idx === 0 && <Label className="text-xs">{t('sales.description', { defaultValue: 'Description' })}</Label>}
                        <Input value={item.description} aria-invalid={req.invalid('items', lines.items[idx])} onChange={e => updateItem(idx, 'description', e.target.value)} placeholder={t('sales.namePlaceholder', { defaultValue: 'Name' })} />
                      </div>
                      <div className="col-span-1">
                        {idx === 0 && <Label className="text-xs">{t('sales.qty', { defaultValue: 'Qty' })}</Label>}
                        <SmartNumberInput value={item.quantity} onChange={e => updateItem(idx, 'quantity', parseInt(e.target.value) || 0)} />
                      </div>
                      <div className="col-span-2">
                        {idx === 0 && <Label className="text-xs">{t('sales.unitPrice', { defaultValue: 'Unit Price' })}{foreign ? ` (${form.trade.currency})` : ''}</Label>}
                        <SmartNumberInput value={item.unit_price} onChange={e => updateItem(idx, 'unit_price', parseFloat(e.target.value) || 0)} />
                      </div>
                      <div className="col-span-2">
                        {idx === 0 && <Label className="text-xs">{t('sales.total', { defaultValue: 'Total' })}</Label>}
                        <Input value={`${foreign ? form.trade.currency : 'NPR'} ${(item.total || 0).toLocaleString()}`} disabled className="font-mono" />
                      </div>
                      <div className="col-span-1 flex justify-end">
                        <Button size="icon" variant="ghost" onClick={() => removeItem(idx)} disabled={form.items.length <= 1}>
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Labour Charges (not on a foreign-currency export) */}
              {!foreign && <div>
                <div className="flex justify-between items-center mb-2">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('sales.workLabourCharges', { defaultValue: 'Work / Labour Charges' })}</p>
                  <Button size="sm" variant="outline" onClick={addLaborItem}><Plus className="w-3 h-3 mr-1" />{t('sales.addRow', { defaultValue: 'Add Row' })}</Button>
                </div>
                <div className="space-y-2">
                  {form.labor_items.map((li, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-end p-3 bg-secondary/50 rounded-lg">
                      <div className="col-span-7">
                        {idx === 0 && <Label className="text-xs">{t('sales.workDescription', { defaultValue: 'Work Description' })}</Label>}
                        <Input value={li.description} aria-invalid={req.invalid('items', lines.labor[idx])} onChange={e => updateLaborItem(idx, 'description', e.target.value)} placeholder={t('sales.workDescriptionPlaceholder', { defaultValue: 'e.g. Installation, Repair...' })} />
                      </div>
                      <div className="col-span-3">
                        {idx === 0 && <Label className="text-xs">{t('sales.amountNpr', { defaultValue: 'Amount (NPR)' })}</Label>}
                        <SmartNumberInput value={li.amount} onChange={e => updateLaborItem(idx, 'amount', parseFloat(e.target.value) || 0)} />
                      </div>
                      <div className="col-span-2 flex justify-end">
                        <Button size="icon" variant="ghost" onClick={() => removeLaborItem(idx)} disabled={form.labor_items.length <= 1}>
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>}

              {/* Summary */}
              <div className="bg-secondary rounded-lg p-4 space-y-2">
                {foreign && (
                  <div className="flex justify-between text-sm">
                    <span>{t('trade.exportInvoice', { defaultValue: 'Invoice' })}</span>
                    <span className="font-mono">{form.trade.currency} {foreignSubtotal.toLocaleString()} × {tradeRate(form.trade) || '?'}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm">
                  <span>{t('sales.itemsSubtotal', { defaultValue: 'Items Subtotal' })}</span>
                  <span className="font-mono">NPR {itemsSubtotal.toLocaleString()}</span>
                </div>
                {totalLabor > 0 && (
                  <div className="flex justify-between text-sm">
                    <span>{t('sales.labourTotal', { defaultValue: 'Labour Total' })}</span>
                    <span className="font-mono">NPR {totalLabor.toLocaleString()}</span>
                  </div>
                )}
                {form.is_vat && (
                  <div className="flex justify-between text-sm">
                    <span>{t('sales.vatPercent', { defaultValue: 'VAT (13%)' })}</span>
                    <span className="font-mono">NPR {vatAmount.toLocaleString()}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold border-t pt-2">
                  <span>{t('sales.total', { defaultValue: 'Total' })}</span>
                  <span className="font-mono">NPR {(subtotal + vatAmount).toLocaleString()}</span>
                </div>
                {tdsAmount > 0 && (
                  <>
                    <div className="flex justify-between text-sm text-blue-700 dark:text-blue-300">
                      <span>{t('bills.tdsKeptBackByCustomer', { rate: tdsRateOf(form.tds), defaultValue: 'TDS kept back by customer ({{rate}}%)' })}</span>
                      <span className="font-mono">− NPR {tdsAmount.toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between text-sm font-semibold">
                      <span>{t('bills.customerPays', { defaultValue: 'Customer pays' })}</span>
                      <span className="font-mono">NPR {netTotal.toLocaleString()}</span>
                    </div>
                  </>
                )}
                {exportCosts > 0 && (
                  <div className="flex justify-between text-sm text-muted-foreground border-t pt-1.5">
                    <span>{t('trade.paidToOthers', { defaultValue: 'Paid to others (separately)' })}</span>
                    <span className="font-mono">NPR {exportCosts.toLocaleString()}</span>
                  </div>
                )}
              </div>

              {/* Payment — right next to the Total */}
              <PayNowSection kind="sales" value={form.pay_now} total={netTotal} onChange={pay_now => setForm(f => ({ ...f, pay_now }))} />
              {clientCredit?.over && (
                <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
                  {t('bills.clientCreditOver', {
                    name: pickedClient.name, limit: clientCredit.limit.toLocaleString('en-IN'), owed: clientCredit.owed.toLocaleString('en-IN'), after: clientCredit.after.toLocaleString('en-IN'),
                    defaultValue: '{{name}} already owes NPR {{owed}}. After this bill they would owe NPR {{after}} — over their credit limit of NPR {{limit}}. You can still save.',
                  })}
                </p>
              )}
              {pickedClient?.payment_terms && pickedClient.payment_terms !== 'Immediate' && (
                <p className="text-[11px] text-muted-foreground">{t('bills.termsLine', { terms: pickedClient.payment_terms, defaultValue: 'Terms: {{terms}}' })}</p>
              )}

              {/* Notes */}
              <div>
                <Label className="text-xs">{t('sales.notesRemarks', { defaultValue: 'Notes / Remarks' })} <span className="text-muted-foreground">({t('sales.optional', { defaultValue: 'optional' })})</span></Label>
                <Input
                  value={form.notes}
                  onChange={e => setForm({ ...form, notes: e.target.value })}
                  placeholder={t('sales.notesPlaceholder', { defaultValue: 'Special instructions, payment terms...' })}
                />
              </div>

              {/* Attachments */}
              <div>
                <Label className="text-xs font-medium">{t('sales.attachments', { defaultValue: 'Attachments' })}</Label>
                <FileAttachmentZone
                  files={form.attachments || []}
                  onChange={(files) => setForm({ ...form, attachments: files })}
                  label={t('sales.attachmentsHint', { defaultValue: 'Attach invoices, receipts or photos' })}
                  className="mt-1"
                />
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowNew(false)}>{t('sales.cancel', { defaultValue: 'Cancel' })}</Button>
            <Button onClick={() => createOrder(false)} disabled={saving || !!validatePayNow(form.pay_now, netTotal) || !!tdsError(form.tds) || !!tradeError(form.trade)} variant="secondary">{t('sales.saveSale', { defaultValue: 'Save Sale' })}</Button>
            <Button onClick={() => createOrder(true)} disabled={saving || !!validatePayNow(form.pay_now, netTotal) || !!tdsError(form.tds) || !!tradeError(form.trade)}>{t('sales.saveAndPrint', { defaultValue: 'Save & Print' })}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
