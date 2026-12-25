import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { usePlanFeature, LockMark } from '@/components/PlanLock';
import { api } from '@/api/adapter';
import { quotationApi } from '@/api';
import { getActiveCompanyId } from '@/lib/companyContext';
import { formatDate } from '@/lib/utils';
import PageHeader from '../components/shared/PageHeader';
import DataTable from '../components/shared/DataTable';
import PageLoader from '../components/PageLoader';
import EmptyState from '../components/EmptyState';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SmartNumberInput } from "@/components/ui/smart-number-input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue
} from "@/components/ui/select";
import { Plus, Trash2, ArrowRight, ClipboardList, Printer, MessageCircle, Mail } from 'lucide-react';
import { printQuotation, quotationHtml, whatsappUrl } from '@/lib/printQuotation';
import { quotationLabels } from '@/lib/printLabels';
import { documentPdfOrNull } from '@/lib/documentPdf';
import { quotationEmailTo } from '@/lib/saleShare';
import EmailDocumentDialog from '../components/shared/EmailDocumentDialog';
import { useRole } from "@/lib/useRole";
import { TaskLinkSelect, TaskBadge, useWorkflowTasks } from '../components/shared/TaskLinkSelect';
import { QUOTATION_REMARKS, remarksFor, toQuotationPayload, quotationToForm, isQuotationExpired } from '@/lib/quotations';

import { useCompanyUnits, unitOptions } from '@/lib/useCompanyUnits';
import { useFromJob } from '@/lib/useFromJob';
import ConvertQuotationDialog from '../components/shared/ConvertQuotationDialog';
import { FileAttachmentZone } from '@/components/ui/file-attachment-zone';
import { PaymentProofLinks } from '@/components/shared/PaymentProof';
import { prefillParty } from '@/lib/tasks';
import { useRequiredFields, RequiredNote, missingLines } from '@/lib/useRequiredFields';
import { nepalToday } from '@/lib/nepalToday';
import { billVatPreview } from '@/lib/bills';
import VatExemptLine, { VatExemptSummary } from '@/components/shared/VatExemptLine';
// Status = ACTIVE / CONVERTED (billed) / EXPIRED; remark = where the work stands.
// These are the backend's values — the page used to send its own
// (pending/sent/accepted…), which the API rejected.
const STATUS_COLORS = {
  ACTIVE: 'bg-blue-100 text-blue-700',
  CONVERTED: 'bg-green-100 text-green-700',
  EXPIRED: 'bg-gray-100 text-gray-500',
};
const REMARK_COLORS = {
  QUOTED: 'bg-yellow-100 text-yellow-700',
  WORK_DONE: 'bg-sky-100 text-sky-700',
  REVISED: 'bg-violet-100 text-violet-700',
  BILLED: 'bg-green-100 text-green-700',
  CANCELLED: 'bg-red-100 text-red-700',
};

const EMPTY_FORM = {
  task_id: '', // Workflow job this record is for (optional)
  client_name: '', client_contact: '', client_address: '', client_pan: '',
  quotation_number: '', is_vat: false, payment_type: 'cash',
  date_ad: nepalToday(),
  valid_until: '', remark: 'QUOTED', notes: '',
  items: [{ description: '', quantity: 1, unit: '', unit_price: 0, total: 0 }],
  labor_items: [{ description: '', amount: 0 }],
  attachments: [], // filed with it in Memo → Quotations
};

