import { useState, useEffect, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/adapter';
import { ledgerApi } from '@/api';
import { getActiveCompanyId } from '@/lib/companyContext';
import PageHeader from '../components/shared/PageHeader';
import DataTable from '../components/shared/DataTable';
import PageLoader from '../components/PageLoader';
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter
} from "@/components/ui/dialog";
import { BookOpen, Plus, User, Phone, Hash, MapPin, FileText, Wallet, EyeOff, Eye, Lock } from 'lucide-react';
import { motion } from 'framer-motion';
import FloatingAccountDetail from '../components/ledger/FloatingAccountDetail';
import EmptyState from '../components/EmptyState';
import { useRole } from '@/lib/useRole';
import { useAuth } from '@/lib/AuthContext';
import { useToast } from '@/components/ui/use-toast';
import { ledgerTabFor } from '@/lib/ledgerTabs';
import VoucherLedger from '../components/ledger/VoucherLedger';

// Bills & entries (default) or the account balances; remembered per browser.
const MODE_KEY = 'ledger.mode';
const readMode = () => { try { return localStorage.getItem(MODE_KEY) === 'accounts' ? 'accounts' : 'bills'; } catch { return 'bills'; } };
const saveMode = (m) => { try { localStorage.setItem(MODE_KEY, m); } catch { /* private mode — fine */ } };

