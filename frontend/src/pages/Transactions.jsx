import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useRequiredFields, RequiredNote } from '@/lib/useRequiredFields';
import { api } from '@/api/adapter';
import { useIdempotencyKey } from '@/lib/useIdempotencyKey';
import { uploadApi, partyPaymentApi } from '@/api';
import { useQueryClient } from '@tanstack/react-query';
import { FileAttachmentZone } from '@/components/ui/file-attachment-zone';
import PartyPaymentFields from '../components/transactions/PartyPaymentFields';
import { PARTY_METHOD, FROM_PARTY_METHOD, partyAllocations, billRowStatus } from '@/lib/partyPayment';
import { billDue } from '@/lib/bills';
import { useSearchParams } from 'react-router-dom';
import { getActiveCompanyId } from '@/lib/companyContext';
import { adToBs } from '@/lib/nepaliDate';
import { formatDate } from '@/lib/utils';
import { fileUrl } from '@/lib/fileUrl';
import PageHeader from '../components/shared/PageHeader';
import DataTable from '../components/shared/DataTable';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter
} from "@/components/ui/dialog";
import {
  Banknote, CreditCard, QrCode, FileCheck, Plus, X, Building2,
  Eye, EyeOff, ExternalLink, FileText, User, Calendar, Hash,
  Landmark, Globe, Lock, ArrowLeftRight, Receipt, Trash2, Paperclip, ChevronDown, ChevronUp,
} from 'lucide-react';
import { useRole } from "@/lib/useRole";
import { motion } from 'framer-motion';
import PageLoader from '../components/PageLoader';
import EmptyState from '../components/EmptyState';
import FloatingBankBrowser from '../components/FloatingBankBrowser';
import { BankAccountSelect } from '../components/shared/BankAccountSelect';
import { nepalToday } from '@/lib/nepalToday';
import Cheques from './Cheques';

// Transactions = money moving. Bills themselves (VAT, TDS, stock) are made in
// Purchase / Sales; paying them is done here.
//   purchase    pay a vendor (bills / opening balance)   DR Accounts Payable / CR Cash|Bank
//   sales       receive from a client                    DR Cash|Bank / CR Accounts Receivable
//   expense     rent, electricity, tea, repairs…         DR expense account / CR Cash|Bank (or Payable if later)
// Under "More":
//   investment  owner adds money                   DR Cash|Bank / CR Owner's Capital
//   hand-outs   owner takes money                  DR Owner's Drawings / CR Cash|Bank
//   transfer    cash <-> bank                      to bank: DR Bank / CR Cash; to cash: the reverse
// "Other income" is no longer offered; old entries stay in the list.
const KINDS = [
  { v: 'purchase',   color: 'border-orange-400 text-orange-700',   active: 'bg-orange-50 border-orange-500' },
  { v: 'sales',      color: 'border-green-400 text-green-700',     active: 'bg-green-50 border-green-500' },
  { v: 'expense',    color: 'border-red-400 text-red-700',         active: 'bg-red-50 border-red-500' },
];
const MORE_KINDS = [
  { v: 'investment', color: 'border-blue-400 text-blue-700',       active: 'bg-blue-50 border-blue-500' },
  { v: 'hand-outs',  color: 'border-amber-400 text-amber-700',     active: 'bg-amber-50 border-amber-500' },
  { v: 'transfer',   color: 'border-slate-400 text-slate-700',     active: 'bg-slate-100 border-slate-500' },
];
const FLOW_KINDS = ['expense', 'income']; // the only kinds that can be "pay later"
const PARTY_KINDS = ['purchase', 'sales']; // paid to a vendor / received from a client
// Which tab a row is under: purchases, sales, expenses, or other money (income, owner, cash ↔ bank).
const tabOf = (row) => (['purchase', 'sales', 'expense'].includes(row.category) ? row.category : 'other');

const PAY_METHODS = [
  { id: 'cash',   emoji: '💵' },
  { id: 'bank',   emoji: '🏦' },
  { id: 'cheque', emoji: '📋' },
  { id: 'wallet', emoji: '📱' },
];

// The backend's Prisma/Zod enums are SCREAMING_SNAKE_CASE (CASH, INCOME, HAND_OUTS…)
// while the UI's internal state stays lowercase/hyphenated for the existing chip/tab
// logic below — these two helpers are the only place the wire format is converted.
const toApiEnum = (v) => (v || '').toUpperCase().replace(/-/g, '_');
const fromApiEnum = (v) => (v || '').toLowerCase().replace(/_/g, '-');

// A cheque isn't settled yet when recorded — default it to Pending so it
// doesn't move Cash/Bank until marked done (the cheque clears).
const nepalTodayAd = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(new Date());

function defaultStatusForMethod(payMethod) {
  return payMethod === 'cheque' ? 'pending' : 'completed';
}

const EMPTY_TXN = () => ({
  kind: 'purchase',
  party_id: '', attachments: [], // Purchase / Sales Account
  picked: null, pay_mode: 'FULL', // the bills ticked (null = all owed) and Full / Part
  status: 'completed', amount: '', description: '',
  account_name: '', // expense / income account (e.g. Shop Rent); blank = General Expenses / Other Income
  party_name: '', // paid to / received from — just a name
  transfer_to: 'bank', // transfer: where the money goes
  bank_name: '', bank_account_number: '', bank_account_id: '', cheque_number: '', cheque_date: '', cheque_issue_date: '',
  date_ad: nepalToday(), reference_number: '', cash_bank_note: '',
});