export default function Quotations() {
  const { t } = useTranslation();
  const { guard } = usePlanFeature();
  // Counter staff (SALES tag) quote too; turning a quote into a bill is for accountants / admins.
  const { canEdit: canBill, canSell } = useRole();
  const canCreate = canSell;
  const canEdit = canSell;
  const companyId = getActiveCompanyId();
  const [quotations, setQuotations] = useState([]);
  const [clients, setClients] = useState([]);
  const [emailRow, setEmailRow] = useState(null); // the quotation in the Email dialog
  // Stock items: a quotation line linked to one is deducted from stock when
  // the quotation is turned into a sale ("To Sale"). Unlinked lines never were.
  const [inventory, setInventory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [colFilters, setColFilters] = useState({ client_name: '', quotation_number: '', status: '' });
  const setCol = (key, val) => setColFilters(f => ({ ...f, [key]: val }));
  const [showNew, setShowNew] = useState(false);
  const [converting, setConverting] = useState(null);
  const [convertFor, setConvertFor] = useState(null); // quotation whose To Sale dialog is open
  const [form, setForm] = useState(EMPTY_FORM);
  const UNITS = useCompanyUnits(); // this company's own unit list
  // Blank unit = the company's first unit.
  const withUnits = (f) => ({ ...f, items: f.items.map(i => ({ ...i, unit: i.unit || UNITS[0] })) });
  const workflowTasks = useWorkflowTasks();
  const [editQuotation, setEditQuotation] = useState(null);

  const STATUS_LABEL_KEYS = {
    ACTIVE: ['quotations.statusActive', 'Active'],
    CONVERTED: ['quotations.statusConverted', 'Converted to bill'],
    EXPIRED: ['quotations.statusExpired', 'Expired'],
  };
  const statusLabel = (s) => {
    const entry = STATUS_LABEL_KEYS[s];
    return entry ? t(entry[0], { defaultValue: entry[1] }) : s;
  };
  const REMARK_LABEL_KEYS = {
    QUOTED: ['quotations.remarkQuoted', 'Quoted'],
    WORK_DONE: ['quotations.remarkWorkDone', 'Work done'],
    REVISED: ['quotations.remarkRevised', 'Revised'],
    BILLED: ['quotations.remarkBilled', 'Billed'],
    CANCELLED: ['quotations.remarkCancelled', 'Cancelled'],
  };
  const remarkLabel = (r) => {
    const entry = REMARK_LABEL_KEYS[r];
    return entry ? t(entry[0], { defaultValue: entry[1] }) : r;
  };
  const apiError = (e, fallback) => {
    const m = e?.response?.data?.message;
    return Array.isArray(m) ? m.join(', ') : typeof m === 'string' ? m : fallback;
  };

  const UNIT_LABEL_KEYS = {
    Piece: ['quotations.unitPiece', 'Piece'],
    Set: ['quotations.unitSet', 'Set'],
    Liter: ['quotations.unitLiter', 'Liter'],
    ml: ['quotations.unitMl', 'ml'],
    Kg: ['quotations.unitKg', 'Kg'],
    gm: ['quotations.unitGm', 'gm'],
    NOS: ['quotations.unitNos', 'NOS'],
  };
  const unitLabel = (u) => {
    const entry = UNIT_LABEL_KEYS[u];
    return entry ? t(entry[0], { defaultValue: entry[1] }) : u;
  };

  const PAYMENT_LABEL_KEYS = {
    cash: ['quotations.paymentCash', 'Cash'],
    cheque: ['quotations.paymentCheque', 'Cheque'],
    credit: ['quotations.paymentCredit', 'Credit'],
  };
  const paymentLabel = (p) => {
    const entry = PAYMENT_LABEL_KEYS[p];
    return entry ? t(entry[0], { defaultValue: entry[1] }) : p;
  };

  useEffect(() => {
    if (companyId) loadData();
  }, [companyId]);

  // Opened from a Workflow job ("Create from this job"): the form starts
  // linked to the job, with the job's client and the work filled in.
  useFromJob(async (job) => {
    await openNew();
    const c = prefillParty(job, 'CLIENT');
    setForm((f) => ({
      ...f, task_id: job.taskId, client_name: c.name, client_contact: c.contact,
      items: [{ ...f.items[0], description: job.title }],
    }));
  });

  async function loadData() {
    setLoading(true);
    const [data, stock] = await Promise.all([
      api.Quotation.filter({ company_id: companyId }),
      api.InventoryItem.filter({ company_id: companyId }).catch(() => []),
    ]);
    setQuotations(data);
    setInventory(stock);
    setLoading(false);
    return data;
  }

  // Link a line to a stock item (or unlink it with '__none'): fills name, unit
  // and selling price in one update.
  function withStockItem(items, index, itemId) {
    const next = [...items];
    if (itemId === '__none') {
      next[index] = { ...next[index], inventory_item_id: '' };
      return next;
    }
    const inv = inventory.find(i => i.id === itemId);
    if (!inv) return items;
    const price = Number(inv.unit_selling_price) || 0;
    next[index] = {
      ...next[index],
      inventory_item_id: inv.id,
      description: inv.item_name || inv.description || next[index].description,
      unit: inv.unit || next[index].unit,
      unit_price: price,
      total: (Number(next[index].quantity) || 0) * price,
      vat_exempt: !!inv.vat_exempt, // the stock item's VAT setting (changeable on the line)
    };
    return next;
  }

  async function loadClients() {
    const clientData = await api.Client.filter({ company_id: companyId });
    setClients(clientData);
  }

  async function openNew() {
    await Promise.all([loadData(), loadClients()]);
    setForm({ ...EMPTY_FORM, date_ad: nepalToday() });
    setShowNew(true);
  }

  function openEdit(quotation) {
    loadClients();
    setEditQuotation(quotationToForm(quotation));
  }

  // ?open=<quotation id> (from Memo → Quotations): open that quotation.
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    const id = searchParams.get('open');
    if (!id || loading) return;
    const q = quotations.find((x) => x.id === id);
    if (q) openEdit(q);
    else toast.error(t('quotations.notFound', { defaultValue: 'That quotation was not found — it may have been deleted.' }));
    setSearchParams((p) => { p.delete('open'); return p; }, { replace: true });
  }, [searchParams, loading, quotations]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Form helpers (Add dialog) ────────────────────────────────────────────────
  function selectClientForForm(clientId) {
    const cl = clients.find(x => x.id === clientId);
    if (cl) {
      setForm(f => ({
        ...f,
        client_name: cl.name || '',
        client_contact: cl.contact_person || cl.phone || '',
        client_address: cl.address || '',
        client_pan: cl.pan_vat || '',
      }));
    }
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
    setForm({ ...form, items: [...form.items, { description: '', quantity: 1, unit: '', unit_price: 0, total: 0 }] });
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

  // ── Edit dialog helpers ──────────────────────────────────────────────────────
  function selectClientForEdit(clientId) {
    const cl = clients.find(x => x.id === clientId);
    if (cl) {
      setEditQuotation(eq => ({
        ...eq,
        client_name: cl.name || '',
        client_contact: cl.contact_person || cl.phone || '',
        client_address: cl.address || '',
        client_pan: cl.pan_vat || '',
      }));
    }
  }

  function updateEditItem(index, field, value) {
    const items = [...editQuotation.items];
    items[index] = { ...items[index], [field]: value };
    if (field === 'quantity' || field === 'unit_price') {
      items[index].total = (items[index].quantity || 0) * (items[index].unit_price || 0);
    }
    setEditQuotation({ ...editQuotation, items });
  }

  function addEditItem() {
    setEditQuotation({ ...editQuotation, items: [...editQuotation.items, { description: '', quantity: 1, unit: '', unit_price: 0, total: 0 }] });
  }

  function removeEditItem(index) {
    if (editQuotation.items.length <= 1) return;
    setEditQuotation({ ...editQuotation, items: editQuotation.items.filter((_, i) => i !== index) });
  }

  function addEditLaborItem() {
    setEditQuotation({ ...editQuotation, labor_items: [...editQuotation.labor_items, { description: '', amount: 0 }] });
  }

  function updateEditLaborItem(index, field, value) {
    const labor_items = [...editQuotation.labor_items];
    labor_items[index] = { ...labor_items[index], [field]: value };
    setEditQuotation({ ...editQuotation, labor_items });
  }

  function removeEditLaborItem(index) {
    if (editQuotation.labor_items.length <= 1) return;
    setEditQuotation({ ...editQuotation, labor_items: editQuotation.labor_items.filter((_, i) => i !== index) });
  }

  // Fields left empty turn red when Save is pressed (fresh each time a form opens).
  const req = useRequiredFields();
  const editOpen = !!editQuotation;
  useEffect(() => { if (showNew || editOpen) req.reset(); }, [showNew, editOpen]);
  const missingIn = (q) => ({ client: !q.client_name?.trim(), date: !q.date_ad, items: missingLines(q.items, q.labor_items).any });

  // ── API actions ──────────────────────────────────────────────────────────────
  // Totals are recomputed by the server; the page only previews them.
  async function createQuotation() {
    if (!req.check(missingIn(form))) return;
    try {
      await quotationApi.create({ companyId, ...toQuotationPayload(withUnits(form)) });
      setShowNew(false);
      loadData();
    } catch (e) {
      toast.error(apiError(e, t('quotations.saveFailed', { defaultValue: 'Could not save the quotation.' })));
    }
  }

  async function updateQuotation() {
    if (!editQuotation) return;
    if (!req.check(missingIn(editQuotation))) return;
    try {
      await quotationApi.update(editQuotation.id, toQuotationPayload(withUnits(editQuotation), { isEdit: true, converted: editQuotation.status === 'CONVERTED' }));
      setEditQuotation(null);
      loadData();
    } catch (e) {
      toast.error(apiError(e, t('quotations.saveFailed', { defaultValue: 'Could not save the quotation.' })));
    }
  }

  async function setQuotationField(row, patch) {
    try {
      await quotationApi.update(row.id, patch);
      loadData();
    } catch (e) {
      toast.error(apiError(e, t('quotations.saveFailed', { defaultValue: 'Could not save the quotation.' })));
    }
  }

  // Print / PDF (the browser's "Save as PDF") or WhatsApp, from the saved quotation.
  async function shareQuotation(row, how) {
    // Open the window first: browsers block pop-ups opened after an await.
    const win = how === 'whatsapp' ? window.open('', '_blank') : null;
    try {
      const { data } = await quotationApi.print(row.id);
      if (how === 'whatsapp') {
        const url = whatsappUrl(data, {
          greeting: t('quotations.waGreeting', { defaultValue: 'Namaste' }),
          intro: t('quotations.waIntro', { defaultValue: 'Here is our quotation' }),
          items: t('quotations.waItems', { defaultValue: 'Items' }),
          total: t('quotations.waTotal', { defaultValue: 'Total' }),
          validUntil: t('quotations.waValidUntil', { defaultValue: 'Valid until' }),
        });
        if (win) win.location.href = url; else window.location.href = url;
        return;
      }
      const ok = printQuotation(data, quotationLabels(t));
      if (!ok) toast.error(t('quotations.popupBlocked', { defaultValue: 'Allow pop-ups for this site to print.' }));
    } catch (err) {
      win?.close();
      toast.error(err?.response?.data?.message || t('quotations.printFailed', { defaultValue: 'Could not open the quotation.' }));
    }
  }

  // Email: the printed quotation as a PDF, made here, plus its lines in the email's text.
  async function sendQuotationEmail({ to, note, setStage }) {
    try {
      const { data } = await quotationApi.print(emailRow.id);
      const pdf = await documentPdfOrNull(quotationHtml(data, quotationLabels(t)));
      setStage('send');
      await quotationApi.email(emailRow.id, { to, note, ...(pdf ? { pdf } : {}) });
      if (pdf) toast.success(t('quotations.emailSent', { defaultValue: 'Quotation emailed to {{to}} with the PDF', to }));
      else toast.warning(t('email.sentNoPdf', { defaultValue: 'Emailed to {{to}}, but the PDF could not be made in this browser — the details are in the email text.', to }));
      return true;
    } catch (err) {
      toast.error(err?.response?.data?.message || t('quotations.emailFailed', { defaultValue: 'Could not email the quotation' }));
      return false;
    }
  }

  // "To Sale" opens a small dialog (collect-by date, TDS, expired check).
  async function convertToSale(quotation, opts = {}) {
    setConverting(quotation.id);
    try {
      await quotationApi.convert(quotation.id, opts);
      setConvertFor(null);
      toast.success(t('quotations.billed', { defaultValue: 'Sales bill created — see Sales' }));
      await loadData();
    } catch (err) {
      toast.error(err?.response?.data?.message || t('quotations.convertFailed', { defaultValue: 'Failed to convert quotation to sale' }));
    } finally {
      setConverting(null);
    }
  }

  // ── Derived calculations ─────────────────────────────────────────────────────
  const filtered = quotations.filter(q =>
    (q.client_name?.toLowerCase().includes(search.toLowerCase()) ||
     q.quotation_number?.toLowerCase().includes(search.toLowerCase())) &&
    (!colFilters.client_name || q.client_name?.toLowerCase().includes(colFilters.client_name.toLowerCase())) &&
    (!colFilters.quotation_number || (q.quotation_number || '').toLowerCase().includes(colFilters.quotation_number.toLowerCase())) &&
    (!colFilters.status || `${statusLabel(q.status)} ${remarkLabel(q.remark)}`.toLowerCase().includes(colFilters.status.toLowerCase()))
  );

  const totalLabor = form.labor_items.reduce((s, li) => s + (Number(li.amount) || 0), 0);
  const itemsSubtotal = form.items.reduce((sum, i) => sum + (i.total || 0), 0);
  // 13% on the taxable lines + labour; VAT-exempt lines carry none.
  const vatSplit = billVatPreview(form.items, form.items.map((i) => i.total || 0), totalLabor, form.is_vat);
  const vatAmount = vatSplit.vat;

  const editTotalLabor = editQuotation ? editQuotation.labor_items.reduce((s, li) => s + (Number(li.amount) || 0), 0) : 0;
  const editItemsSubtotal = editQuotation ? editQuotation.items.reduce((sum, i) => sum + (i.total || 0), 0) : 0;
  const editVatSplit = editQuotation ? billVatPreview(editQuotation.items, editQuotation.items.map((i) => i.total || 0), editTotalLabor, editQuotation.is_vat) : { vat: 0, exempt: 0 };
  const editVatAmount = editVatSplit.vat;

  const columns = [
    { key: 'task_id', label: t('workflow.jobColumn', { defaultValue: 'Job' }), render: (row) => <TaskBadge tasks={workflowTasks} taskId={row.task_id} /> },
    {
      key: 'date_ad', label: t('quotations.date', { defaultValue: 'Date' }), render: (row) => (
        <div className="text-xs">
          <div>{formatDate(row.date_ad)}</div>
          <div className="text-muted-foreground">{row.date_bs}</div>
        </div>
      ),
    },
    {
      key: 'quotation_number', label: t('quotations.quoteNumber', { defaultValue: 'Quote #' }), filterValue: colFilters.quotation_number, onFilterChange: v => setCol('quotation_number', v),
      render: (row) => (
        <span className="inline-flex items-center gap-1.5">
          {row.quotation_number}
          <PaymentProofLinks files={row.files} title={t('quotations.viewFiles', { defaultValue: 'Attached files' })} />
        </span>
      ),
    },
    { key: 'client_name', label: t('quotations.client', { defaultValue: 'Client' }), filterValue: colFilters.client_name, onFilterChange: v => setCol('client_name', v), render: (row) => <span className="font-medium">{row.client_name}</span> },
    {
      key: 'valid_until', label: t('quotations.validUntil', { defaultValue: 'Valid Until' }), render: (row) => row.valid_until
        ? <span className="text-xs font-mono">{String(row.valid_until).slice(0, 10)}</span>
        : <span className="text-muted-foreground text-xs">—</span>,
    },
    { key: 'is_vat', label: t('quotations.vat', { defaultValue: 'VAT' }), render: (row) => <Badge variant={row.is_vat ? 'default' : 'secondary'}>{row.is_vat ? t('quotations.vatLabel', { defaultValue: 'VAT' }) : t('quotations.nonVatLabel', { defaultValue: 'Non-VAT' })}</Badge> },
    { key: 'total_amount', label: t('quotations.total', { defaultValue: 'Total' }), render: (row) => <span className="font-semibold font-mono">NPR {Number(row.total_amount || 0).toLocaleString()}</span> },
    {
      key: 'remark', label: t('quotations.remark', { defaultValue: 'Remark' }), render: (row) => (
        <select
          value={row.remark || 'QUOTED'}
          disabled={!canEdit || row.status === 'CONVERTED'}
          onClick={e => e.stopPropagation()}
          onChange={e => setQuotationField(row, { remark: e.target.value })}
          className={`text-xs px-2 py-0.5 rounded-full font-medium border-0 cursor-pointer outline-none ${REMARK_COLORS[row.remark] || 'bg-gray-100 text-gray-600'}`}
        >
          {remarksFor(row).map(r => <option key={r} value={r} className="bg-background text-foreground">{remarkLabel(r)}</option>)}
        </select>
      ),
    },
    {
      key: 'status', label: t('quotations.status', { defaultValue: 'Status' }), filterValue: colFilters.status, onFilterChange: v => setCol('status', v), filterPlaceholder: t('quotations.statusFilterPlaceholder', { defaultValue: 'e.g. active' }), render: (row) => (
        // Converted is set by "To Sale" only; otherwise the user can expire / reactivate.
        row.status === 'CONVERTED' || !canEdit ? (
          <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${STATUS_COLORS[row.status] || 'bg-gray-100 text-gray-600'}`}>{statusLabel(row.status)}</span>
        ) : isQuotationExpired(row) ? (
          // Past Valid Until: still open, but To Sale asks for a confirmation.
          <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300" title={String(row.valid_until).slice(0, 10)}>
            {t('quotations.dateExpired', { defaultValue: 'Expired (date passed)' })}
          </span>
        ) : (
          <select
            value={row.status || 'ACTIVE'}
            onClick={e => e.stopPropagation()}
            onChange={e => setQuotationField(row, { status: e.target.value })}
            className={`text-xs px-2 py-0.5 rounded-full font-medium border-0 cursor-pointer outline-none ${STATUS_COLORS[row.status] || 'bg-gray-100 text-gray-600'}`}
          >
            {['ACTIVE', 'EXPIRED'].map(s => <option key={s} value={s} className="bg-background text-foreground">{statusLabel(s)}</option>)}
          </select>
        )
      ),
    },
    {
      key: 'actions', label: '', render: (row) => (
        <div className="flex items-center gap-1">
          <Button
            size="icon" variant="ghost" className="h-7 w-7"
            title={t('quotations.printPdf', { defaultValue: 'Print / PDF' })}
            aria-label={t('quotations.printPdf', { defaultValue: 'Print / PDF' })}
            onClick={e => { e.stopPropagation(); shareQuotation(row, 'print'); }}
          ><Printer className="w-3.5 h-3.5" /></Button>
          <Button
            size="icon" variant="ghost" className="h-7 w-7 text-green-700"
            title={t('quotations.shareWhatsapp', { defaultValue: 'Send on WhatsApp' })}
            aria-label={t('quotations.shareWhatsapp', { defaultValue: 'Send on WhatsApp' })}
            onClick={e => { e.stopPropagation(); shareQuotation(row, 'whatsapp'); }}
          ><MessageCircle className="w-3.5 h-3.5" /></Button>
          <Button
            size="icon" variant="ghost" className="h-7 w-7 text-sky-700"
            title={t('quotations.emailQuotation', { defaultValue: 'Email to client' })}
            aria-label={t('quotations.emailQuotation', { defaultValue: 'Email to client' })}
            onClick={guard('FEATURE_EMAIL_PDF', e => { e.stopPropagation(); setEmailRow(row); })}
          ><Mail className="w-3.5 h-3.5" /><LockMark feature="FEATURE_EMAIL_PDF" /></Button>
          {canBill && row.status === 'ACTIVE' && row.remark !== 'CANCELLED' && (
        <Button
          size="sm"
          variant="outline"
          onClick={e => { e.stopPropagation(); setConvertFor(row); }}
          disabled={converting === row.id}
          className="text-xs whitespace-nowrap"
        >
          {converting === row.id ? t('quotations.converting', { defaultValue: 'Converting...' }) : <><ArrowRight className="w-3 h-3 mr-1" />{t('quotations.toSale', { defaultValue: 'To Sale' })}</>}
        </Button>
          )}
        </div>
      ),
    },
  ];

  if (loading) return <PageLoader />;

  // ── Reusable dialog body renderer ────────────────────────────────────────────
  // Called as a plain function, not used as <DialogBody />: a component made
  // inside the page is a new component on every render, so React rebuilt the
  // whole form on each keystroke and the box being typed in lost focus.
  function renderDialogBody({ data, setData, onClientSelect, items, onUpdateItem, onPickStock, onAddItem, onRemoveItem, laborItems, onUpdateLabor, onAddLabor, onRemoveLabor, calcSubtotal, calcLabor, calcVat, calcExempt = 0 }) {
    const lines = missingLines(items, laborItems);
    const noClient = req.invalid('client', !data.client_name?.trim());
    const noDate = req.invalid('date', !data.date_ad);
    return (
      <div className="flex flex-1 min-h-0 gap-6 overflow-hidden">

        {/* LEFT COLUMN */}
        <div className="w-80 shrink-0 flex flex-col gap-4 overflow-y-auto pr-1">

          {/* Client Details */}
          <div>
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">{t('quotations.clientDetails', { defaultValue: 'Client Details' })}</p>
            <div className="space-y-3">
              <div>
                <Label className="text-xs">{t('quotations.selectSavedClient', { defaultValue: 'Select Saved Client' })}</Label>
                <Select onValueChange={onClientSelect}>
                  <SelectTrigger>
                    <SelectValue placeholder={t('quotations.selectSavedClientPlaceholder', { defaultValue: 'Select saved client (or type below)' })} />
                  </SelectTrigger>
                  <SelectContent>
                    {clients.map(c => (
                      <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <TaskLinkSelect tasks={workflowTasks} value={data.task_id} onChange={v => setData(d => ({ ...d, task_id: v }))} />
              <div>
                <Label className="text-xs">{t('quotations.clientNameRequired', { defaultValue: 'Client Name *' })}</Label>
                <Input value={data.client_name} aria-invalid={noClient} onChange={e => setData(d => ({ ...d, client_name: e.target.value }))} placeholder={t('quotations.clientNamePlaceholder', { defaultValue: 'Full name or business name' })} />
                <RequiredNote show={noClient} />
              </div>
              <div>
                <Label className="text-xs">{t('quotations.contact', { defaultValue: 'Contact' })} <span className="text-muted-foreground">({t('quotations.optional', { defaultValue: 'optional' })})</span></Label>
                <Input value={data.client_contact} onChange={e => setData(d => ({ ...d, client_contact: e.target.value }))} placeholder={t('quotations.phoneNumberPlaceholder', { defaultValue: 'Phone number' })} />
              </div>
              <div>
                <Label className="text-xs">{t('quotations.address', { defaultValue: 'Address' })} <span className="text-muted-foreground">({t('quotations.optional', { defaultValue: 'optional' })})</span></Label>
                <Input value={data.client_address} onChange={e => setData(d => ({ ...d, client_address: e.target.value }))} placeholder={t('quotations.cityAddressPlaceholder', { defaultValue: 'City / address' })} />
              </div>
              <div>
                <Label className="text-xs">{t('quotations.panVatNo', { defaultValue: 'PAN / VAT No.' })} <span className="text-muted-foreground">({t('quotations.optional', { defaultValue: 'optional' })})</span></Label>
                <Input value={data.client_pan} onChange={e => setData(d => ({ ...d, client_pan: e.target.value }))} placeholder={t('quotations.panVatPlaceholder', { defaultValue: 'e.g. 123456789' })} />
              </div>
            </div>
          </div>

          {/* Quotation Details */}
          <div>
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">{t('quotations.quotationDetails', { defaultValue: 'Quotation Details' })}</p>
            <div className="space-y-3">
              <div>
                <Label className="text-xs">{t('quotations.dateRequired', { defaultValue: 'Date *' })}</Label>
                <Input type="date" value={data.date_ad} aria-invalid={noDate} onChange={e => setData(d => ({ ...d, date_ad: e.target.value }))} />
                <RequiredNote show={noDate} />
              </div>
              <div>
                <Label className="text-xs">{t('quotations.quotationNumber', { defaultValue: 'Quotation Number' })}</Label>
                {/* Numbered by the server in order, per fiscal year — never typed. */}
                <p className="flex h-9 items-center rounded-md border bg-muted/40 px-3 text-sm text-muted-foreground">
                  {data.quotation_number || t('quotations.numberAuto', { defaultValue: 'Given automatically when saved' })}
                </p>
              </div>
              <div>
                <Label className="text-xs">{t('quotations.validUntil', { defaultValue: 'Valid Until' })} <span className="text-muted-foreground">({t('quotations.optional', { defaultValue: 'optional' })})</span></Label>
                <Input type="date" value={data.valid_until || ''} min={data.date_ad || undefined} disabled={data.status === 'CONVERTED'} onChange={e => setData(d => ({ ...d, valid_until: e.target.value }))} />
              </div>
              <div>
                <Label className="text-xs">{t('quotations.remark', { defaultValue: 'Remark' })}</Label>
                <Select value={data.remark || 'QUOTED'} disabled={data.status === 'CONVERTED'} onValueChange={v => setData(d => ({ ...d, remark: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {remarksFor(data).map(r => <SelectItem key={r} value={r}>{remarkLabel(r)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              {data.status === 'CONVERTED' && (
                <p className="rounded-md bg-green-50 px-2 py-1.5 text-[11px] text-green-800 dark:bg-green-950/40 dark:text-green-300">
                  {t('quotations.billedLockedNotes', { defaultValue: 'Already turned into a bill — only the notes and attachments can change. To change anything else, change the sales bill.' })}
                </p>
              )}
            </div>
          </div>

          {/* Payment */}
          <div>
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">{t('quotations.payment', { defaultValue: 'Payment' })}</p>
            <div className="flex gap-3">
              {['cash', 'cheque', 'credit'].map(type => (
                <label key={type} className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name={`qt_payment_${data.id || 'new'}`}
                    value={type}
                    checked={data.payment_type === type}
                    onChange={() => setData(d => ({ ...d, payment_type: type }))}
                    className="accent-primary"
                  />
                  <span className="text-sm capitalize">{paymentLabel(type)}</span>
                </label>
              ))}
            </div>
          </div>

          {/* VAT */}
          <div className="flex items-center gap-3 p-3 bg-secondary rounded-lg">
            <Switch checked={data.is_vat} onCheckedChange={v => setData(d => ({ ...d, is_vat: v }))} />
            <Label>{t('quotations.includeVat', { defaultValue: 'Include VAT (13%)' })}</Label>
          </div>
        </div>

        {/* RIGHT COLUMN */}
        <div className="flex-1 min-w-0 flex flex-col gap-4 overflow-y-auto pl-1">

          {/* Items */}
          <div>
            <div className="flex justify-between items-center mb-2">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('quotations.items', { defaultValue: 'Items' })}</p>
              <Button size="sm" variant="outline" onClick={onAddItem}><Plus className="w-3 h-3 mr-1" />{t('quotations.addItem', { defaultValue: 'Add Item' })}</Button>
            </div>
            <div className="space-y-2">
              {items.map((item, idx) => (
                <div key={idx} className="flex flex-wrap gap-2 items-end p-3 bg-secondary/50 rounded-lg">
                  {inventory.length > 0 && (
                    <div className="w-full">
                      <Select value={item.inventory_item_id || '__none'} onValueChange={v => onPickStock(idx, v)}>
                        <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none">{t('quotations.notStockItem', { defaultValue: 'Not a stock item (service / custom)' })}</SelectItem>
                          {inventory.map(inv => (
                            <SelectItem key={inv.id} value={inv.id}>
                              {inv.item_name || inv.description} · {t('quotations.inStock', { defaultValue: 'in stock: {{q}} {{unit}}', q: Number(inv.quantity ?? 0), unit: inv.unit || '' })}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    {idx === 0 && <Label className="text-xs">{t('quotations.description', { defaultValue: 'Description' })}</Label>}
                    <Input value={item.description} aria-invalid={req.invalid('items', lines.items[idx])} onChange={e => onUpdateItem(idx, 'description', e.target.value)} placeholder={t('quotations.itemDescriptionPlaceholder', { defaultValue: 'Item or service description' })} />
                  </div>
                  <div style={{ width: 64 }}>
                    {idx === 0 && <Label className="text-xs">{t('quotations.qty', { defaultValue: 'Qty' })}</Label>}
                    <SmartNumberInput value={item.quantity} onChange={e => onUpdateItem(idx, 'quantity', parseInt(e.target.value) || 0)} />
                  </div>
                  <div style={{ width: 90 }}>
                    {idx === 0 && <Label className="text-xs">{t('quotations.unit', { defaultValue: 'Unit' })}</Label>}
                    <Select value={item.unit || UNITS[0]} onValueChange={v => onUpdateItem(idx, 'unit', v)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{unitOptions(UNITS, item.unit).map(u => <SelectItem key={u} value={u}>{unitLabel(u)}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div style={{ width: 100 }}>
                    {idx === 0 && <Label className="text-xs">{t('quotations.unitPrice', { defaultValue: 'Unit Price' })}</Label>}
                    <SmartNumberInput value={item.unit_price} onChange={e => onUpdateItem(idx, 'unit_price', parseFloat(e.target.value) || 0)} />
                  </div>
                  <div style={{ width: 110 }}>
                    {idx === 0 && <Label className="text-xs">{t('quotations.total', { defaultValue: 'Total' })}</Label>}
                    <Input value={`NPR ${(item.total || 0).toLocaleString()}`} disabled className="font-mono" />
                    {data.is_vat && <VatExemptLine checked={item.vat_exempt} onChange={(v) => onUpdateItem(idx, 'vat_exempt', v)} />}
                  </div>
                  <Button size="icon" variant="ghost" onClick={() => onRemoveItem(idx)} disabled={items.length <= 1}>
                    <Trash2 className="w-4 h-4 text-muted-foreground" />
                  </Button>
                </div>
              ))}
            </div>
          </div>

          {/* Labour */}
          <div>
            <div className="flex justify-between items-center mb-2">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t('quotations.workLabourCharges', { defaultValue: 'Work / Labour Charges' })} <span className="text-muted-foreground font-normal normal-case">({t('quotations.optional', { defaultValue: 'optional' })})</span></p>
              <Button size="sm" variant="outline" onClick={onAddLabor}><Plus className="w-3 h-3 mr-1" />{t('quotations.addRow', { defaultValue: 'Add Row' })}</Button>
            </div>
            <div className="space-y-2">
              {laborItems.map((li, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-end p-3 bg-secondary/50 rounded-lg">
                  <div className="col-span-7">
                    {idx === 0 && <Label className="text-xs">{t('quotations.workDescription', { defaultValue: 'Work Description' })}</Label>}
                    <Input value={li.description} aria-invalid={req.invalid('items', lines.labor[idx])} onChange={e => onUpdateLabor(idx, 'description', e.target.value)} placeholder={t('quotations.workDescriptionPlaceholder', { defaultValue: 'e.g. Installation, Consulting...' })} />
                  </div>
                  <div className="col-span-3">
                    {idx === 0 && <Label className="text-xs">{t('quotations.amountNpr', { defaultValue: 'Amount (NPR)' })}</Label>}
                    <SmartNumberInput value={li.amount} onChange={e => onUpdateLabor(idx, 'amount', parseFloat(e.target.value) || 0)} />
                  </div>
                  <div className="col-span-2 flex justify-end">
                    <Button size="icon" variant="ghost" onClick={() => onRemoveLabor(idx)} disabled={laborItems.length <= 1}>
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Summary */}
          <div className="bg-secondary rounded-lg p-4 space-y-2">
            <div className="flex justify-between text-sm">
              <span>{t('quotations.itemsSubtotal', { defaultValue: 'Items Subtotal' })}</span>
              <span className="font-mono">NPR {calcSubtotal.toLocaleString()}</span>
            </div>
            {calcLabor > 0 && (
              <div className="flex justify-between text-sm">
                <span>{t('quotations.labourTotal', { defaultValue: 'Labour Total' })}</span>
                <span className="font-mono">NPR {calcLabor.toLocaleString()}</span>
              </div>
            )}
            {data.is_vat && (
              <div className="flex justify-between text-sm">
                <span>{t('quotations.vatPercent', { defaultValue: 'VAT (13%)' })}</span>
                <span className="font-mono">NPR {calcVat.toLocaleString()}</span>
              </div>
            )}
            {data.is_vat && <VatExemptSummary exempt={calcExempt} />}
            <div className="flex justify-between font-bold border-t pt-2">
              <span>{t('quotations.total', { defaultValue: 'Total' })}</span>
              <span className="font-mono">NPR {(calcSubtotal + calcLabor + calcVat).toLocaleString()}</span>
            </div>
          </div>

          {/* Notes */}
          <div>
            <Label className="text-xs">{t('quotations.notesTerms', { defaultValue: 'Notes / Terms' })} <span className="text-muted-foreground">({t('quotations.optional', { defaultValue: 'optional' })})</span></Label>
            <Input
              value={data.notes}
              onChange={e => setData(d => ({ ...d, notes: e.target.value }))}
              placeholder={t('quotations.notesTermsPlaceholder', { defaultValue: 'Payment terms, validity conditions, special notes...' })}
            />
          </div>

          {/* Files: filed with the quotation in Memo → Quotations */}
          <div>
            <Label className="text-xs">{t('quotations.attachments', { defaultValue: 'Attachments' })} <span className="text-muted-foreground">({t('quotations.optional', { defaultValue: 'optional' })})</span></Label>
            <FileAttachmentZone
              files={data.attachments || []}
              onChange={(files) => setData(d => ({ ...d, attachments: files }))}
              maxFiles={10}
              label={t('quotations.attachmentsHint', { defaultValue: "Client's request, drawings, signed copy…" })}
              className="mt-1"
            />
            <p className="text-[11px] text-muted-foreground mt-1">{t('quotations.attachmentsMemoNote', { defaultValue: 'Saved in Memo → Quotations with this quotation.' })}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        title={t('quotations.pageTitle', { defaultValue: 'Quotations' })}
        subtitle={t('quotations.pageSubtitle', { defaultValue: 'Quotes & proposals for clients' })}
        searchValue={search}
        onSearchChange={setSearch}
        onAdd={openNew}
        addLabel={t('quotations.newQuotation', { defaultValue: 'New Quotation' })}
      />

      {/* Remark summary cards (Quoted, Work done, Revised, Billed, Cancelled) */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {QUOTATION_REMARKS.map(r => (
          <div key={r} className="glass-card rounded-xl border p-3 text-center">
            <p className="text-xl font-bold">{quotations.filter(q => (q.remark || 'QUOTED') === r).length}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{remarkLabel(r)}</p>
          </div>
        ))}
      </div>

      {quotations.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title={t('quotations.emptyTitle', { defaultValue: 'No quotations yet' })}
          description={t('quotations.emptyDescription', { defaultValue: 'Create your first quotation or proposal for a client.' })}
          action={canCreate ? (
            <Button onClick={openNew}>
              <Plus className="w-4 h-4 mr-2" />{t('quotations.newQuotation', { defaultValue: 'New Quotation' })}
            </Button>
          ) : null}
        />
      ) : (
        <DataTable
          columns={columns}
          data={filtered}
          emptyMessage={t('quotations.noMatchFilters', { defaultValue: 'No quotations match your filters.' })}
          onRowClick={canEdit ? openEdit : undefined}
        />
      )}

      {/* ── Add Quotation Dialog ── */}
      <Dialog open={showNew} onOpenChange={setShowNew}>
        <DialogContent className="max-w-5xl max-h-[90vh] overflow-hidden glass-card flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ClipboardList className="w-5 h-5 text-primary" />
              {t('quotations.newQuotation', { defaultValue: 'New Quotation' })}
            </DialogTitle>
          </DialogHeader>

          {renderDialogBody({
            data: form,
            setData: setForm,
            onClientSelect: selectClientForForm,
            items: form.items,
            onUpdateItem: updateItem,
            onPickStock: (idx, id) => setForm(f => ({ ...f, items: withStockItem(f.items, idx, id) })),
            onAddItem: addItem,
            onRemoveItem: removeItem,
            laborItems: form.labor_items,
            onUpdateLabor: updateLaborItem,
            onAddLabor: addLaborItem,
            onRemoveLabor: removeLaborItem,
            calcSubtotal: itemsSubtotal,
            calcLabor: totalLabor,
            calcVat: vatAmount,
            calcExempt: vatSplit.exempt,
          })}

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowNew(false)}>{t('quotations.cancel', { defaultValue: 'Cancel' })}</Button>
            <Button onClick={createQuotation}>{t('quotations.saveQuotation', { defaultValue: 'Save Quotation' })}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Edit Quotation Dialog ── */}
      <Dialog open={!!editQuotation} onOpenChange={open => { if (!open) setEditQuotation(null); }}>
        <DialogContent className="max-w-5xl max-h-[90vh] overflow-hidden glass-card flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ClipboardList className="w-5 h-5 text-primary" />
              {t('quotations.editQuotationWithNumber', { defaultValue: 'Edit Quotation — {{number}}', number: editQuotation?.quotation_number })}
            </DialogTitle>
          </DialogHeader>

          {editQuotation && renderDialogBody({
              data: editQuotation,
              setData: setEditQuotation,
              onClientSelect: selectClientForEdit,
              items: editQuotation.items,
              onUpdateItem: updateEditItem,
              onPickStock: (idx, id) => setEditQuotation(q => ({ ...q, items: withStockItem(q.items, idx, id) })),
              onAddItem: addEditItem,
              onRemoveItem: removeEditItem,
              laborItems: editQuotation.labor_items,
              onUpdateLabor: updateEditLaborItem,
              onAddLabor: addEditLaborItem,
              onRemoveLabor: removeEditLaborItem,
              calcSubtotal: editItemsSubtotal,
              calcLabor: editTotalLabor,
              calcVat: editVatAmount,
              calcExempt: editVatSplit.exempt,
          })}

          <DialogFooter>
            <Button variant="outline" onClick={() => setEditQuotation(null)}>{t('quotations.cancel', { defaultValue: 'Cancel' })}</Button>
            <Button onClick={updateQuotation}>{t('quotations.saveChanges', { defaultValue: 'Save Changes' })}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {convertFor && (
        <ConvertQuotationDialog
          quotation={convertFor}
          busy={converting === convertFor.id}
          onClose={() => setConvertFor(null)}
          onConvert={(opts) => convertToSale(convertFor, opts)}
        />
      )}

      {/* Email the quotation to the client, with the PDF */}
      <EmailDocumentDialog
        open={!!emailRow}
        onClose={() => setEmailRow(null)}
        title={t('quotations.emailTitle', { defaultValue: 'Email quotation {{n}}', n: emailRow?.quotation_number || '' })}
        defaultTo={quotationEmailTo(emailRow, clients)}
        hint={t('quotations.emailHint', { defaultValue: 'The quotation goes as a PDF attachment (as printed), and its items and total are in the email too. Replies come to your company email.' })}
        onSend={sendQuotationEmail}
      />
    </div>
  );
}