export default function Ledger() {
  const { t } = useTranslation();
  const companyId = getActiveCompanyId();
  // Hidden accounts are the company admin's alone (not GeoInfosys support).
  const { isAdmin, role } = useRole();
  const isCompanyAdmin = role === 'ADMIN';
  const { user } = useAuth();
  const isSchool = user?.defaultCompany?.businessType === 'SCHOOL';
  const { toast } = useToast();
  const [accounts, setAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('purchase');
  const [search, setSearch] = useState('');
  const [colFilters, setColFilters] = useState({ account_name: '', contact_name: '' });
  const setCol = (key, val) => setColFilters(f => ({ ...f, [key]: val }));
  const [showNewAccount, setShowNewAccount] = useState(false);
  const [selectedAccount, setSelectedAccount] = useState(null); // single click — selection only
  const [showAccountDetail, setShowAccountDetail] = useState(null); // double click — opens detail
  const [mode, setModeState] = useState(readMode); // 'bills' | 'accounts'
  const setMode = (m) => { setModeState(m); saveMode(m); };
  const [entriesVersion, setEntriesVersion] = useState(0); // bumps after a save so the open account reloads
  const [showNewEntry, setShowNewEntry] = useState(false);

  // Context menu (right-click)
  const [contextMenu, setContextMenu] = useState(null); // { x, y, account }

  // Password dialog (hide/unhide + hidden search + hidden delete)
  const [pwDialog, setPwDialog] = useState(null); // { mode: 'hide'|'search', account? }
  const [pwInput, setPwInput] = useState('');
  const [pwLoading, setPwLoading] = useState(false);

  // Hidden account search
  const [hiddenSearchName, setHiddenSearchName] = useState('');

  // Space+Alt+Delete to delete hidden account (when detail is open)
  const keysHeld = useRef(new Set());
  const handleKeyDown = useCallback((e) => {
    keysHeld.current.add(e.code);
    // Space is half of the hide gesture — stop it scrolling the page, but
    // never swallow it while the user is typing in a field.
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable;
    if (e.code === 'Space' && !typing) e.preventDefault();
    if (
      keysHeld.current.has('Space') &&
      keysHeld.current.has('AltLeft') &&
      keysHeld.current.has('Delete') &&
      showAccountDetail?.isHidden
    ) {
      e.preventDefault();
      setPwDialog({ mode: 'deleteHidden', account: showAccountDetail });
      setPwInput('');
    }
  }, [showAccountDetail]);
  const handleKeyUp = useCallback((e) => { keysHeld.current.delete(e.code); }, []);
  // Window losing focus (alt-tab) never fires keyup — forget held keys.
  useEffect(() => {
    const clear = () => keysHeld.current.clear();
    window.addEventListener('blur', clear);
    return () => window.removeEventListener('blur', clear);
  }, []);

  // Hidden-account gesture (ADMIN): select an account, hold Space and
  // right-click it twice. Deliberately not in any menu, so it stays secret.
  // A plain right-click only offers "Open Account".
  const lastSpaceRightClick = useRef(null); // { id, at }
  function handleRowContextMenu(row, e) {
    if (isCompanyAdmin && keysHeld.current.has('Space')) {
      const prev = lastSpaceRightClick.current;
      const now = Date.now();
      if (prev && prev.id === row.id && now - prev.at < 800) {
        lastSpaceRightClick.current = null;
        setSelectedAccount(row);
        setPwDialog({ mode: 'hide', account: row });
        setPwInput('');
      } else {
        lastSpaceRightClick.current = { id: row.id, at: now };
      }
      return;
    }
    setContextMenu({ x: e.clientX, y: e.clientY, account: row });
  }

  async function setCostBehavior(row, costBehavior) {
    try {
      await ledgerApi.accounts.update(row.id, { costBehavior });
      setAccounts(prev => prev.map(a => (a.id === row.id ? { ...a, cost_behavior: costBehavior } : a)));
    } catch (e) {
      toast({ title: t('ledger.error', { defaultValue: 'Error' }), description: e?.response?.data?.message || '', variant: 'destructive' });
    }
  }

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [handleKeyDown, handleKeyUp]);

  // Close context menu on click outside
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [contextMenu]);
  const [newAccount, setNewAccount] = useState({
    account_name: '', contact_name: '', contact_phone: '',
    address: '', pan_vat: '', account_type: 'purchase', notes: '', cost_behavior: '',
  });
  const [newEntry, setNewEntry] = useState({ description: '', debit: 0, credit: 0, reference_id: '', contra_account_id: '', date_ad: new Date().toISOString().split('T')[0] });
  const [allAccounts, setAllAccounts] = useState([]);

  useEffect(() => {
    if (companyId) loadData();
  }, [companyId, activeTab]);

  useEffect(() => {
    if (showNewAccount) {
      setNewAccount(prev => ({ ...prev, account_type: activeTab }));
    }
  }, [showNewAccount, activeTab]);

  async function loadData() {
    setLoading(true);
    // The backend's GET /ledger/accounts doesn't actually filter by account_type —
    // it just returns every non-hidden account for the company — so all tab
    // filtering happens here on the client. The "System Accounts" tab shows the
    // auto-created accounts (Cash in Hand, Bank Account, Sales Revenue, Purchase
    // Expenses, Accounts Receivable/Payable, etc.) that Transactions/Payroll/Cheques
    // post to automatically (is_system = true). The purchase/sales/expense tabs show
    // only the party-specific accounts a user created by hand, matched by their
    // underlying accountType (purchase=LIABILITY, sales=INCOME, expense=EXPENSE) —
    // see createAccount()'s accountTypeMap below.
    // An account's entries are loaded when it is opened (FloatingAccountDetail),
    // all of them, paged — not the company's latest 50.
    const allAccs = await api.LedgerAccount.filter({ company_id: companyId });
    // The app's own accounts appear with the work that fills them (e.g.
    // Purchase Expenses / Accounts Payable under Purchase) — see ledgerTabs.js.
    const visibleAccounts = allAccs.filter(a => ledgerTabFor(a) === activeTab);
    setAccounts(visibleAccounts);
    setEntriesVersion(v => v + 1);
    setAllAccounts(allAccs);
    setLoading(false);
  }

  async function handlePasswordSubmit() {
    if (!pwInput.trim() || !pwDialog) return;
    setPwLoading(true);
    try {
      if (pwDialog.mode === 'hide') {
        await ledgerApi.accounts.toggleHidden(pwDialog.account.id, pwInput);
        toast({ title: pwDialog.account.isHidden ? t('ledger.accountUnhidden', { defaultValue: 'Account unhidden' }) : t('ledger.accountHidden', { defaultValue: 'Account hidden' }), description: pwDialog.account.account_name });
        setShowAccountDetail(null);
        loadData();
      } else if (pwDialog.mode === 'search') {
        const res = await ledgerApi.accounts.searchHidden(hiddenSearchName, pwInput);
        setShowAccountDetail(res.data);
      } else if (pwDialog.mode === 'deleteHidden') {
        await ledgerApi.accounts.removeHidden(pwDialog.account.id, pwInput);
        toast({ title: t('ledger.hiddenAccountDeleted', { defaultValue: 'Hidden account deleted' }), description: pwDialog.account.account_name });
        setShowAccountDetail(null);
        loadData();
      }
      setPwDialog(null);
      setPwInput('');
    } catch (err) {
      toast({ title: t('ledger.error', { defaultValue: 'Error' }), description: err?.response?.data?.message || t('ledger.incorrectPasswordOrNotFound', { defaultValue: 'Incorrect password or account not found.' }), variant: 'destructive' });
    } finally {
      setPwLoading(false);
    }
  }

  async function createAccount() {
    const accountTypeMap = {
      purchase: 'LIABILITY',
      sales: 'INCOME',
      expense: 'EXPENSE',
    };
    const { cost_behavior, ...rest } = newAccount;
    const accountType = accountTypeMap[newAccount.account_type || activeTab] || 'EXPENSE';
    await api.LedgerAccount.create({
      ...rest,
      company_id: companyId,
      account_type: accountType,
      opening_balance: 0,
      current_balance: 0,
      fiscal_year: '2081/2082',
      // Blank = let the server pick from the name (rent/salary… → Fixed).
      ...(accountType === 'EXPENSE' && cost_behavior ? { cost_behavior } : {}),
    });
    setNewAccount({
      account_name: '', contact_name: '', contact_phone: '',
      address: '', pan_vat: '', account_type: activeTab, notes: '', cost_behavior: '',
    });
    setShowNewAccount(false);
    loadData();
  }

  async function createEntry() {
    if (!showAccountDetail) return;

    const debitAmt = Number(newEntry.debit) || 0;
    const creditAmt = Number(newEntry.credit) || 0;

    if (!newEntry.contra_account_id) {
      toast({ title: t('ledger.selectContraAccount', { defaultValue: 'Select the contra account' }), description: t('ledger.contraAccountHint', { defaultValue: 'Every entry needs an offsetting account for double-entry bookkeeping.' }), variant: 'destructive' });
      return;
    }
    if ((debitAmt > 0) === (creditAmt > 0)) {
      toast({ title: t('ledger.enterDebitOrCredit', { defaultValue: 'Enter either a debit or a credit amount, not both' }), variant: 'destructive' });
      return;
    }

    const amount = debitAmt || creditAmt;
    const debitAccountId = debitAmt > 0 ? showAccountDetail.id : newEntry.contra_account_id;
    const creditAccountId = debitAmt > 0 ? newEntry.contra_account_id : showAccountDetail.id;
    const entryDate = newEntry.date_ad || new Date().toISOString().split('T')[0];
    const description = newEntry.reference_id
      ? `${newEntry.description} (Ref: ${newEntry.reference_id})`
      : newEntry.description;

    try {
      await ledgerApi.entries.createJournal({ debitAccountId, creditAccountId, amount, dateAd: entryDate, description });
      setNewEntry({ description: '', debit: 0, credit: 0, reference_id: '', contra_account_id: '', date_ad: new Date().toISOString().split('T')[0] });
      setShowNewEntry(false);
      loadData();
    } catch (e) {
      toast({ title: t('ledger.failedToSaveEntry', { defaultValue: 'Failed to save entry' }), description: e?.response?.data?.message || '', variant: 'destructive' });
    }
  }

  const filteredAccounts = accounts.filter(a =>
    (a.account_name?.toLowerCase().includes(search.toLowerCase()) ||
     a.contact_name?.toLowerCase().includes(search.toLowerCase())) &&
    (!colFilters.account_name || a.account_name?.toLowerCase().includes(colFilters.account_name.toLowerCase())) &&
    (!colFilters.contact_name || a.contact_name?.toLowerCase().includes(colFilters.contact_name.toLowerCase()))
  );

  // When ADMIN searches and gets no results, offer hidden account lookup
  const searchIsEmpty = search.trim().length > 0 && filteredAccounts.length === 0;


  // Fixed / Variable for expense accounts — feeds the dashboard's expense split.
  const costBehaviorColumn = {
    key: 'cost_behavior',
    label: t('ledger.costBehavior', { defaultValue: 'Fixed / Variable' }),
    render: (row) => (row.account_type || '').toUpperCase() !== 'EXPENSE' ? null : (
      <select
        className="rounded-md border border-input bg-background px-2 py-1 text-xs"
        value={row.cost_behavior || 'VARIABLE'}
        onClick={e => e.stopPropagation()}
        onDoubleClick={e => e.stopPropagation()}
        onChange={e => setCostBehavior(row, e.target.value)}
      >
        <option value="FIXED">{t('ledger.fixed', { defaultValue: 'Fixed' })}</option>
        <option value="VARIABLE">{t('ledger.variable', { defaultValue: 'Variable' })}</option>
      </select>
    ),
  };

  const accountColumns = [
    { key: 'account_name', label: t('ledger.accountName', { defaultValue: 'Account Name' }), filterValue: colFilters.account_name, onFilterChange: v => setCol('account_name', v), render: (row) => (
      <span className="font-medium text-foreground">
        {row.account_name}
        {row.is_system && (
          <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground" title={t('ledger.autoAccountHint', { defaultValue: 'Kept up to date automatically by bills, payments and payroll' })}>
            {t('ledger.autoAccount', { defaultValue: 'Auto' })}
          </span>
        )}
      </span>
    )},
    { key: 'contact_name', label: t('ledger.contact', { defaultValue: 'Contact' }), filterValue: colFilters.contact_name, onFilterChange: v => setCol('contact_name', v) },
    { key: 'contact_phone', label: t('ledger.phone', { defaultValue: 'Phone' }) },
    ...(activeTab === 'expense' ? [costBehaviorColumn] : []),
    { key: 'current_balance', label: t('ledger.balance', { defaultValue: 'Balance' }), render: (row) => (
      <span className={row.current_balance >= 0 ? 'text-green-600 font-semibold' : 'text-red-600 font-semibold'}>
        NPR {(row.current_balance || 0).toLocaleString()}
      </span>
    )},
  ];

  // System accounts never have a contact/phone (they're not party accounts) —
  // showing those two always-empty columns was just noise. Simpler: name + balance.
  const systemAccountColumns = [
    { key: 'account_name', label: t('ledger.accountName', { defaultValue: 'Account Name' }), filterValue: colFilters.account_name, onFilterChange: v => setCol('account_name', v), render: (row) => (
      <span className="font-medium text-foreground">{row.account_name}</span>
    )},
    costBehaviorColumn,
    { key: 'current_balance', label: t('ledger.balance', { defaultValue: 'Balance' }), render: (row) => (
      <span className={row.current_balance >= 0 ? 'text-green-600 font-semibold' : 'text-red-600 font-semibold'}>
        NPR {(row.current_balance || 0).toLocaleString()}
      </span>
    )},
  ];

  // A flat list of ~20 auto-created accounts is overwhelming — group them the
  // way an accountant actually thinks about a chart of accounts.
  const ACCOUNT_TYPE_ORDER = ['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'];
  const ACCOUNT_TYPE_LABELS = {
    ASSET: t('ledger.typeAssets', { defaultValue: 'Assets' }),
    LIABILITY: t('ledger.typeLiabilities', { defaultValue: 'Liabilities' }),
    EQUITY: t('ledger.typeEquity', { defaultValue: 'Equity' }),
    INCOME: t('ledger.typeIncome', { defaultValue: 'Income' }),
    EXPENSE: t('ledger.typeExpenses', { defaultValue: 'Expenses' }),
  };
  const systemAccountGroups = ACCOUNT_TYPE_ORDER
    .map(type => ({
      type,
      label: ACCOUNT_TYPE_LABELS[type],
      accounts: filteredAccounts.filter(a => (a.account_type || '').toUpperCase() === type),
    }))
    .filter(g => g.accounts.length > 0);

  const modeSwitch = (
    <div className="inline-flex rounded-lg border bg-muted/40 p-0.5" role="group" aria-label={t('ledger.view', { defaultValue: 'View' })}>
      {[['bills', t('ledger.modeBills', { defaultValue: 'Bills & entries' })], ['accounts', t('ledger.modeChartOfAccounts', { defaultValue: 'Chart of accounts' })]].map(([key, label]) => (
        <button
          key={key}
          type="button"
          onClick={() => setMode(key)}
          className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${mode === key ? 'bg-background shadow-sm text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
        >
          {label}
        </button>
      ))}
    </div>
  );

  // Default view: the bills themselves (one row per bill), each opening to
  // its Dr/Cr lines — see VoucherLedger.
  if (mode === 'bills') {
    return (
      <div className="space-y-6 animate-fade-in">
        <PageHeader
          title={t('ledger.title', { defaultValue: 'Ledger' })}
          subtitle={t('ledger.subtitleBills', { defaultValue: 'Every bill and its accounting entries — click a row to see its Dr/Cr lines' })}
        >
          {modeSwitch}
        </PageHeader>
        <VoucherLedger />
      </div>
    );
  }

  if (loading) return <PageLoader />;

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        title={t('ledger.title', { defaultValue: 'Ledger' })}
        subtitle={isSchool ? t('ledger.subtitleSchool', { defaultValue: 'School income & expense accounts' }) : t('ledger.subtitleBusiness', { defaultValue: 'Purchase, Sales & Expense Accounts' })}
        searchValue={search}
        onSearchChange={setSearch}
        onAdd={activeTab === 'system' ? undefined : () => setShowNewAccount(true)}
        addLabel={t('ledger.newAccount', { defaultValue: 'New Account' })}
      >
        {modeSwitch}
      </PageHeader>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="bg-secondary">
          <TabsTrigger value="purchase">{t('ledger.purchaseAccount', { defaultValue: 'Purchase Account' })}</TabsTrigger>
          <TabsTrigger value="sales">{t('ledger.salesAccount', { defaultValue: 'Sales Account' })}</TabsTrigger>
          <TabsTrigger value="expense">{t('ledger.expensesAccount', { defaultValue: 'Expenses Account' })}</TabsTrigger>
          <TabsTrigger value="system">{t('ledger.cashBankOther', { defaultValue: 'Cash, Bank & Other' })}</TabsTrigger>
        </TabsList>

        <TabsContent value={activeTab} className="mt-4">
          {filteredAccounts.length === 0 && !searchIsEmpty ? (
            <EmptyState
              icon={BookOpen}
              title={activeTab === 'system'
                ? t('ledger.noCashBankYet', { defaultValue: 'Nothing here yet' })
                : t('ledger.noAccountsYet', { defaultValue: 'No accounts yet' })}
              description={activeTab === 'system'
                ? t('ledger.noCashBankYetHint', { defaultValue: 'Cash in Hand, Bank Account, wages and taxes owed appear here automatically the first time money moves.' })
                : t('ledger.noAccountsYetHint', { defaultValue: 'Add your first ledger account to start tracking balances.' })}
              action={activeTab === 'system' ? undefined : (
                <Button onClick={() => setShowNewAccount(true)}>
                  <Plus className="w-4 h-4 mr-2" />{t('ledger.addFirstRecord', { defaultValue: 'Add First Record' })}
                </Button>
              )}
            />
          ) : searchIsEmpty && isCompanyAdmin ? (
            <div className="bg-card rounded-xl border border-border p-10 text-center space-y-3">
              <EyeOff className="w-8 h-8 mx-auto text-muted-foreground" />
              <p className="text-sm font-medium">{t('ledger.noVisibleAccountsMatch', { defaultValue: `No visible accounts match "${search}"`, search })}</p>
              <p className="text-xs text-muted-foreground">{t('ledger.mayBeHiddenHint', { defaultValue: 'This account may be hidden. Enter the exact name to search hidden accounts.' })}</p>
              <Button variant="outline" size="sm" className="gap-2" onClick={() => {
                setHiddenSearchName(search);
                setPwDialog({ mode: 'search' });
                setPwInput('');
              }}>
                <Lock className="w-3.5 h-3.5" /> {t('ledger.searchHiddenAccounts', { defaultValue: 'Search Hidden Accounts' })}
              </Button>
            </div>
          ) : activeTab === 'system' ? (
            <div className="space-y-5">
              {systemAccountGroups.map(group => (
                <div key={group.type}>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2 px-1">
                    {group.label} <span className="text-muted-foreground/60 font-normal normal-case">({group.accounts.length})</span>
                  </h3>
                  <DataTable
                    columns={systemAccountColumns}
                    data={group.accounts}
                    selectedId={selectedAccount?.id}
                    onRowClick={(row) => setSelectedAccount(row)}
                    onRowDoubleClick={(row) => setShowAccountDetail(row)}
                    onRowContextMenu={isAdmin ? handleRowContextMenu : undefined}
                  />
                </div>
              ))}
            </div>
          ) : (
            <DataTable
              columns={accountColumns}
              data={filteredAccounts}
              selectedId={selectedAccount?.id}
              onRowClick={(row) => setSelectedAccount(row)}
              onRowDoubleClick={(row) => setShowAccountDetail(row)}
              onRowContextMenu={isAdmin ? handleRowContextMenu : undefined}
              emptyMessage={t('ledger.noAccountsYetType', { defaultValue: `No ${activeTab} accounts yet. Click "New Account" to create one.`, type: activeTab })}
            />
          )}
        </TabsContent>
      </Tabs>

      {/* New Account Dialog */}
      <Dialog open={showNewAccount} onOpenChange={setShowNewAccount}>
        <DialogContent className="glass-dialog max-w-3xl overflow-hidden">
          <div className="h-1 bg-gradient-to-r from-slate-400 to-gray-500 -mx-6 -mt-6 mb-4" />
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-primary" />
              {t('ledger.newTypeAccount', { defaultValue: `New ${activeTab.charAt(0).toUpperCase() + activeTab.slice(1)} Account`, type: activeTab.charAt(0).toUpperCase() + activeTab.slice(1) })}
            </DialogTitle>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-6 mt-2">
            {/* LEFT column — Account Info */}
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, ease: 'easeOut' }}
              className="space-y-3"
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5" /> {t('ledger.accountInfo', { defaultValue: 'Account Info' })}
              </p>

              {/* Account Name */}
              <div>
                <Label className="text-xs font-medium">{t('ledger.accountNameRequired', { defaultValue: 'Account Name *' })}</Label>
                <div className="relative mt-1">
                  <BookOpen className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
                  <Input
                    className="pl-8 h-9 text-sm"
                    placeholder={t('ledger.partyOrAccountName', { defaultValue: 'Party or account name' })}
                    value={newAccount.account_name}
                    onChange={e => setNewAccount({ ...newAccount, account_name: e.target.value })}
                  />
                </div>
              </div>

              {/* Contact Person */}
              <div>
                <Label className="text-xs font-medium">{t('ledger.contactPerson', { defaultValue: 'Contact Person' })}</Label>
                <div className="relative mt-1">
                  <User className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
                  <Input
                    className="pl-8 h-9 text-sm"
                    placeholder={t('ledger.contactNameOptional', { defaultValue: 'Contact name (optional)' })}
                    value={newAccount.contact_name}
                    onChange={e => setNewAccount({ ...newAccount, contact_name: e.target.value })}
                  />
                </div>
              </div>

              {/* Phone */}
              <div>
                <Label className="text-xs font-medium">{t('ledger.phone', { defaultValue: 'Phone' })}</Label>
                <div className="relative mt-1">
                  <Phone className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
                  <Input
                    className="pl-8 h-9 text-sm"
                    placeholder={t('ledger.phoneNumberOptional', { defaultValue: 'Phone number (optional)' })}
                    value={newAccount.contact_phone}
                    onChange={e => setNewAccount({ ...newAccount, contact_phone: e.target.value })}
                  />
                </div>
              </div>
            </motion.div>

            {/* RIGHT column — Financial Details */}
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, ease: 'easeOut', delay: 0.06 }}
              className="space-y-3"
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
                <Wallet className="w-3.5 h-3.5" /> {t('ledger.financialDetails', { defaultValue: 'Financial Details' })}
              </p>

              {/* PAN/VAT — business companies only; schools don't deal in VAT-registered parties */}
              {!isSchool && (
                <div>
                  <Label className="text-xs font-medium">{t('ledger.panVatNo', { defaultValue: 'PAN / VAT No.' })}</Label>
                  <div className="relative mt-1">
                    <Hash className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
                    <Input
                      className="pl-8 h-9 text-sm"
                      placeholder={t('ledger.panVatPlaceholder', { defaultValue: 'e.g. 123456789 (optional)' })}
                      value={newAccount.pan_vat}
                      onChange={e => setNewAccount({ ...newAccount, pan_vat: e.target.value })}
                    />
                  </div>
                </div>
              )}

              {/* Address */}
              <div>
                <Label className="text-xs font-medium">{t('ledger.address', { defaultValue: 'Address' })}</Label>
                <div className="relative mt-1">
                  <MapPin className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
                  <Input
                    className="pl-8 h-9 text-sm"
                    placeholder={t('ledger.addressOptional', { defaultValue: 'Address (optional)' })}
                    value={newAccount.address}
                    onChange={e => setNewAccount({ ...newAccount, address: e.target.value })}
                  />
                </div>
              </div>

              {/* Account Type */}
              <div>
                <Label className="text-xs font-medium">{t('ledger.accountType', { defaultValue: 'Account Type' })}</Label>
                <div className="mt-1">
                  <select
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                    value={newAccount.account_type}
                    onChange={e => setNewAccount({ ...newAccount, account_type: e.target.value })}
                  >
                    <option value="purchase">{t('ledger.purchaseAccount', { defaultValue: 'Purchase Account' })}</option>
                    <option value="sales">{t('ledger.salesAccount', { defaultValue: 'Sales Account' })}</option>
                    <option value="expense">{t('ledger.expensesAccount', { defaultValue: 'Expenses Account' })}</option>
                  </select>
                </div>
              </div>

              {/* Fixed / Variable — expense accounts only */}
              {newAccount.account_type === 'expense' && (
                <div>
                  <Label className="text-xs font-medium">{t('ledger.costBehavior', { defaultValue: 'Fixed / Variable' })}</Label>
                  <select
                    className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                    value={newAccount.cost_behavior}
                    onChange={e => setNewAccount({ ...newAccount, cost_behavior: e.target.value })}
                  >
                    <option value="">{t('ledger.costBehaviorAuto', { defaultValue: 'Decide from the name' })}</option>
                    <option value="FIXED">{t('ledger.fixedHint', { defaultValue: 'Fixed — same every month (rent, salary…)' })}</option>
                    <option value="VARIABLE">{t('ledger.variableHint', { defaultValue: 'Variable — changes with sales (delivery, materials…)' })}</option>
                  </select>
                </div>
              )}

              {/* Notes */}
              <div>
                <Label className="text-xs font-medium flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5" /> {t('ledger.notes', { defaultValue: 'Notes' })}
                </Label>
                <Textarea
                  className="mt-1 text-sm"
                  placeholder={t('ledger.optionalNotesEllipsis', { defaultValue: 'Optional notes...' })}
                  value={newAccount.notes}
                  onChange={e => setNewAccount({ ...newAccount, notes: e.target.value })}
                  rows={2}
                />
              </div>
            </motion.div>
          </div>

          <DialogFooter className="mt-4">
            <Button variant="outline" onClick={() => setShowNewAccount(false)}>{t('ledger.cancel', { defaultValue: 'Cancel' })}</Button>
            <Button onClick={createAccount} disabled={!newAccount.account_name}>{t('ledger.createAccount', { defaultValue: 'Create Account' })}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Account Detail Floating Window */}
      {showAccountDetail && (
        <FloatingAccountDetail
          account={showAccountDetail}
          refreshKey={entriesVersion}
          onClose={() => { setShowAccountDetail(null); setShowNewEntry(false); }}
          showNewEntry={showNewEntry}
          setShowNewEntry={setShowNewEntry}
          newEntry={newEntry}
          setNewEntry={setNewEntry}
          createEntry={createEntry}
          allAccounts={allAccounts}
          // Only a hidden account (opened via search + password) shows a button —
          // the "Unhide" one. Hiding is the Space + double right-click gesture.
          onToggleHidden={isCompanyAdmin && (showAccountDetail.isHidden || showAccountDetail.is_hidden) ? () => {
            setPwDialog({ mode: 'hide', account: showAccountDetail });
            setPwInput('');
          } : undefined}
        />
      )}

      {/* Right-click context menu */}
      {contextMenu && (
        <div
          className="fixed z-[9999] bg-popover border border-border rounded-lg shadow-xl py-1 min-w-[180px] text-sm"
          style={{ top: contextMenu.y, left: contextMenu.x }}
          onClick={e => e.stopPropagation()}
        >
          <button
            className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-muted transition-colors text-left"
            onClick={() => {
              setShowAccountDetail(contextMenu.account);
              setContextMenu(null);
            }}
          >
            <Eye className="w-3.5 h-3.5 text-muted-foreground" /> {t('ledger.openAccount', { defaultValue: 'Open Account' })}
          </button>
        </div>
      )}

      {/* Password dialog — hide/search/delete hidden */}
      <Dialog open={!!pwDialog} onOpenChange={open => { if (!open) { setPwDialog(null); setPwInput(''); } }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-amber-500" />
              {pwDialog?.mode === 'hide' && (pwDialog?.account?.isHidden ? t('ledger.unhideAccount', { defaultValue: 'Unhide Account' }) : t('ledger.hideAccount', { defaultValue: 'Hide Account' }))}
              {pwDialog?.mode === 'search' && t('ledger.accessHiddenAccount', { defaultValue: 'Access Hidden Account' })}
              {pwDialog?.mode === 'deleteHidden' && t('ledger.deleteHiddenAccount', { defaultValue: 'Delete Hidden Account' })}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            {pwDialog?.mode === 'search' && (
              <div className="space-y-1.5">
                <Label className="text-xs">{t('ledger.accountName', { defaultValue: 'Account Name' })}</Label>
                <Input
                  value={hiddenSearchName}
                  onChange={e => setHiddenSearchName(e.target.value)}
                  placeholder={t('ledger.exactAccountNameEllipsis', { defaultValue: 'Exact account name...' })}
                  className="h-9 text-sm"
                />
              </div>
            )}
            {pwDialog?.mode === 'deleteHidden' && (
              <p className="text-sm text-destructive font-medium">
                {t('ledger.permanentlyDeleteConfirm', { defaultValue: `This will permanently delete "${pwDialog?.account?.account_name}". This cannot be undone.`, name: pwDialog?.account?.account_name })}
              </p>
            )}
            <div className="space-y-1.5">
              <Label className="text-xs">{t('ledger.adminPassword', { defaultValue: 'Admin Password' })}</Label>
              <Input
                type="password"
                value={pwInput}
                onChange={e => setPwInput(e.target.value)}
                placeholder={t('ledger.enterYourPasswordEllipsis', { defaultValue: 'Enter your password...' })}
                className="h-9 text-sm"
                onKeyDown={e => e.key === 'Enter' && handlePasswordSubmit()}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setPwDialog(null); setPwInput(''); }}>{t('ledger.cancel', { defaultValue: 'Cancel' })}</Button>
            <Button
              onClick={handlePasswordSubmit}
              disabled={!pwInput.trim() || pwLoading}
              variant={pwDialog?.mode === 'deleteHidden' ? 'destructive' : 'default'}
            >
              {pwLoading ? t('ledger.verifyingEllipsis', { defaultValue: 'Verifying…' }) : t('ledger.confirm', { defaultValue: 'Confirm' })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