export default function Transactions() {
  const { t } = useTranslation();
  const { canDeleteFinancialRecords } = useRole();
  const companyId = getActiveCompanyId();
  const [transactions, setTransactions] = useState([]);
  const [bankAccounts, setBankAccounts] = useState([]);
  const [ledgerAccounts, setLedgerAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  // Tabs are what it was (purchase, sales, expense, other); how it was paid is
  // the Type filter in the table. "Bank accounts" manages the accounts.
  const [activeTab, setActiveTab] = useState('all');
  const [typeFilter, setTypeFilter] = useState(''); // '' | cash | bank | wallet | cheque | credit
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [colFilters, setColFilters] = useState({ description: '', party_name: '', category: '', status: '' });
  const setCol = (key, val) => setColFilters(f => ({ ...f, [key]: val }));
  const [showNew, setShowNew] = useState(false);
  const [payMethod, setPayMethod] = useState('cash');
  const [activeBankId, setActiveBankId] = useState(null);
  const [showAddBank, setShowAddBank] = useState(false);
  const [browserAccount, setBrowserAccount] = useState(null);
  const [bankForm, setBankForm] = useState({
    bank_name: '', account_number: '', account_type: 'current',
    branch: '', current_balance: 0,
    portal_url: '', portal_username: '', portal_password: '', qr_code_url: '',
  });
  const [showPassword, setShowPassword] = useState(false);
  const [uploadingQr, setUploadingQr] = useState(false);
  const saveKey = useIdempotencyKey(); // one key per entry; reused if the save is retried
  const [form, setForm] = useState(EMPTY_TXN);
  const [showMore, setShowMore] = useState(false);
  const [removing, setRemoving] = useState(null); // a party payment row to delete
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => {
    if (companyId) loadData();
  }, [companyId]);

  // ?tab=cheques (old Cheques page links, Dashboard, Memo): open that tab.
  useEffect(() => {
    const tab = searchParams.get('tab');
    if (!tab) return;
    if (['all', 'purchase', 'sales', 'expense', 'other', 'banks', 'cheques'].includes(tab)) setActiveTab(tab);
    setSearchParams((p) => { p.delete('tab'); return p; }, { replace: true });
  }, [searchParams]); // eslint-disable-line react-hooks/exhaustive-deps

  async function loadData() {
    setLoading(true);
    const [rawTxns, banks, ledgerAccountsData, partyPayments, purchases, sales] = await Promise.all([
      api.Transaction.filter({ company_id: companyId }, '-created_date', 100),
      api.BankAccount.filter({ company_id: companyId }),
      api.LedgerAccount.filter({ company_id: companyId }),
      partyPaymentApi.list().then((r) => r.data).catch(() => []),
      api.PurchaseOrder.filter({ company_id: companyId }, '-created_date', 500).catch(() => []),
      api.SalesOrder.filter({ company_id: companyId }, '-created_date', 500).catch(() => []),
    ]);
    // Backend stores/returns type|category|status as uppercase enums — normalize to
    // the lowercase/hyphenated form the rest of this page's filtering/display expects.
    const txns = rawTxns.map(t => ({
      ...t,
      type: fromApiEnum(t.type),
      category: fromApiEnum(t.category),
      status: fromApiEnum(t.status),
    }));
    // Payments to vendors / from clients made here, shown as rows of their own.
    const payments = partyPayments.map((p) => ({
      id: `pp-${p.groupId}`, partyPayment: p,
      date_ad: String(p.dateAd).slice(0, 10), date_bs: p.dateBs,
      type: FROM_PARTY_METHOD[p.paymentMethod] || 'cash',
      category: p.kind === 'VENDOR' ? 'purchase' : 'sales',
      description: p.parts.map((x) => x.number || t('partyPay.opening', { defaultValue: 'Opening balance' })).join(', ') + (p.notes ? ` — ${p.notes}` : ''),
      party_name: p.partyName,
      amount: p.amount,
      status: p.voided ? 'cancelled' : (p.paymentMethod === 'CHEQUE' && p.cheque?.status !== 'CLEARED' ? 'pending' : 'completed'),
      bank_account_id: p.bankAccount?.id,
      cheque_date: null,
    }));
    // Every purchase / sales bill, with what is still owed: paid from here
    // (Pay / Receive). Bills are not money, so they never count in the totals.
    const billRow = (b, kind) => {
      const due = billDue(b);
      return {
        id: `bill-${kind}-${b.id}`, bill: { ...b, kind, due, partyId: kind === 'purchase' ? b.vendor_id : b.client_id },
        date_ad: String(b.date_ad || '').slice(0, 10), date_bs: b.date_bs,
        type: 'credit', category: kind,
        description: `${kind === 'purchase' ? t('transactions.purchaseBill', { defaultValue: 'Purchase bill' }) : t('transactions.salesBill', { defaultValue: 'Sales bill' })} ${kind === 'purchase' ? b.order_number : b.invoice_number} · ${t('transactions.billTotalLabel', { defaultValue: 'total' })} NPR ${Number(b.total_amount || 0).toLocaleString()}`,
        party_name: kind === 'purchase' ? b.vendor_name : b.client_name,
        amount: Number(b.total_amount || 0),
        status: billRowStatus(b),
      };
    };
    const bills = [...purchases.map((b) => billRow(b, 'purchase')), ...sales.map((b) => billRow(b, 'sales'))];
    setTransactions([...payments, ...bills, ...txns].sort((a, b) => String(b.date_ad).localeCompare(String(a.date_ad))));
    setBankAccounts(banks);
    setLedgerAccounts(ledgerAccountsData);
    if (banks.length > 0 && !activeBankId) setActiveBankId(banks[0].id);
    setLoading(false);
  }

  // Fields left empty turn red when Save is pressed (fresh each time a form opens).
  const req = useRequiredFields();
  const bankReq = useRequiredFields();
  useEffect(() => { if (showNew) req.reset(); }, [showNew]);
  useEffect(() => { if (showAddBank) bankReq.reset(); }, [showAddBank]);
  const noAmount = !(Number(form.amount) > 0);

  async function createBankAccount() {
    if (!bankReq.check({ bank: !bankForm.bank_name?.trim(), account: !bankForm.account_number?.trim() })) return;
    const acct = await api.BankAccount.create({ ...bankForm, company_id: companyId, is_active: true });
    setBankForm({
      bank_name: '', account_number: '', account_type: 'current',
      branch: '', current_balance: 0,
      portal_url: '', portal_username: '', portal_password: '', qr_code_url: '',
    });
    setShowAddBank(false);
    setActiveBankId(acct.id);
    loadData();
  }

  async function handleQrUpload(file) {
    if (!file) return;
    setUploadingQr(true);
    try {
      const res = await uploadApi.upload(file);
      const url = res.data?.url;
      if (!url) throw new Error('No URL returned from upload');
      setBankForm(f => ({ ...f, qr_code_url: url }));
    } catch (err) {
      toast.error(err?.response?.data?.message || t('transactions.qrUploadFailed', { defaultValue: 'QR upload failed' }));
    } finally {
      setUploadingQr(false);
    }
  }

  async function deleteBankAccount(id) {
    await api.BankAccount.delete(id);
    setActiveBankId(null);
    loadData();
  }

  async function selectPayMethod(id) {
    setPayMethod(id);
    setForm(f => ({ ...f, status: FLOW_KINDS.includes(f.kind) ? defaultStatusForMethod(id) : 'completed' }));
  }

  function selectKind(kind) {
    setForm(f => ({
      ...f, kind, status: FLOW_KINDS.includes(kind) ? defaultStatusForMethod(payMethod) : 'completed', account_name: '',
      ...(kind !== f.kind ? { party_id: '' } : {}),
    }));
  }

  // Purchase / Sales Account: one payment to a vendor / from a client.
  async function createPartyPayment() {
    if (!req.check({ amount: noAmount, party: !form.party_id })) return;
    if (!PARTY_METHOD[payMethod]) {
      toast.error(t('partyPay.pickMethod', { defaultValue: 'Choose how the money was paid.' }));
      return;
    }
    if (payMethod === 'cheque' && !form.cheque_number.trim()) {
      toast.error(t('transactions.chequeNumberRequired', { defaultValue: 'Write the cheque number.' }));
      return;
    }
    // The ticked bills: Full pays each in full, Part spreads the amount oldest first.
    const owed = queryClient.getQueryData(['party-outstanding', form.kind, form.party_id]);
    const plan = partyAllocations(owed?.items || [], form.picked || [], form.pay_mode || 'FULL', form.amount);
    if (plan.error) {
      toast.error(plan.error === 'pickBill'
        ? t('partyPay.pickBill', { defaultValue: 'Tick at least one bill.' })
        : plan.error === 'over'
          ? t('partyPay.overTicked', { amount: `NPR ${Number(plan.total).toLocaleString()}`, defaultValue: 'More than the ticked bills owe ({{amount}}). Advance payments are not recorded here.' })
          : t('transactions.amountRequired', { defaultValue: 'Amount *' }));
      return;
    }
    const notes = [form.description, form.cash_bank_note].map((x) => x.trim()).filter(Boolean).join(' — ');
    try {
      await partyPaymentApi.create({
        kind: form.kind === 'purchase' ? 'VENDOR' : 'CLIENT',
        partyId: form.party_id,
        amount: plan.amount,
        allocations: plan.allocations,
        paymentMethod: PARTY_METHOD[payMethod],
        dateAd: form.date_ad || nepalTodayAd(),
        referenceNumber: payMethod === 'cheque' ? form.cheque_number.trim() : (form.reference_number.trim() || undefined),
        ...(payMethod !== 'cash' && form.bank_account_id ? { bankAccountId: form.bank_account_id } : {}),
        ...(payMethod === 'cheque' && form.cheque_date ? { chequeDate: form.cheque_date } : {}),
        ...(notes ? { notes } : {}),
        ...(form.attachments?.length ? { attachments: form.attachments.map((a) => a.url || a) } : {}),
      }, { idempotencyKey: saveKey.key });
    } catch (err) {
      const m = err?.response?.data?.message;
      toast.error(typeof m === 'string' ? m : t('transactions.saveFailed', { defaultValue: 'Could not save the transaction.' }));
      return;
    }
    saveKey.renew();
    toast.success(form.kind === 'purchase'
      ? t('partyPay.savedPaid', { defaultValue: 'Payment recorded' })
      : t('partyPay.savedReceived', { defaultValue: 'Receipt recorded' }));
    ['party-outstanding', 'vendors', 'clients', 'purchases', 'sales', 'memos'].forEach((k) => queryClient.invalidateQueries({ queryKey: [k] }));
    setForm(EMPTY_TXN());
    setPayMethod('cash');
    setShowNew(false);
    loadData();
  }

  // Pay / Receive a bill: the payment form for its vendor / client with only
  // that bill ticked, in full (switch to Part to pay some of it).
  function openPayBill(kind, partyId, billId) {
    setForm({ ...EMPTY_TXN(), kind, party_id: partyId, picked: billId ? [billId] : null, pay_mode: 'FULL' });
    setPayMethod('cash');
    setShowNew(true);
  }

  // From Purchase / Sales / Dashboard: /transactions?pay=purchase&party=…&bill=…
  useEffect(() => {
    const kind = searchParams.get('pay');
    const party = searchParams.get('party');
    if (!PARTY_KINDS.includes(kind) || !party) return;
    openPayBill(kind, party, searchParams.get('bill'));
    setSearchParams({}, { replace: true });
  }, [searchParams]);

  async function removePartyPayment(row) {
    try {
      await partyPaymentApi.remove(row.partyPayment.groupId);
    } catch (err) {
      const m = err?.response?.data?.message;
      toast.error(typeof m === 'string' ? m : t('partyPay.deleteFailed', { defaultValue: 'Could not delete the payment.' }));
      return;
    }
    setRemoving(null);
    ['party-outstanding', 'vendors', 'clients', 'purchases', 'sales', 'memos'].forEach((k) => queryClient.invalidateQueries({ queryKey: [k] }));
    loadData();
  }

  async function createTransaction() {
    if (PARTY_KINDS.includes(form.kind)) return createPartyPayment();
    if (!req.check({ amount: noAmount, description: !form.description?.trim() })) return;
    const entryDate = form.date_ad || nepalToday();
    const bsDate = adToBs(new Date(entryDate));
    const amount = Number(form.amount || 0);
    const description = form.cash_bank_note ? `${form.description} — ${form.cash_bank_note}` : form.description;
    const isFlow = FLOW_KINDS.includes(form.kind);

    // Expense / income: the account it is booked to (e.g. Shop Rent). An
    // existing one of the right type is reused; a new name creates it. Blank =
    // General Expenses / Other Income (decided by the server).
    let debitAccountId;
    let creditAccountId;
    const accountName = form.account_name.trim();
    if (isFlow && accountName) {
      const wanted = form.kind === 'expense' ? 'EXPENSE' : 'INCOME';
      let acct = ledgerAccounts.find(a => (a.account_name || '').toLowerCase() === accountName.toLowerCase()
        && (a.account_type || '').toUpperCase() === wanted);
      if (!acct) {
        acct = await api.LedgerAccount.create({ company_id: companyId, account_name: accountName, account_type: wanted, opening_balance: 0 });
        setLedgerAccounts(accts => [...accts, acct]);
      }
      if (form.kind === 'expense') debitAccountId = acct.id; else creditAccountId = acct.id;
    }

    const payload = {
      company_id: companyId,
      date_ad: entryDate,
      date_bs: bsDate.formatted,
      // A transfer says which way by where the money goes (Cash or Bank).
      type: toApiEnum(form.kind === 'transfer' ? form.transfer_to : payMethod),
      category: toApiEnum(form.kind),
      // Owner money and transfers happen now; only expense / income can wait.
      status: toApiEnum(isFlow ? form.status : 'completed'),
      amount,
      description,
      ...(form.party_name.trim() ? { party_name: form.party_name.trim() } : {}),
      reference: form.reference_number || undefined,
      // Which company bank (the server uses the only one when this is empty).
      ...((payMethod !== 'cash' || form.kind === 'transfer') && form.bank_account_id ? { bank_account_id: form.bank_account_id } : {}),
      ...(form.kind !== 'transfer' && payMethod === 'cheque' ? {
        cheque_number: form.cheque_number.trim() || undefined,
        ...(form.cheque_date ? { cheque_date: form.cheque_date } : {}),
      } : {}),
      debit_account_id: debitAccountId,
      credit_account_id: creditAccountId,
    };

    if (form.kind !== 'transfer' && payMethod === 'cheque' && !form.cheque_number.trim()) {
      toast.error(t('transactions.chequeNumberRequired', { defaultValue: 'Write the cheque number.' }));
      return;
    }
    // Same key on a retry of this entry → the server returns the first one.
    try {
      await api.Transaction.create(payload, { idempotencyKey: saveKey.key });
    } catch (err) {
      const m = err?.response?.data?.message;
      toast.error(typeof m === 'string' ? m : t('transactions.saveFailed', { defaultValue: 'Could not save the transaction.' }));
      return;
    }
    saveKey.renew();

    setForm(EMPTY_TXN());
    setPayMethod('cash');
    setShowNew(false);
    loadData();
  }

  // Updates local state immediately instead of calling loadData() (which flips the
  // page-wide `loading` flag and swaps the whole table out for a spinner mid-click —
  // that's what made the status dropdown feel like it needed two clicks to register).
  // Pay later, now paid: ask on which day the money moved (it is booked on that day).
  const [payDialog, setPayDialog] = useState(null); // { txn, date }
  async function updateTransactionStatus(id, newStatusLower, paidDate) {
    const row = transactions.find(x => x.id === id);
    if (!paidDate && row?.status === 'pending' && newStatusLower === 'completed') {
      setPayDialog({ txn: row, date: nepalTodayAd() });
      return;
    }
    const previous = transactions;
    setTransactions(txns => txns.map(t => t.id === id ? { ...t, status: newStatusLower } : t));
    try {
      await api.Transaction.update(id, { status: toApiEnum(newStatusLower), ...(paidDate ? { paidDate } : {}) });
    } catch (err) {
      setTransactions(previous);
      toast.error(err?.response?.data?.message || t('transactions.failedToUpdateStatus', { defaultValue: 'Failed to update status.' }));
    }
  }

  const filtered = transactions.filter(t => {
    if (activeTab !== 'all' && tabOf(t) !== activeTab) return false;
    if (typeFilter && t.type !== typeFilter) return false;
    if (!(t.description?.toLowerCase().includes(search.toLowerCase()) ||
      t.party_name?.toLowerCase().includes(search.toLowerCase()))) return false;
    if (dateFrom && (t.date_ad || '') < dateFrom) return false;
    if (dateTo && (t.date_ad || '') > dateTo) return false;
    if (colFilters.description && !t.description?.toLowerCase().includes(colFilters.description.toLowerCase())) return false;
    if (colFilters.party_name && !t.party_name?.toLowerCase().includes(colFilters.party_name.toLowerCase())) return false;
    if (colFilters.category && !(t.category || '').toLowerCase().includes(colFilters.category.toLowerCase())) return false;
    if (colFilters.status && !(t.status || '').toLowerCase().includes(colFilters.status.toLowerCase())) return false;
    return true;
  });

  // Summaries
  // Only Completed transactions have actually moved real cash — a Pending cash
  // transaction now posts to Accounts Receivable/Payable instead (see backend),
  // so it must not count here or this number won't match the real Ledger.
  // Cash moved by completed entries: money in (income, owner's money, a
  // transfer to cash) adds; money out (expense, drawings, a deposit to the bank) subtracts.
  const cashDelta = (t) => {
    const a = t.amount || 0;
    if (t.category === 'transfer') return t.type === 'cash' ? a : t.type === 'bank' ? -a : 0;
    if (t.type !== 'cash') return 0;
    return ['income', 'investment', 'sales'].includes(t.category) ? a : -a;
  };
  const cashBalance = transactions.filter(t => t.status === 'completed' && !t.bill).reduce((sum, t) => sum + cashDelta(t), 0);
  const bankTotal = bankAccounts.reduce((sum, b) => sum + (b.current_balance || 0), 0);

  const typeIcons = { cash: Banknote, bank: CreditCard, wallet: QrCode, cheque: FileCheck, credit: Receipt };

  // Display-label lookups for values that come from the wire-format enums (see
  // toApiEnum/fromApiEnum above) — the enums themselves stay untranslated since
  // they're API contract values, but the text shown to the user for them isn't.
  const tabLabels = {
    cash: t('transactions.tabCash', { defaultValue: 'Cash' }),
    bank: t('transactions.tabBank', { defaultValue: 'Bank' }),
    wallet: t('transactions.tabWallet', { defaultValue: 'Wallet' }),
    cheque: t('transactions.tabCheque', { defaultValue: 'Cheque' }),
    credit: t('transactions.tabCredit', { defaultValue: 'Credit' }),
  };
  const payMethodLabels = {
    cash: t('transactions.payMethodCash', { defaultValue: 'Cash' }),
    bank: t('transactions.payMethodBank', { defaultValue: 'Bank Transfer' }),
    cheque: t('transactions.payMethodCheque', { defaultValue: 'Cheque' }),
    wallet: t('transactions.payMethodWallet', { defaultValue: 'Wallet (eSewa / Khalti)' }),
    credit: t('transactions.payMethodCredit', { defaultValue: 'Credit' }),
  };
  const categoryLabels = {
    expense: t('transactions.kindExpense', { defaultValue: 'Expense' }),
    income: t('transactions.kindIncome', { defaultValue: 'Other income' }),
    investment: t('transactions.kindInvestment', { defaultValue: 'Owner adds money' }),
    'hand-outs': t('transactions.kindHandOuts', { defaultValue: 'Owner takes money' }),
    transfer: t('transactions.kindTransfer', { defaultValue: 'Cash ↔ Bank' }),
    purchase: t('transactions.kindPurchase', { defaultValue: 'Purchase Account' }),
    sales: t('transactions.kindSales', { defaultValue: 'Sales Account' }),
  };
  // The chips in the form: the three main ones read as accounts.
  const chipLabels = { ...categoryLabels, expense: t('transactions.kindExpenseAccount', { defaultValue: 'Expense Account' }) };
  const bankAccountTypeLabels = {
    current: t('transactions.bankTypeCurrent', { defaultValue: 'Current' }),
    savings: t('transactions.bankTypeSavings', { defaultValue: 'Savings' }),
    fixed: t('transactions.bankTypeFixed', { defaultValue: 'Fixed' }),
  };
  // Same words as bills: Paid / Pay later / Cancelled.
  const statusLabels = {
    completed: t('transactions.statusPaid', { defaultValue: 'Paid' }),
    pending: t('transactions.statusPayLater', { defaultValue: 'Pay later' }),
    cancelled: t('transactions.statusCancelled', { defaultValue: 'Cancelled' }),
  };

  // Expense / income accounts to pick from (never the purchase / sales accounts —
  // those are filled by bills).
  const accountChoices = ledgerAccounts.filter((a) => {
    const type = (a.account_type || '').toUpperCase();
    const name = a.account_name || '';
    return form.kind === 'expense' ? type === 'EXPENSE' && name !== 'Purchase Expenses'
      : form.kind === 'income' ? type === 'INCOME' && name !== 'Sales Revenue' : false;
  });

  // On-screen Dr/Cr preview — the same rule the server posts with.
  const moneyAccount = payMethod === 'wallet'
    ? t('transactions.acctWallet', { defaultValue: 'Digital Wallet' })
    : payMethod === 'cash' ? t('transactions.acctCash', { defaultValue: 'Cash in Hand' }) : t('transactions.acctBank', { defaultValue: 'Bank Account' });
  const later = FLOW_KINDS.includes(form.kind) && form.status === 'pending';
  const acctName = form.account_name.trim();
  const chequeAccount = form.kind === 'sales'
    ? t('transactions.acctChequesInHand', { defaultValue: 'Cheques in Hand' })
    : t('transactions.acctChequesIssued', { defaultValue: 'Cheques Issued (not cleared)' });
  const partyMoney = payMethod === 'cheque' ? chequeAccount : payMethod === 'cash' ? t('transactions.acctCash', { defaultValue: 'Cash in Hand' }) : t('transactions.acctBank', { defaultValue: 'Bank Account' });
  const preview = {
    purchase: [t('transactions.acctPayable', { defaultValue: 'Accounts Payable' }), partyMoney],
    sales: [partyMoney, t('transactions.acctReceivable', { defaultValue: 'Accounts Receivable' })],
    expense: [acctName || t('transactions.acctGeneralExpenses', { defaultValue: 'General Expenses' }), later ? t('transactions.acctPayable', { defaultValue: 'Accounts Payable' }) : moneyAccount],
    income: [later ? t('transactions.acctReceivable', { defaultValue: 'Accounts Receivable' }) : moneyAccount, acctName || t('transactions.acctOtherIncome', { defaultValue: 'Other Income' })],
    investment: [moneyAccount, t('transactions.acctCapital', { defaultValue: "Owner's Capital" })],
    'hand-outs': [t('transactions.acctDrawings', { defaultValue: "Owner's Drawings" }), moneyAccount],
    transfer: form.transfer_to === 'bank'
      ? [t('transactions.acctBank', { defaultValue: 'Bank Account' }), t('transactions.acctCash', { defaultValue: 'Cash in Hand' })]
      : [t('transactions.acctCash', { defaultValue: 'Cash in Hand' }), t('transactions.acctBank', { defaultValue: 'Bank Account' })],
  }[form.kind];

  const columns = [
    { key: 'date_ad', label: t('transactions.colDate', { defaultValue: 'Date' }), render: (row) => (
      <div className="text-xs"><div>{formatDate(row.date_ad)}</div><div className="text-muted-foreground">{row.date_bs}</div></div>
    )},
    { key: 'type', label: t('transactions.colType', { defaultValue: 'Type' }), filterValue: typeFilter, onFilterChange: setTypeFilter,
      filterPlaceholder: t('transactions.colType', { defaultValue: 'Type' }),
      filterOptions: [
        { value: '', label: t('transactions.tabAll', { defaultValue: 'All' }) },
        ...['cash', 'bank', 'wallet', 'cheque'].map((v) => ({ value: v, label: tabLabels[v] })),
        { value: 'credit', label: t('transactions.typeCreditBills', { defaultValue: 'Credit (bills)' }) },
      ],
      render: (row) => {
      const Icon = typeIcons[row.type] || Banknote;
      return <div className="flex items-center gap-1.5"><Icon className="w-4 h-4" /><span className="text-sm">{tabLabels[row.type] || row.type}</span></div>;
    }},
    { key: 'category', label: t('transactions.colCategory', { defaultValue: 'Category' }), filterValue: colFilters.category, onFilterChange: v => setCol('category', v), filterPlaceholder: t('transactions.colCategoryFilterPlaceholder', { defaultValue: 'e.g. income' }), render: (row) => (
      <Badge variant="outline">{categoryLabels[row.category] || row.category}</Badge>
    )},
    { key: 'description', label: t('transactions.colDescription', { defaultValue: 'Description' }), filterValue: colFilters.description, onFilterChange: v => setCol('description', v) },
    { key: 'party_name', label: t('transactions.colParty', { defaultValue: 'Party' }), filterValue: colFilters.party_name, onFilterChange: v => setCol('party_name', v) },
    { key: 'cheque_date', label: t('transactions.colChequeDueDate', { defaultValue: 'Cheque Due Date' }), render: (row) => row.type === 'cheque' && row.cheque_date ? (
      <span className="text-xs font-mono">{formatDate(row.cheque_date)}</span>
    ) : <span className="text-muted-foreground text-xs">-</span> },
    // Same inflow/outflow rule the old single Amount column used (only 'expense' is an
    // outflow) — now split across two columns instead of a +/- prefix on one.
    // Money out (expense, drawings, old purchase-type entries) vs money in.
    // A bill is not money: its total is in the description, Out / In stay empty.
    { key: 'debit', label: t('transactions.colMoneyOut', { defaultValue: 'Out' }), render: (row) => row.bill ? (
      <span className="text-muted-foreground text-xs">—</span>
    ) : (
      ['expense', 'hand-outs', 'purchase'].includes(row.category) || (row.category === 'transfer' && row.type === 'bank') ? (
        <span className="font-semibold font-mono text-red-600">NPR {(row.amount || 0).toLocaleString()}</span>
      ) : <span className="text-muted-foreground text-xs">—</span>
    )},
    { key: 'credit', label: t('transactions.colMoneyIn', { defaultValue: 'In' }), render: (row) => row.bill ? (
      <span className="text-muted-foreground text-xs">—</span>
    ) : (
      ['income', 'investment', 'sales'].includes(row.category) || (row.category === 'transfer' && row.type === 'cash') ? (
        <span className="font-semibold font-mono text-green-600">NPR {(row.amount || 0).toLocaleString()}</span>
      ) : <span className="text-muted-foreground text-xs">—</span>
    )},
    { key: 'status', label: t('transactions.colStatus', { defaultValue: 'Status' }), filterValue: colFilters.status, onFilterChange: v => setCol('status', v), filterPlaceholder: t('transactions.colStatusFilterPlaceholder', { defaultValue: 'e.g. pending' }), render: (row) => row.bill ? (
      <div className="flex items-center gap-1.5 whitespace-nowrap">
        <Badge variant="outline" className={row.status === 'paid' ? 'text-green-700' : row.status === 'cancelled' || row.status === 'returned' ? 'text-muted-foreground' : 'text-amber-700'}>
          {{ paid: t('transactions.billPaid', { defaultValue: 'Paid' }), partial: t('transactions.billPartial', { defaultValue: 'Part paid' }), unpaid: t('transactions.billUnpaid', { defaultValue: 'Unpaid' }), returned: t('transactions.billReturned', { defaultValue: 'Returned' }), cancelled: statusLabels.cancelled }[row.status]}
        </Badge>
        {row.bill.due > 0 && row.status !== 'cancelled' && (
          <>
            <span className="text-xs font-mono text-amber-700 dark:text-amber-400">{t('transactions.dueShort', { defaultValue: 'Due' })} {row.bill.due.toLocaleString()}</span>
            {row.bill.partyId ? (
              <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={e => { e.stopPropagation(); openPayBill(row.bill.kind, row.bill.partyId, row.bill.id); }}>
                {row.bill.kind === 'purchase' ? t('transactions.payBill', { defaultValue: 'Pay' }) : t('transactions.receiveBill', { defaultValue: 'Receive' })}
              </Button>
            ) : (
              <span className="text-[11px] text-muted-foreground" title={t('transactions.noPartyHint', { defaultValue: 'This bill has no saved vendor / client — edit the bill and pick one to pay it here.' })}>?</span>
            )}
          </>
        )}
      </div>
    ) : row.partyPayment ? (
      // A vendor / client payment: its status follows its cheque (Cheques page).
      <div className="flex items-center gap-1.5">
        <Badge variant="outline" className={row.status === 'cancelled' ? 'text-red-600' : row.status === 'pending' ? 'text-amber-700' : 'text-green-700'}>
          {row.status === 'cancelled'
            ? t('partyPay.bounced', { defaultValue: 'Cheque bounced' })
            : row.status === 'pending' ? t('partyPay.chequePending', { defaultValue: 'Cheque not cleared' }) : statusLabels.completed}
        </Badge>
        {row.partyPayment.attachments?.length > 0 && (
          <a href={fileUrl(row.partyPayment.attachments[0])} target="_blank" rel="noopener noreferrer" title={t('partyPay.receipt', { defaultValue: 'Receipt' })} onClick={e => e.stopPropagation()}>
            <Paperclip className="w-3.5 h-3.5 text-muted-foreground hover:text-primary" />
          </a>
        )}
        {canDeleteFinancialRecords && !row.partyPayment.voided && !row.partyPayment.fromBill && (
          <button type="button" aria-label={t('partyPay.delete', { defaultValue: 'Delete payment' })} onClick={e => { e.stopPropagation(); setRemoving(row); }}>
            <Trash2 className="w-3.5 h-3.5 text-muted-foreground hover:text-destructive" />
          </button>
        )}
      </div>
    ) : (
      <select
        value={row.status}
        onClick={e => e.stopPropagation()}
        onChange={e => updateTransactionStatus(row.id, e.target.value)}
        className="text-xs border border-input rounded-md px-2 py-1 bg-background cursor-pointer"
      >
        <option value="completed">{statusLabels.completed}</option>
        <option value="pending">{statusLabels.pending}</option>
        <option value="cancelled">{statusLabels.cancelled}</option>
      </select>
    )},
  ];

  if (loading) return <PageLoader />;

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        title={t('transactions.pageTitle', { defaultValue: 'Transactions' })}
        subtitle={t('transactions.pageSubtitle', { defaultValue: 'Cash, Bank, QR, Cheque & Credit records' })}
        searchValue={search}
        onSearchChange={setSearch}
        onAdd={() => {
          selectPayMethod(['bank', 'cheque', 'wallet'].includes(typeFilter) ? typeFilter : 'cash');
          // Start on the open tab's kind (Purchases → Purchase Account, …).
          if (['purchase', 'sales', 'expense'].includes(activeTab)) selectKind(activeTab);
          setShowNew(true);
        }}
        addLabel={t('transactions.newTransaction', { defaultValue: 'New Transaction' })}
      />

      <div className="rounded-xl border bg-card p-4 shadow-sm">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div className="flex flex-1 flex-col gap-3 sm:flex-row">
            <div className="flex-1">
              <Label className="text-xs font-medium">{t('transactions.fromDate', { defaultValue: 'From Date' })}</Label>
              <Input type="date" className="h-9 text-sm mt-1" value={dateFrom} onChange={e => setDateFrom(e.target.value)} />
            </div>
            <div className="flex-1">
              <Label className="text-xs font-medium">{t('transactions.toDate', { defaultValue: 'To Date' })}</Label>
              <Input type="date" className="h-9 text-sm mt-1" value={dateTo} onChange={e => setDateTo(e.target.value)} />
            </div>
          </div>
          <Button variant="outline" onClick={() => { setDateFrom(''); setDateTo(''); }} disabled={!dateFrom && !dateTo}>
            {t('transactions.clearDates', { defaultValue: 'Clear Dates' })}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-card rounded-xl border p-4">
          <p className="text-xs text-muted-foreground">{t('transactions.cashInHand', { defaultValue: 'Cash in Hand' })}</p>
          <p className="text-xl font-bold mt-1">NPR {cashBalance.toLocaleString()}</p>
        </div>
        <div className="bg-card rounded-xl border p-4">
          <p className="text-xs text-muted-foreground">{t('transactions.bankBalance', { defaultValue: 'Bank Balance' })}</p>
          <p className="text-xl font-bold mt-1">NPR {bankTotal.toLocaleString()}</p>
        </div>
        <div className="bg-card rounded-xl border p-4">
          <p className="text-xs text-muted-foreground">{t('transactions.bankAccounts', { defaultValue: 'Bank Accounts' })}</p>
          <p className="text-xl font-bold mt-1">{bankAccounts.length}</p>
        </div>
        <div className="bg-card rounded-xl border p-4">
          <p className="text-xs text-muted-foreground">{t('transactions.totalTransactions', { defaultValue: 'Total Transactions' })}</p>
          <p className="text-xl font-bold mt-1">{transactions.length}</p>
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={v => { setActiveTab(v); if (v === 'banks' && bankAccounts.length > 0) setActiveBankId(bankAccounts[0].id); }}>
        <TabsList>
          <TabsTrigger value="all">{t('transactions.tabAll', { defaultValue: 'All' })}</TabsTrigger>
          <TabsTrigger value="purchase">{t('transactions.tabPurchases', { defaultValue: 'Purchases' })}</TabsTrigger>
          <TabsTrigger value="sales">{t('transactions.tabSales', { defaultValue: 'Sales' })}</TabsTrigger>
          <TabsTrigger value="expense">{t('transactions.tabExpenses', { defaultValue: 'Expenses' })}</TabsTrigger>
          <TabsTrigger value="other">{t('transactions.tabOther', { defaultValue: 'Other' })}</TabsTrigger>
          <TabsTrigger value="banks">{t('transactions.tabBankAccounts', { defaultValue: 'Bank accounts' })}</TabsTrigger>
          <TabsTrigger value="cheques">{t('transactions.tabCheques', { defaultValue: 'Cheques' })}</TabsTrigger>
        </TabsList>

        {activeTab === 'cheques' ? (
          <div className="mt-4"><Cheques embedded /></div>
        ) : activeTab === 'banks' ? (
          <div className="mt-4 space-y-4">
            {/* Browser-style bank account tabs */}
            <div className="flex items-center gap-1 bg-muted/50 border border-border rounded-lg p-1 overflow-x-auto">
              {bankAccounts.map(acct => (
                <div
                  key={acct.id}
                  onClick={() => setActiveBankId(acct.id)}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-md cursor-pointer text-sm whitespace-nowrap transition-all group ${
                    activeBankId === acct.id
                      ? 'bg-card shadow border border-border font-medium text-foreground'
                      : 'text-muted-foreground hover:bg-muted'
                  }`}
                >
                  <Building2 className="w-3.5 h-3.5" />
                  <span>{acct.bank_name}</span>
                  <span className="text-xs opacity-60">···{acct.account_number?.slice(-4)}</span>
                  {canDeleteFinancialRecords && (
                    <button
                      onClick={e => { e.stopPropagation(); deleteBankAccount(acct.id); }}
                      className="ml-1 opacity-0 group-hover:opacity-60 hover:!opacity-100 transition-opacity"
                    ><X className="w-3 h-3" /></button>
                  )}
                </div>
              ))}
              <button
                onClick={() => setShowAddBank(true)}
                className="flex items-center gap-1 px-2 py-1.5 rounded-md text-sm text-muted-foreground hover:bg-muted transition-all whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" /> {t('transactions.addAccount', { defaultValue: 'Add Account' })}
              </button>
            </div>

            {/* Active bank account details */}
            {(() => {
              const acct = bankAccounts.find(b => b.id === activeBankId);
              if (!acct) return (
                <div className="bg-card border rounded-xl p-12 text-center">
                  <Building2 className="w-10 h-10 text-muted-foreground mx-auto mb-3" />
                  <p className="text-muted-foreground">{t('transactions.noBankAccountsYet', { defaultValue: 'No bank accounts yet. Click "Add Account" to create one.' })}</p>
                </div>
              );
              const bankTxns = filtered.filter(t => t.bank_account_id === acct.id);
              return (
                <div className="space-y-4">
                  <div className="bg-card border rounded-xl p-4 grid grid-cols-2 sm:grid-cols-4 gap-4">
                    <div><p className="text-xs text-muted-foreground">{tabLabels.bank}</p><p className="font-semibold">{acct.bank_name}</p></div>
                    <div><p className="text-xs text-muted-foreground">{t('transactions.accountNo', { defaultValue: 'Account No.' })}</p><p className="font-mono text-sm">{acct.account_number}</p></div>
                    <div><p className="text-xs text-muted-foreground">{t('transactions.type', { defaultValue: 'Type' })}</p><p>{bankAccountTypeLabels[acct.account_type] || acct.account_type}</p></div>
                    <div><p className="text-xs text-muted-foreground">{t('transactions.balance', { defaultValue: 'Balance' })}</p><p className="font-bold text-green-600">NPR {(acct.current_balance || 0).toLocaleString()}</p></div>
                    {acct.portal_url && (
                      <div className="col-span-2 sm:col-span-4 flex items-center gap-3 pt-1 border-t">
                        <button onClick={() => setBrowserAccount(acct)} className="flex items-center gap-1 text-sm text-primary hover:underline">
                          <ExternalLink className="w-3.5 h-3.5" /> {t('transactions.openBankPortal', { defaultValue: 'Open Bank Portal' })}
                        </button>
                        {acct.portal_username && <span className="text-xs text-muted-foreground">{t('transactions.userLabel', { defaultValue: 'User:' })} <span className="font-mono">{acct.portal_username}</span></span>}
                      </div>
                    )}
                  </div>
                  <DataTable columns={columns} data={bankTxns} emptyMessage={t('transactions.noTransactionsForAccount', { defaultValue: 'No transactions for this account' })} />
                </div>
              );
            })()}

            {/* Add Bank Account Dialog */}
            <Dialog open={showAddBank} onOpenChange={setShowAddBank}>
              <DialogContent className="glass-dialog max-w-2xl overflow-hidden">
                <div className="h-1 bg-gradient-to-r from-amber-400 to-orange-500 -mx-6 -mt-6 mb-4" />
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2">
                    <Landmark className="w-5 h-5 text-primary" /> {t('transactions.addBankAccount', { defaultValue: 'Add Bank Account' })}
                  </DialogTitle>
                </DialogHeader>

                <div className="grid grid-cols-2 gap-6 mt-2">
                  {/* LEFT — Bank Details */}
                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.22, ease: 'easeOut' }}
                    className="space-y-3"
                  >
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
                      <Landmark className="w-3.5 h-3.5" /> {t('transactions.bankDetails', { defaultValue: 'Bank Details' })}
                    </p>

                    {/* Bank Name */}
                    <div>
                      <Label className="text-xs font-medium">{t('transactions.bankNameRequired', { defaultValue: 'Bank Name *' })}</Label>
                      <div className="relative mt-1">
                        <Landmark className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
                        <Input
                          className="pl-8 h-9 text-sm"
                          placeholder={t('transactions.bankNamePlaceholder', { defaultValue: 'e.g. Nepal Investment Bank' })}
                          value={bankForm.bank_name}
                          aria-invalid={bankReq.invalid('bank', !bankForm.bank_name?.trim())}
                          onChange={e => setBankForm({ ...bankForm, bank_name: e.target.value })}
                        />
                      </div>
                      <RequiredNote show={bankReq.invalid('bank', !bankForm.bank_name?.trim())} />
                    </div>

                    {/* Account Type chips */}
                    <div>
                      <Label className="text-xs font-medium">{t('transactions.accountType', { defaultValue: 'Account Type' })}</Label>
                      <div className="flex gap-2 mt-1">
                        {['current', 'savings', 'fixed'].map(acctType => (
                          <button
                            key={acctType}
                            type="button"
                            onClick={() => setBankForm({ ...bankForm, account_type: acctType })}
                            className={`sel-chip text-xs px-3 py-1.5 rounded-md ${
                              bankForm.account_type === acctType
                                ? 'border-primary bg-primary/10 text-primary border-2'
                                : 'border-border text-muted-foreground border'
                            }`}
                          >
                            {bankAccountTypeLabels[acctType]}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Branch */}
                    <div>
                      <Label className="text-xs font-medium">{t('transactions.branch', { defaultValue: 'Branch' })}</Label>
                      <div className="relative mt-1">
                        <Building2 className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
                        <Input
                          className="pl-8 h-9 text-sm"
                          placeholder={t('transactions.branchPlaceholder', { defaultValue: 'Branch name (optional)' })}
                          value={bankForm.branch}
                          onChange={e => setBankForm({ ...bankForm, branch: e.target.value })}
                        />
                      </div>
                    </div>

                    {/* Opening Balance */}
                    <div>
                      <Label className="text-xs font-medium">{t('transactions.openingBalance', { defaultValue: 'Opening Balance' })}</Label>
                      <div className="flex items-stretch mt-1">
                        <span className="flex items-center px-2.5 text-xs font-bold text-muted-foreground bg-muted border border-r-0 border-input rounded-l-md select-none shrink-0">NPR</span>
                        <Input
                          type="number"
                          className="rounded-l-none h-9 text-sm flex-1"
                          placeholder="0.00"
                          value={bankForm.current_balance}
                          onChange={e => setBankForm({ ...bankForm, current_balance: parseFloat(e.target.value) || 0 })}
                        />
                      </div>
                    </div>

                    {/* Payment QR code — shown to payers (e.g. parent portal) to scan-and-pay */}
                    <div>
                      <Label className="text-xs font-medium">{t('transactions.paymentQrCode', { defaultValue: 'Payment QR Code' })}</Label>
                      <div className="mt-1 flex items-center gap-3">
                        {bankForm.qr_code_url ? (
                          <img src={bankForm.qr_code_url} alt="Payment QR" className="w-16 h-16 rounded-md border border-border object-cover" />
                        ) : (
                          <div className="w-16 h-16 rounded-md border border-dashed border-border flex items-center justify-center text-muted-foreground shrink-0">
                            <QrCode className="w-6 h-6" />
                          </div>
                        )}
                        <div className="flex-1">
                          <input
                            type="file"
                            accept="image/*"
                            id="bank-qr-upload"
                            className="hidden"
                            onChange={e => handleQrUpload(e.target.files?.[0])}
                          />
                          <label htmlFor="bank-qr-upload">
                            <Button type="button" variant="outline" size="sm" disabled={uploadingQr} asChild>
                              <span>{uploadingQr
                                ? t('transactions.uploadingEllipsis', { defaultValue: 'Uploading…' })
                                : bankForm.qr_code_url
                                  ? t('transactions.replaceQrCode', { defaultValue: 'Replace QR' })
                                  : t('transactions.uploadQrCode', { defaultValue: 'Upload QR image' })}</span>
                            </Button>
                          </label>
                          {bankForm.qr_code_url && (
                            <button
                              type="button"
                              onClick={() => setBankForm({ ...bankForm, qr_code_url: '' })}
                              className="ml-2 text-xs text-muted-foreground hover:text-destructive"
                            >
                              {t('transactions.remove', { defaultValue: 'Remove' })}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </motion.div>

                  {/* RIGHT — Portal Login */}
                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.22, ease: 'easeOut', delay: 0.06 }}
                    className="space-y-3"
                  >
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5" /> {t('transactions.portalLogin', { defaultValue: 'Portal Login' })}
                    </p>

                    {/* Account Number */}
                    <div>
                      <Label className="text-xs font-medium">{t('transactions.accountNumberRequired', { defaultValue: 'Account Number *' })}</Label>
                      <div className="relative mt-1">
                        <Hash className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
                        <Input
                          className="pl-8 h-9 text-sm"
                          placeholder={t('transactions.accountNumberPlaceholder', { defaultValue: 'Account number' })}
                          value={bankForm.account_number}
                          aria-invalid={bankReq.invalid('account', !bankForm.account_number?.trim())}
                          onChange={e => setBankForm({ ...bankForm, account_number: e.target.value })}
                        />
                      </div>
                      <RequiredNote show={bankReq.invalid('account', !bankForm.account_number?.trim())} />
                    </div>

                    {/* Portal URL */}
                    <div>
                      <Label className="text-xs font-medium">{t('transactions.portalUrl', { defaultValue: 'Portal URL' })}</Label>
                      <div className="flex items-center gap-2 mt-1">
                        <div className="relative flex-1">
                          <Globe className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
                          <Input
                            className="pl-8 h-9 text-sm"
                            placeholder="https://netbanking.example.com"
                            value={bankForm.portal_url}
                            onChange={e => setBankForm({ ...bankForm, portal_url: e.target.value })}
                          />
                        </div>
                        {bankForm.portal_url && (
                          <a href={bankForm.portal_url} target="_blank" rel="noreferrer" className="text-primary shrink-0">
                            <ExternalLink className="w-4 h-4" />
                          </a>
                        )}
                      </div>
                    </div>

                    {/* Username */}
                    <div>
                      <Label className="text-xs font-medium">{t('transactions.usernameCustomerId', { defaultValue: 'Username / Customer ID' })}</Label>
                      <div className="relative mt-1">
                        <User className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
                        <Input
                          className="pl-8 h-9 text-sm"
                          placeholder={t('transactions.usernamePlaceholder', { defaultValue: 'Username' })}
                          value={bankForm.portal_username}
                          onChange={e => setBankForm({ ...bankForm, portal_username: e.target.value })}
                        />
                      </div>
                    </div>

                    {/* Password */}
                    <div>
                      <Label className="text-xs font-medium">{t('transactions.password', { defaultValue: 'Password' })}</Label>
                      <div className="relative mt-1">
                        <Input
                          type={showPassword ? 'text' : 'password'}
                          className="h-9 text-sm pr-9"
                          value={bankForm.portal_password}
                          onChange={e => setBankForm({ ...bankForm, portal_password: e.target.value })}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(v => !v)}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  </motion.div>
                </div>

                <DialogFooter className="mt-4">
                  <Button variant="outline" onClick={() => setShowAddBank(false)}>{t('transactions.cancel', { defaultValue: 'Cancel' })}</Button>
                  <Button onClick={createBankAccount}>{t('transactions.addAccount', { defaultValue: 'Add Account' })}</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>
        ) : (
          <TabsContent value={activeTab} className="mt-4">
            {transactions.length === 0 ? (
              <EmptyState
                icon={ArrowLeftRight}
                title={t('transactions.noTransactionsYetTitle', { defaultValue: 'No transactions yet' })}
                description={t('transactions.noTransactionsYetDesc', { defaultValue: 'Record your first income or expense transaction.' })}
                action={
                  <Button onClick={() => setShowNew(true)}>
                    <Plus className="w-4 h-4 mr-2" />{t('transactions.addFirstRecord', { defaultValue: 'Add First Record' })}
                  </Button>
                }
              />
            ) : (
              <DataTable columns={columns} data={filtered} emptyMessage={t('transactions.noMatch', { defaultValue: 'Nothing here for this tab and filters.' })} />
            )}
          </TabsContent>
        )}
      </Tabs>

      {/* New Transaction Dialog */}
      <Dialog open={showNew} onOpenChange={setShowNew}>
        <DialogContent className="glass-dialog max-w-4xl overflow-hidden">
          <div className="h-1 bg-gradient-to-r from-amber-400 to-orange-500 -mx-6 -mt-6 mb-4" />
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Banknote className="w-5 h-5 text-primary" /> {t('transactions.newTransaction', { defaultValue: 'New Transaction' })}
            </DialogTitle>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-6 mt-2">
            {/* LEFT — Transaction Details */}
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, ease: 'easeOut' }}
              className="space-y-3"
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
                <Banknote className="w-3.5 h-3.5" /> {t('transactions.transactionDetails', { defaultValue: 'Transaction Details' })}
              </p>

              {/* Large NPR Amount */}
              <div>
                <Label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('transactions.amountRequired', { defaultValue: 'Amount *' })}</Label>
                <div className="flex items-stretch mt-1">
                  <span className="flex items-center px-3 text-sm font-bold text-muted-foreground bg-muted border border-r-0 border-input rounded-l-md shrink-0">NPR</span>
                  <Input
                    type="text"
                    inputMode="decimal"
                    className="rounded-l-none h-11 text-lg font-semibold flex-1"
                    value={form.amount}
                    aria-invalid={req.invalid('amount', noAmount)}
                    // Paying ticked bills in full: the amount is what they owe.
                    readOnly={PARTY_KINDS.includes(form.kind) && (form.pay_mode || 'FULL') === 'FULL'}
                    onChange={e => setForm({ ...form, amount: e.target.value })}
                    placeholder="0.00"
                  />
                </div>
                <RequiredNote show={req.invalid('amount', noAmount)} />
              </div>

              {/* What is it? */}
              <div>
                <Label className="text-xs font-medium">{t('transactions.whatIsIt', { defaultValue: 'What is it?' })}</Label>
                <div className="flex flex-wrap gap-1.5 mt-1">
                  {[...KINDS, ...(showMore || MORE_KINDS.some(c => c.v === form.kind) ? MORE_KINDS : [])].map(c => (
                    <button
                      key={c.v}
                      type="button"
                      onClick={() => selectKind(c.v)}
                      className={`sel-chip text-xs px-3 py-1.5 rounded-md ${form.kind === c.v ? c.active + ' border-2' : c.color + ' border opacity-70'}`}
                    >
                      {chipLabels[c.v]}
                    </button>
                  ))}
                  {!MORE_KINDS.some(c => c.v === form.kind) && (
                    <button type="button" onClick={() => setShowMore(v => !v)} className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-0.5 px-1">
                      {showMore ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                      {showMore ? t('transactions.less', { defaultValue: 'Less' }) : t('transactions.more', { defaultValue: 'More' })}
                    </button>
                  )}
                </div>
                <p className="mt-1.5 rounded-md bg-blue-50 px-2 py-1 text-[11px] text-blue-800 dark:bg-blue-950/40 dark:text-blue-200">
                  {PARTY_KINDS.includes(form.kind)
                    ? (form.kind === 'purchase'
                      ? t('transactions.purchaseHint', { defaultValue: 'Money paid to a vendor for their bills or opening balance. The bill itself is made in Purchase.' })
                      : t('transactions.salesHint', { defaultValue: 'Money received from a client for their bills or opening balance. The bill itself is made in Sales.' }))
                    : t('transactions.billHint', { defaultValue: 'Buying or selling goods, or a bill with VAT / TDS? Use Purchase or Sales — they handle tax and stock. This is for money with no bill.' })}
                </p>
              </div>

              {PARTY_KINDS.includes(form.kind) && (
                <PartyPaymentFields kind={form.kind} form={form} setForm={setForm} req={req} />
              )}

              {/* Description */}
              {!PARTY_KINDS.includes(form.kind) && (
              <div>
                <Label className="text-xs font-medium">{t('transactions.descriptionRequired', { defaultValue: 'Description *' })}</Label>
                <div className="relative mt-1">
                  <FileText className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
                  <Input
                    className="pl-8 h-9 text-sm"
                    placeholder={t('transactions.descriptionPlaceholder', { defaultValue: 'What is this for?' })}
                    value={form.description}
                    aria-invalid={req.invalid('description', !form.description?.trim())}
                    onChange={e => setForm({ ...form, description: e.target.value })}
                  />
                </div>
                <RequiredNote show={req.invalid('description', !form.description?.trim())} />
              </div>
              )}

              {/* Expense / income account */}
              {FLOW_KINDS.includes(form.kind) && (
                <div>
                  <Label className="text-xs font-medium">
                    {form.kind === 'expense'
                      ? t('transactions.expenseAccount', { defaultValue: 'Expense account (optional)' })
                      : t('transactions.incomeAccount', { defaultValue: 'Income account (optional)' })}
                  </Label>
                  <Input
                    className="h-9 text-sm mt-1"
                    list="txn-accounts"
                    value={form.account_name}
                    onChange={e => setForm({ ...form, account_name: e.target.value })}
                    placeholder={form.kind === 'expense'
                      ? t('transactions.expenseAccountPlaceholder', { defaultValue: 'e.g. Shop Rent, Electricity, Fuel' })
                      : t('transactions.incomeAccountPlaceholder', { defaultValue: 'e.g. Interest, Commission' })}
                  />
                  <datalist id="txn-accounts">
                    {accountChoices.map(a => <option key={a.id} value={a.account_name} />)}
                  </datalist>
                  <p className="text-[11px] text-muted-foreground mt-1">
                    {form.kind === 'expense'
                      ? t('transactions.expenseAccountHint', { defaultValue: 'Pick one, or type a new name to create it. Blank = General Expenses.' })
                      : t('transactions.incomeAccountHint', { defaultValue: 'Pick one, or type a new name to create it. Blank = Other Income.' })}
                  </p>
                </div>
              )}

              {/* Paid to / received from */}
              {form.kind !== 'transfer' && !PARTY_KINDS.includes(form.kind) && (
                <div>
                  <Label className="text-xs font-medium">
                    {['expense', 'hand-outs'].includes(form.kind)
                      ? t('transactions.paidTo', { defaultValue: 'Paid to (optional)' })
                      : t('transactions.receivedFrom', { defaultValue: 'Received from (optional)' })}
                  </Label>
                  <div className="relative mt-1">
                    <User className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
                    <Input
                      className="pl-8 h-9 text-sm"
                      placeholder={t('transactions.partyNamePlaceholder', { defaultValue: 'Name of the person or business' })}
                      value={form.party_name}
                      onChange={e => setForm({ ...form, party_name: e.target.value })}
                    />
                  </div>
                </div>
              )}

              {/* Paid now / pay later — expense and income only */}
              {FLOW_KINDS.includes(form.kind) && (
                <div>
                  <Label className="text-xs font-medium">{t('transactions.whenPaid', { defaultValue: 'Payment' })}</Label>
                  <div className="mt-1 grid grid-cols-2 gap-2">
                    {[['completed', form.kind === 'expense' ? t('transactions.paidNow', { defaultValue: 'Paid now' }) : t('transactions.receivedNow', { defaultValue: 'Received now' })],
                      ['pending', form.kind === 'expense' ? t('transactions.payLater', { defaultValue: 'Pay later' }) : t('transactions.receiveLater', { defaultValue: 'Receive later' })]].map(([v, label]) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => setForm(f => ({ ...f, status: v }))}
                        className={`rounded-md border px-3 py-2 text-sm ${form.status === v ? 'border-primary bg-primary/10 ring-1 ring-primary' : 'hover:bg-muted'}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {form.status === 'pending' && (
                    <p className="text-[11px] text-amber-700 mt-1">
                      {form.kind === 'expense'
                        ? t('transactions.payLaterHint', { defaultValue: 'Kept in Accounts Payable until you mark it Paid in the list.' })
                        : t('transactions.receiveLaterHint', { defaultValue: 'Kept in Accounts Receivable until you mark it Paid in the list.' })}
                    </p>
                  )}
                </div>
              )}

              {/* Debit / Credit preview — the same rule the server posts with */}
              {preview && (
                <div className="rounded-md border bg-muted/40 px-3 py-2 text-xs">
                  <p className="font-semibold uppercase tracking-wide text-muted-foreground">{t('transactions.debitAndCredit', { defaultValue: 'Debit & Credit' })}</p>
                  <p className="mt-1">Dr <strong>{preview[0]}</strong> · Cr <strong>{preview[1]}</strong></p>
                </div>
              )}
              <div>
                <Label className="text-xs font-medium">{t('transactions.noteOptional', { defaultValue: 'Note (optional)' })}</Label>
                <Input
                  className="h-9 text-sm mt-1"
                  placeholder={t('transactions.notePlaceholderCashBank', { defaultValue: 'e.g. which bank or cash drawer' })}
                  value={form.cash_bank_note}
                  onChange={e => setForm({ ...form, cash_bank_note: e.target.value })}
                />
              </div>

              {/* Date */}
              <div>
                <Label className="text-xs font-medium">{t('transactions.dateRequired', { defaultValue: 'Date *' })}</Label>
                <div className="relative mt-1">
                  <Calendar className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
                  <Input
                    type="date"
                    className="pl-8 h-9 text-sm"
                    value={form.date_ad}
                    onChange={e => setForm({ ...form, date_ad: e.target.value })}
                  />
                </div>
              </div>

              {/* Reference No. */}
              <div>
                <Label className="text-xs font-medium">{t('transactions.referenceNo', { defaultValue: 'Reference No.' })}</Label>
                <div className="relative mt-1">
                  <Hash className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
                  <Input
                    className="pl-8 h-9 text-sm"
                    placeholder={t('transactions.referenceNoPlaceholder', { defaultValue: 'e.g. Bill/Voucher # (optional)' })}
                    value={form.reference_number}
                    onChange={e => setForm({ ...form, reference_number: e.target.value })}
                  />
                </div>
              </div>
            </motion.div>

            {/* RIGHT — Payment Method */}
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, ease: 'easeOut', delay: 0.06 }}
              className="space-y-3"
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5" /> {t('transactions.paymentMethod', { defaultValue: 'Payment Method' })}
              </p>

              {form.kind === 'transfer' ? (
                <div className="space-y-2">
                  <Label className="text-xs font-medium">{t('transactions.moneyGoesTo', { defaultValue: 'Money goes' })}</Label>
                  {[['bank', t('transactions.cashToBank', { defaultValue: 'Cash → Bank (deposit)' })], ['cash', t('transactions.bankToCash', { defaultValue: 'Bank → Cash (withdraw)' })]].map(([v, label]) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setForm(f => ({ ...f, transfer_to: v }))}
                      className={`w-full rounded-lg border px-3 py-3 text-left text-sm ${form.transfer_to === v ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-muted'}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ) : (
              <div className="grid grid-cols-2 gap-2 mt-1">
                {PAY_METHODS.map(m => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => selectPayMethod(m.id)}
                    className={`pay-card flex flex-col items-center gap-1 py-3 rounded-lg border transition-all ${
                      payMethod === m.id
                        ? 'border-primary bg-primary/10 text-primary shadow-sm'
                        : 'border-border text-muted-foreground hover:bg-muted'
                    }`}
                  >
                    <span className="text-2xl">{m.emoji}</span>
                    <span className="text-xs font-medium">{payMethodLabels[m.id]}</span>
                  </button>
                ))}
              </div>

              )}

              {/* Which bank (bank, wallet, cheque, and cash <-> bank transfers) */}
              {(payMethod !== 'cash' || form.kind === 'transfer') && (
                <div className="space-y-3 pt-1">
                  <BankAccountSelect
                    banks={bankAccounts.map((b) => ({ id: b.id, bankName: b.bank_name, accountNumber: b.account_number }))}
                    value={form.bank_account_id}
                    onChange={(id) => setForm((f) => ({ ...f, bank_account_id: id }))}
                    label={form.kind === 'transfer'
                      ? t('transactions.whichBank', { defaultValue: 'Which bank' })
                      : t('transactions.selectBankAccount', { defaultValue: 'Bank account' })}
                  />
                </div>
              )}

              {form.kind !== 'transfer' && payMethod === 'cheque' && (
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div>
                    <Label className="text-xs font-medium">{t('transactions.chequeNumber', { defaultValue: 'Cheque Number' })} *</Label>
                    <Input className="h-9 text-sm mt-1" value={form.cheque_number} onChange={e => setForm({ ...form, cheque_number: e.target.value })} />
                  </div>
                  <div>
                    <Label className="text-xs font-medium">{t('transactions.chequeDate', { defaultValue: 'Cheque Date' })}</Label>
                    <Input type="date" className="h-9 text-sm mt-1" value={form.cheque_date} onChange={e => setForm({ ...form, cheque_date: e.target.value })} />
                  </div>
                  <p className="col-span-2 text-[11px] text-muted-foreground">
                    {t('transactions.chequeHint', { defaultValue: 'Tracked on Accounts → Cheques. It counts as done when you mark it cleared there.' })}
                  </p>
                </div>
              )}

              {/* Receipt photos → Memo → Supporting Documents */}
              {PARTY_KINDS.includes(form.kind) && (
                <div className="pt-1">
                  <Label className="text-xs font-medium">{t('bills.paymentProof', { defaultValue: 'Payment proof' })}</Label>
                  <FileAttachmentZone
                    files={form.attachments || []}
                    onChange={(files) => setForm(f => ({ ...f, attachments: files }))}
                    label={t('partyPay.proofHint', { defaultValue: "QR screenshot, cheque photo or slip — shown in each bill's payment history and Memo → Supporting Documents" })}
                    className="mt-1"
                  />
                </div>
              )}

              {/* cash: nothing extra */}
            </motion.div>
          </div>

          <DialogFooter className="mt-4">
            <Button variant="outline" onClick={() => setShowNew(false)}>{t('transactions.cancel', { defaultValue: 'Cancel' })}</Button>
            <Button
              onClick={createTransaction}
            >
              {t('transactions.save', { defaultValue: 'Save' })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!payDialog} onOpenChange={o => { if (!o) setPayDialog(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{payDialog?.txn?.category === 'income'
              ? t('transactions.receivedOn', { defaultValue: 'When was it received?' })
              : t('transactions.paidOn', { defaultValue: 'When was it paid?' })}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              {payDialog?.txn?.description || payDialog?.txn?.party_name} — NPR {Number(payDialog?.txn?.amount || 0).toLocaleString()}
            </p>
            <Input
              type="date"
              value={payDialog?.date || ''}
              min={payDialog?.txn?.date_ad?.slice(0, 10)}
              max={nepalTodayAd()}
              onChange={e => setPayDialog(d => ({ ...d, date: e.target.value }))}
            />
            {payDialog?.date && <p className="text-xs text-muted-foreground">{adToBs(payDialog.date).formatted} BS</p>}
            <p className="text-[11px] text-muted-foreground">
              {payDialog?.txn?.category === 'income'
                ? t('transactions.receivedOnHint', { defaultValue: 'The income stays on its own date; the money comes into Cash / Bank on this day.' })
                : t('transactions.paidOnHint', { defaultValue: 'The expense stays on its own date; the money leaves Cash / Bank on this day.' })}
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayDialog(null)}>{t('transactions.cancel', { defaultValue: 'Cancel' })}</Button>
            <Button
              disabled={!payDialog?.date}
              onClick={() => { const { txn, date } = payDialog; setPayDialog(null); updateTransactionStatus(txn.id, 'completed', date); }}
            >
              {payDialog?.txn?.category === 'income'
                ? t('transactions.markReceived', { defaultValue: 'Mark received' })
                : t('transactions.markPaid', { defaultValue: 'Mark paid' })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!removing} onOpenChange={o => { if (!o) setRemoving(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('partyPay.deleteTitle', { defaultValue: 'Delete this payment?' })}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {removing?.party_name} — NPR {Number(removing?.amount || 0).toLocaleString()} ({removing?.description})
          </p>
          <p className="text-xs text-muted-foreground">
            {t('partyPay.deleteHint', { defaultValue: 'The bills it paid are owed again, and its ledger entries, cheque and receipt are removed.' })}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoving(null)}>{t('transactions.cancel', { defaultValue: 'Cancel' })}</Button>
            <Button variant="destructive" onClick={() => removePartyPayment(removing)}>{t('partyPay.delete', { defaultValue: 'Delete payment' })}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {browserAccount && <FloatingBankBrowser account={browserAccount} onClose={() => setBrowserAccount(null)} />}
    </div>
  );
}
