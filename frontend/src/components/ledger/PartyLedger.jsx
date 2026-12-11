import { useMemo, useRef, useState } from 'react';
import { printSection, useCompanyInfo } from '@/lib/printSection';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowDownUp, FileText, Printer, Search } from 'lucide-react';
import { adToBs } from '@easy-books/shared';
import { creditUse, partyTotals, sortParties } from '@/lib/partyLedger';
import { clientApi, reportsApi, vendorApi } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { capToToday, fiscalYearOfBs, fiscalYearOptions, fiscalYearPeriod, todayBs } from '@/lib/periods';
import PartyStatementDialog from '../shared/PartyStatementDialog';
import AccountStatementDialog from './AccountStatementDialog';

const npr = (v) => `NPR ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const TAB_KEY = 'ledger.partyTab';
const TABS = ['purchase', 'sales', 'expenses', 'summary'];
const readTab = () => { try { const v = localStorage.getItem(TAB_KEY); return TABS.includes(v) ? v : 'purchase'; } catch { return 'purchase'; } };

// The ledger by account:
//   Purchase Account — every vendor (what we owe); Sales Account — every
//   client (what they owe us); a name or Statement opens its year-by-year
//   statement. Expenses Account — each expense account's total for the
//   fiscal year; a name opens its entries. Ledger Summary — every party's
//   opening, sales / purchases, received / paid and what is still owed.
export default function PartyLedger() {
  const { t } = useTranslation();
  const [tab, setTabState] = useState(readTab);
  const setTab = (v) => { setTabState(v); try { localStorage.setItem(TAB_KEY, v); } catch { /* private mode */ } };
  const [fy, setFy] = useState(fiscalYearOfBs(todayBs()));
  const period = useMemo(() => ({ ...capToToday(fiscalYearPeriod(fy)), fy, label: `${t('statement.fiscalYear', { defaultValue: 'Fiscal year' })} ${fy}` }), [fy, t]);

  const tabs = [
    ['purchase', t('ledger.purchaseAccount', { defaultValue: 'Purchase Account' })],
    ['sales', t('ledger.salesAccount', { defaultValue: 'Sales Account' })],
    ['expenses', t('ledger.expensesAccount', { defaultValue: 'Expenses Account' })],
    ['summary', t('ledger.summaryTab', { defaultValue: 'Ledger Summary' })],
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex flex-wrap rounded-lg border bg-muted/40 p-0.5" role="tablist">
          {tabs.map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${tab === key ? 'bg-background shadow-sm text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
            >
              {label}
            </button>
          ))}
        </div>
        {(tab === 'expenses' || tab === 'summary') && (
          <div className="ml-auto flex items-center gap-2">
            <span className="text-xs text-muted-foreground">{t('statement.fiscalYear', { defaultValue: 'Fiscal year' })}</span>
            <Select value={fy} onValueChange={setFy}>
              <SelectTrigger className="h-9 w-32 text-sm" aria-label={t('statement.fiscalYear', { defaultValue: 'Fiscal year' })}><SelectValue /></SelectTrigger>
              <SelectContent>{fiscalYearOptions().map((y) => <SelectItem key={y} value={y}>{y}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}
      </div>

      {tab === 'purchase' && <PartyList kind="vendor" />}
      {tab === 'sales' && <PartyList kind="client" />}
      {tab === 'expenses' && <ExpenseAccounts period={period} />}
      {tab === 'summary' && <LedgerSummary period={period} />}
    </div>
  );
}

function useParties(kind) {
  return useQuery({
    queryKey: [kind === 'vendor' ? 'vendors' : 'clients', 'ledger'],
    queryFn: () => (kind === 'vendor' ? vendorApi : clientApi).list().then((r) => r.data),
  });
}

// Every vendor (Purchase Account) or client (Sales Account): opening, what was
// billed, paid / received, returns, the balance (with the credit limit used),
// what is overdue and the last payment. Sort by name, balance or overdue.
function PartyList({ kind }) {
  const { t } = useTranslation();
  const isVendor = kind === 'vendor';
  const { data, isLoading } = useParties(kind);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('name');
  const [statementFor, setStatementFor] = useState(null);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortParties((data || []).filter((p) => !q || [p.name, p.phone, p.panVat, p.contactPerson].some((v) => v?.toLowerCase().includes(q))), sortBy);
  }, [data, search, sortBy]);
  const totals = partyTotals(data || []);
  const owedClass = isVendor ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400';
  const money = (v) => (Number(v || 0) ? npr(v) : '—');
  const num = 'px-3 py-2 text-right font-mono whitespace-nowrap';
  const COLS = 10;

  const sortHead = (key, label, align = 'text-right') => (
    <th className={`px-3 py-2 font-medium ${align}`} aria-sort={sortBy === key ? 'descending' : 'none'}>
      <button type="button" onClick={() => setSortBy(sortBy === key ? 'name' : key)} className={`inline-flex items-center gap-1 hover:text-foreground ${sortBy === key ? 'text-foreground' : ''}`} title={t('ledger.sortBy', { defaultValue: 'Sort by this' })}>
        {label} <ArrowDownUp className="h-3 w-3" />
      </button>
    </th>
  );
  const card = (label, value, cls, note) => (
    <div className="rounded-xl border bg-card px-4 py-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`text-lg font-semibold font-mono ${cls}`}>{npr(value)}</p>
      {note && <p className="text-[11px] text-muted-foreground">{note}</p>}
    </div>
  );
  const nameTip = (p) => [
    p.contactPerson && `${t('ledger.contactPerson', { defaultValue: 'Contact person' })}: ${p.contactPerson}`,
    p.panVat && `${t('ledger.pan', { defaultValue: 'PAN / VAT' })}: ${p.panVat}`,
  ].filter(Boolean).join('\n') || undefined;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        {card(isVendor ? t('ledger.weOweVendors', { defaultValue: 'We owe vendors' }) : t('ledger.clientsOweUs', { defaultValue: 'Clients owe us' }), totals.due, owedClass)}
        {card(t('ledger.overdue', { defaultValue: 'Overdue' }), totals.overdue, totals.overdue > 0 ? 'text-red-600 dark:text-red-400' : 'text-muted-foreground',
          totals.overdueCount ? t(isVendor ? 'ledger.overdueVendors' : 'ledger.overdueClients', { count: totals.overdueCount, defaultValue: isVendor ? '{{count}} vendor(s) past due' : '{{count}} client(s) past due' }) : null)}
        {card(isVendor ? t('ledger.paidThisMonth', { defaultValue: 'Paid this month' }) : t('ledger.receivedThisMonth', { defaultValue: 'Received this month' }), totals.paidThisMonth, 'text-foreground')}
        <div className="relative ml-auto w-full sm:w-64">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="h-9 pl-8 text-sm" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('ledger.searchParty', { defaultValue: 'Search name, phone, PAN' })} />
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-xs text-muted-foreground">
            <tr>
              {sortHead('name', isVendor ? t('ledger.vendor', { defaultValue: 'Vendor' }) : t('ledger.client', { defaultValue: 'Client' }), 'text-left')}
              <th className="px-3 py-2 text-left font-medium">{t('ledger.phone', { defaultValue: 'Phone' })}</th>
              <th className="px-3 py-2 text-right font-medium">{t('ledger.colOpeningShort', { defaultValue: 'Opening' })}</th>
              <th className="px-3 py-2 text-right font-medium">{isVendor ? t('ledger.colPurchases', { defaultValue: 'Purchases' }) : t('ledger.colSales', { defaultValue: 'Sales' })}</th>
              <th className="px-3 py-2 text-right font-medium">{isVendor ? t('ledger.colPaid', { defaultValue: 'Paid' }) : t('ledger.colReceived', { defaultValue: 'Received' })}</th>
              <th className="px-3 py-2 text-right font-medium">{t('ledger.colReturns', { defaultValue: 'Returns' })}</th>
              {sortHead('balance', t('ledger.balance', { defaultValue: 'Balance' }))}
              {sortHead('overdue', t('ledger.overdue', { defaultValue: 'Overdue' }))}
              <th className="px-3 py-2 text-left font-medium whitespace-nowrap">{t('ledger.lastPayment', { defaultValue: 'Last payment' })}</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {isLoading ? (
              <tr><td colSpan={COLS} className="px-3 py-10 text-center text-muted-foreground">{t('statement.loading', { defaultValue: 'Loading…' })}</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={COLS} className="px-3 py-10 text-center text-muted-foreground">
                {search ? t('ledger.noPartyMatch', { defaultValue: 'No vendor or client matches.' })
                  : isVendor ? t('ledger.noVendors', { defaultValue: 'No vendors yet. Add them in Vendors, or from a purchase bill.' })
                    : t('ledger.noClients', { defaultValue: 'No clients yet. Add them in Clients, or from a sales bill.' })}
              </td></tr>
            ) : rows.map((p) => {
              const b = p.balance || {};
              const due = Number(b.due || 0);
              const overdue = Number(b.overdue || 0);
              const credit = creditUse(p);
              return (
                <tr key={p.id} className="hover:bg-muted/40">
                  <td className="px-3 py-2">
                    <button type="button" title={nameTip(p)} className="font-medium text-primary hover:underline text-left" onClick={() => setStatementFor(p)}>{p.name}</button>
                    {p.contactPerson && <span className="block text-[11px] text-muted-foreground">{p.contactPerson}</span>}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">{p.phone || '—'}</td>
                  <td className={num}>{money(b.openingBalance)}</td>
                  <td className={num}>{money(b.billed)}</td>
                  <td className={num}>{money(b.paid)}</td>
                  <td className={num}>{money(b.returns)}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <span className={`font-mono font-semibold ${due > 0 ? owedClass : 'text-muted-foreground'}`}>{npr(due)}</span>
                    {due > 0 && <span className="block text-[11px] text-muted-foreground">{isVendor ? t('statement.weOwe', { defaultValue: 'We owe' }) : t('statement.owesUs', { defaultValue: 'Owes us' })}</span>}
                    {credit && (
                      <span className={`block text-[11px] ${credit.over ? 'font-medium text-red-600 dark:text-red-400' : 'text-muted-foreground'}`}>
                        {t('ledger.creditUsed', { percent: credit.percent, limit: npr(credit.limit), defaultValue: '{{percent}}% of {{limit}} limit' })}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {overdue > 0 ? (
                      <>
                        <span className="font-mono font-semibold text-red-600 dark:text-red-400">{npr(overdue)}</span>
                        <span className="block text-[11px] text-red-600/80 dark:text-red-400/80">{t('ledger.daysLate', { count: b.overdueDays, defaultValue_one: '{{count}} day late', defaultValue: '{{count}} days late' })}</span>
                      </>
                    ) : <span className="text-muted-foreground">—</span>}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">
                    {b.lastPaymentDate ? (
                      <>
                        {adToBs(new Date(`${b.lastPaymentDate}T12:00:00Z`))}
                        <span className="block text-[11px]">{b.lastPaymentDate}</span>
                      </>
                    ) : t('ledger.neverPaid', { defaultValue: 'None yet' })}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Button size="sm" variant="outline" className="h-7 gap-1" onClick={() => setStatementFor(p)}>
                      <FileText className="h-3.5 w-3.5" /> {t('ledger.statement', { defaultValue: 'Statement' })}
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        {t('ledger.partyHint', { defaultValue: 'Balance = Opening + {{billed}} − {{paid}} − Returns. Overdue = still owed on bills past their due date. Click Balance or Overdue to sort; hover a name for PAN and contact person.', billed: isVendor ? t('ledger.colPurchases', { defaultValue: 'Purchases' }) : t('ledger.colSales', { defaultValue: 'Sales' }), paid: isVendor ? t('ledger.colPaid', { defaultValue: 'Paid' }) : t('ledger.colReceived', { defaultValue: 'Received' }) })}
      </p>

      <PartyStatementDialog kind={kind} party={statementFor} open={!!statementFor} onOpenChange={(o) => { if (!o) setStatementFor(null); }} />
    </>
  );
}

function useProfitAndLoss(period) {
  return useQuery({
    queryKey: ['profit-and-loss', period.from, period.to],
    queryFn: () => reportsApi.profitAndLoss(period.from, period.to).then((r) => r.data),
    enabled: period.from <= period.to,
  });
}

// Each expense account's total for the fiscal year (the P&L's expenses).
function ExpenseAccounts({ period }) {
  const { t } = useTranslation();
  const { data, isLoading } = useProfitAndLoss(period);
  const [open, setOpen] = useState(null);
  const rows = data?.expenses || [];

  return (
    <>
      <div className="rounded-xl border bg-card px-4 py-3 w-fit">
        <p className="text-xs text-muted-foreground">{t('ledger.totalExpenses', { defaultValue: 'Total expenses' })} · {period.label}</p>
        <p className="text-lg font-semibold font-mono text-red-600 dark:text-red-400">{npr(data?.totalExpenses)}</p>
      </div>
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-medium">{t('ledger.expenseAccount', { defaultValue: 'Expense account' })}</th>
              <th className="px-3 py-2 text-right font-medium">{t('ledger.spentThisYear', { defaultValue: 'Spent this year' })}</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {isLoading ? (
              <tr><td colSpan={3} className="px-3 py-10 text-center text-muted-foreground">{t('statement.loading', { defaultValue: 'Loading…' })}</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={3} className="px-3 py-10 text-center text-muted-foreground">{t('ledger.noExpensesYear', { defaultValue: 'No expenses in this fiscal year. Record them in Transactions → Expense.' })}</td></tr>
            ) : rows.map((r) => (
              <tr key={r.accountId} className="hover:bg-muted/40">
                <td className="px-3 py-2">
                  <button type="button" className="font-medium text-primary hover:underline text-left" onClick={() => setOpen(r)}>{r.name}</button>
                </td>
                <td className="px-3 py-2 text-right font-mono font-semibold">{npr(r.amount)}</td>
                <td className="px-3 py-2 text-right">
                  <Button size="sm" variant="outline" className="h-7 gap-1" onClick={() => setOpen(r)}>
                    <FileText className="h-3.5 w-3.5" /> {t('ledger.statement', { defaultValue: 'Statement' })}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <AccountStatementDialog account={open} period={period} open={!!open} onOpenChange={(o) => { if (!o) setOpen(null); }} />
    </>
  );
}

// The year party by party, like a hand-kept summary sheet:
//   Opening | Sales: Sales, Received, Receivable | Purchase: Purchase, Paid, Payable
// Receivable = Opening + Sales − Received; Payable = Opening + Purchase − Paid.
// A name opens that party's statement for the same year.
function LedgerSummary({ period }) {
  const { t } = useTranslation();
  const [statementFor, setStatementFor] = useState(null); // { kind, party }
  const [expenseFor, setExpenseFor] = useState(null); // an expense account row
  const tableRef = useRef(null);
  const company = useCompanyInfo();
  // Expense accounts: what each cost in the year (the P&L's expenses).
  const pl = useProfitAndLoss(period);
  const { data, isLoading } = useQuery({
    queryKey: ['ledger-summary', period.from, period.to],
    queryFn: () => reportsApi.ledgerSummary(period.from, period.to).then((r) => r.data),
    enabled: period.from <= period.to,
  });
  const cell = (v) => (v ? Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');
  const num = 'px-3 py-2 text-right font-mono whitespace-nowrap';

  if (isLoading || pl.isLoading) return <div className="py-10 text-center text-sm text-muted-foreground">{t('statement.loading', { defaultValue: 'Loading…' })}</div>;
  const rows = data?.rows || [];
  const c = data?.totals?.clients || {};
  const v = data?.totals?.vendors || {};
  const expenses = pl.data?.expenses || [];
  const anything = rows.length + expenses.length > 0;

  return (
    <>
      <div className="flex justify-end">
        <Button
          size="sm"
          variant="outline"
          className="gap-1.5"
          disabled={!anything}
          onClick={() => printSection({ company, element: tableRef.current, title: t('ledger.summaryTab', { defaultValue: 'Ledger Summary' }), subtitle: period.label })}
        >
          <Printer className="h-4 w-4" /> {t('statement.print', { defaultValue: 'Print / PDF' })}
        </Button>
      </div>
      <div ref={tableRef} className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-xs text-muted-foreground">
            <tr>
              <th rowSpan={2} className="px-3 py-2 text-left font-medium align-bottom">{t('ledger.colSn', { defaultValue: 'SN' })}</th>
              <th rowSpan={2} className="px-3 py-2 text-left font-medium align-bottom">{t('ledger.colPartyName', { defaultValue: 'Party name' })}</th>
              <th rowSpan={2} className="px-3 py-2 text-right font-medium align-bottom">{t('ledger.colOpening', { defaultValue: 'Opening balance' })}</th>
              <th colSpan={3} className="px-3 py-1.5 text-center font-semibold border-l text-emerald-700 dark:text-emerald-400">{t('ledger.groupSales', { defaultValue: 'Sales' })}</th>
              <th colSpan={3} className="px-3 py-1.5 text-center font-semibold border-l text-amber-700 dark:text-amber-400">{t('ledger.groupPurchase', { defaultValue: 'Purchase' })}</th>
              <th rowSpan={2} className="px-3 py-2 text-right font-semibold border-l align-bottom text-red-700 dark:text-red-400">{t('ledger.colExpenses', { defaultValue: 'Expenses' })}</th>
            </tr>
            <tr>
              <th className="px-3 py-1.5 text-right font-medium border-l">{t('ledger.colSales', { defaultValue: 'Sales' })}</th>
              <th className="px-3 py-1.5 text-right font-medium">{t('ledger.colReceived', { defaultValue: 'Received' })}</th>
              <th className="px-3 py-1.5 text-right font-medium">{t('ledger.colReceivable', { defaultValue: 'Receivable' })}</th>
              <th className="px-3 py-1.5 text-right font-medium border-l">{t('ledger.colPurchase', { defaultValue: 'Purchase' })}</th>
              <th className="px-3 py-1.5 text-right font-medium">{t('ledger.colPaid', { defaultValue: 'Paid' })}</th>
              <th className="px-3 py-1.5 text-right font-medium">{t('ledger.colPayable', { defaultValue: 'Payable' })}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {!anything ? (
              <tr><td colSpan={10} className="px-3 py-10 text-center text-muted-foreground">{t('ledger.noSummaryYear2', { defaultValue: 'No sales, purchases or expenses in this fiscal year.' })}</td></tr>
            ) : rows.map((r, i) => {
              const isClient = r.kind === 'CLIENT';
              return (
                <tr key={`${r.kind}-${r.id}`} className="hover:bg-muted/40">
                  <td className="px-3 py-2 text-muted-foreground">{i + 1}</td>
                  <td className="px-3 py-2">
                    <button type="button" className="font-medium text-primary hover:underline text-left" onClick={() => setStatementFor({ kind: isClient ? 'client' : 'vendor', party: { id: r.id, name: r.name } })}>{r.name}</button>
                    <span className="ml-2 text-[11px] text-muted-foreground">{isClient ? t('ledger.client', { defaultValue: 'Client' }) : t('ledger.vendor', { defaultValue: 'Vendor' })}</span>
                  </td>
                  <td className={num}>{cell(r.opening)}</td>
                  <td className={`${num} border-l`}>{isClient ? cell(r.billed) : ''}</td>
                  <td className={num}>{isClient ? cell(r.settled) : ''}</td>
                  <td className={`${num} font-semibold`}>{isClient ? cell(r.closing) : ''}</td>
                  <td className={`${num} border-l`}>{isClient ? '' : cell(r.billed)}</td>
                  <td className={num}>{isClient ? '' : cell(r.settled)}</td>
                  <td className={`${num} font-semibold`}>{isClient ? '' : cell(r.closing)}</td>
                  <td className={`${num} border-l`} />
                </tr>
              );
            })}
            {expenses.map((x, i) => (
              <tr key={`expense-${x.accountId}`} className="hover:bg-muted/40">
                <td className="px-3 py-2 text-muted-foreground">{rows.length + i + 1}</td>
                <td className="px-3 py-2">
                  <button type="button" className="font-medium text-primary hover:underline text-left" onClick={() => setExpenseFor(x)}>{x.name}</button>
                  <span className="ml-2 text-[11px] text-muted-foreground">{t('ledger.expenseKind', { defaultValue: 'Expense' })}</span>
                </td>
                <td className={num} />
                <td className={`${num} border-l`} /><td className={num} /><td className={num} />
                <td className={`${num} border-l`} /><td className={num} /><td className={num} />
                <td className={`${num} border-l font-semibold`}>{cell(x.amount)}</td>
              </tr>
            ))}
          </tbody>
          {anything && (
            <tfoot className="bg-muted/40 font-semibold">
              <tr>
                <td className="px-3 py-2" colSpan={2}>{t('ledger.total', { defaultValue: 'Total' })}</td>
                <td className={num}>{cell(round2(Number(c.opening || 0) + Number(v.opening || 0)))}</td>
                <td className={`${num} border-l`}>{cell(c.sales)}</td>
                <td className={num}>{cell(c.received)}</td>
                <td className={`${num} text-emerald-700 dark:text-emerald-400`}>{cell(c.receivable)}</td>
                <td className={`${num} border-l`}>{cell(v.purchases)}</td>
                <td className={num}>{cell(v.paid)}</td>
                <td className={`${num} text-amber-700 dark:text-amber-400`}>{cell(v.payable)}</td>
                <td className={`${num} border-l text-red-700 dark:text-red-400`}>{cell(pl.data?.totalExpenses)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        {t('ledger.summaryHint2', { defaultValue: 'Opening = owed on the first day of the year. Receivable = Opening + Sales − Received; Payable = Opening + Purchase − Paid. Returns and TDS kept back count as received / paid. Expenses = what each expense account cost this year. Click a name for its statement.' })}
      </p>
      <PartyStatementDialog kind={statementFor?.kind} party={statementFor?.party} fiscalYear={period.fy} open={!!statementFor} onOpenChange={(o) => { if (!o) setStatementFor(null); }} />
      <AccountStatementDialog account={expenseFor} period={period} open={!!expenseFor} onOpenChange={(o) => { if (!o) setExpenseFor(null); }} />
    </>
  );
}

const round2 = (x) => Math.round(x * 100) / 100;
