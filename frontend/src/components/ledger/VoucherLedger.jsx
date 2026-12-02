import { Fragment, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search, ChevronRight, ChevronDown } from 'lucide-react';
import { adToBs } from '@easy-books/shared';
import { ledgerApi } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { apiErrorMessage } from '@/lib/bills';
import { paymentMethodLabel } from '../shared/PayNowSection';

const fmt = (v) => Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const npr = (v) => `NPR ${fmt(v)}`;
const PAGE_SIZE = 50;
const MONTHS = ['Baishakh', 'Jestha', 'Ashadh', 'Shrawan', 'Bhadra', 'Ashwin', 'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra'];
const STATUS_STYLE = {
  PAID: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
  PARTIAL: 'bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300',
  UNPAID: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
  OVERDUE: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
  CANCELLED: 'bg-muted text-muted-foreground',
};

// The Ledger as bills: Purchase / Sales list one row per bill, Expenses one
// row per expense, Cash & Bank is the cash book. Clicking a row opens its
// Dr/Cr lines (and a bill's payments). Totals of the accounts sit on top.
export default function VoucherLedger() {
  const { t } = useTranslation();
  const [kind, setKind] = useState('PURCHASE');
  const [month, setMonth] = useState(''); // '' = all months
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null); // row id whose lines are shown

  useEffect(() => { setPage(1); setOpen(null); }, [kind, month, q, status]);
  useEffect(() => {
    let live = true;
    setError('');
    const timer = setTimeout(() => {
      ledgerApi.vouchers.list({
        kind, page, pageSize: PAGE_SIZE,
        ...(month ? { month } : {}), ...(q.trim() ? { q: q.trim() } : {}),
        ...(status !== 'ALL' && (kind === 'PURCHASE' || kind === 'SALES') ? { status } : {}),
      })
        .then((res) => { if (live) setData(res.data); })
        .catch((err) => { if (live) setError(apiErrorMessage(err, t('ledger.loadFailed', { defaultValue: 'Could not load the ledger' }))); });
    }, q ? 300 : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [kind, month, q, status, page]);

  const isBills = kind === 'PURCHASE' || kind === 'SALES';
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  const thisYear = Number(adToBs(new Date()).slice(0, 4));
  const monthOptions = [thisYear, thisYear - 1].flatMap((y) => MONTHS.map((m, i) => ({ value: `${y}-${String(i + 1).padStart(2, '0')}`, label: `${t(`tds.month${String(i + 1).padStart(2, '0')}`, { defaultValue: m })} ${y}` })).reverse());

  return (
    <div className="space-y-4">
      <Tabs value={kind} onValueChange={setKind}>
        <TabsList className="max-w-full overflow-x-auto justify-start">
          <TabsTrigger value="PURCHASE">{t('ledger.tabPurchases', { defaultValue: 'Purchases' })}</TabsTrigger>
          <TabsTrigger value="SALES">{t('ledger.tabSales', { defaultValue: 'Sales' })}</TabsTrigger>
          <TabsTrigger value="EXPENSE">{t('ledger.tabExpenses', { defaultValue: 'Expenses' })}</TabsTrigger>
          <TabsTrigger value="CASH">{t('ledger.tabCashBank', { defaultValue: 'Cash & Bank' })}</TabsTrigger>
        </TabsList>
      </Tabs>

      {data && <Summary kind={data.kind} summary={data.summary} />}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input className="h-9 pl-8 text-sm" value={q} onChange={(e) => setQ(e.target.value)}
            placeholder={kind === 'PURCHASE' ? t('ledger.searchPurchases', { defaultValue: 'Vendor, bill no.…' })
              : kind === 'SALES' ? t('ledger.searchSales', { defaultValue: 'Client, invoice no.…' })
                : t('ledger.searchEntries', { defaultValue: 'Search party or description…' })} />
        </div>
        <Select value={month || 'ALL'} onValueChange={(v) => setMonth(v === 'ALL' ? '' : v)}>
          <SelectTrigger className="h-9 w-44 text-sm"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">{t('ledger.allMonths', { defaultValue: 'All months' })}</SelectItem>
            {monthOptions.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
          </SelectContent>
        </Select>
        {isBills && (
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="h-9 w-40 text-sm"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">{t('ledger.allStatuses', { defaultValue: 'All' })}</SelectItem>
              <SelectItem value="UNPAID">{t('bills.statusPENDING', { defaultValue: 'Unpaid' })}</SelectItem>
              <SelectItem value="PARTIAL">{t('bills.statusPARTIAL', { defaultValue: 'Partially paid' })}</SelectItem>
              <SelectItem value="PAID">{t('bills.statusPAID', { defaultValue: 'Paid' })}</SelectItem>
              <SelectItem value="OVERDUE">{t('ledger.statusOverdue', { defaultValue: 'Overdue' })}</SelectItem>
            </SelectContent>
          </Select>
        )}
      </div>

      {error ? (
        <p className="py-8 text-center text-sm text-destructive">{error}</p>
      ) : !data ? (
        <p className="py-8 text-center text-sm text-muted-foreground">{t('ledger.loading', { defaultValue: 'Loading…' })}</p>
      ) : (
        <div className="rounded-xl border bg-card overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="w-8" />
                {headers(t, kind).map((h, i) => <th key={i} className={cn('py-2.5 pr-3 font-medium', h.right && 'text-right')}>{h.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {data.rows.length === 0 && (
                <tr><td colSpan={12} className="py-10 text-center text-muted-foreground">{t('ledger.nothingHere', { defaultValue: 'Nothing here for these filters.' })}</td></tr>
              )}
              {data.rows.map((r) => (
                <Fragment key={r.id}>
                  <tr className={cn('border-b cursor-pointer hover:bg-muted/40', open === r.id && 'bg-muted/40')} onClick={() => setOpen(open === r.id ? null : r.id)}>
                    <td className="pl-3 text-muted-foreground">{open === r.id ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</td>
                    {cells(t, kind, r).map((c, i) => <td key={i} className={cn('py-2.5 pr-3', c.right && 'text-right font-mono')}>{c.value}</td>)}
                  </tr>
                  {open === r.id && r.refType && (
                    <tr className="border-b bg-muted/20"><td colSpan={12} className="px-4 py-3"><VoucherLines refType={r.refType} refId={r.refId} /></td></tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
          <span>{t('ledger.countOf', { count: data.total, defaultValue: '{{count}} in all' })}</span>
          <Button variant="outline" size="sm" className="h-7" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>{t('ledger.newer', { defaultValue: 'Newer' })}</Button>
          <span>{t('ledger.pageOf', { page, pages, defaultValue: 'Page {{page}} of {{pages}}' })}</span>
          <Button variant="outline" size="sm" className="h-7" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>{t('ledger.older', { defaultValue: 'Older' })}</Button>
        </div>
      )}
    </div>
  );
}

function Summary({ kind, summary }) {
  const { t } = useTranslation();
  const items = {
    PURCHASE: [
      [t('ledger.sumPurchases', { defaultValue: 'Total purchases (cost)' }), summary.purchases, 'Purchase Expenses'],
      [t('ledger.sumVatToClaim', { defaultValue: 'VAT to claim back' }), summary.vatToClaim, 'VAT Receivable'],
      [t('ledger.sumToPay', { defaultValue: 'Still to pay vendors' }), summary.toPay, 'Accounts Payable'],
      [t('ledger.sumTdsToDeposit', { defaultValue: 'TDS to deposit' }), summary.tdsToDeposit, 'TDS Payable'],
    ],
    SALES: [
      [t('ledger.sumSales', { defaultValue: 'Total sales' }), summary.sales, 'Sales Revenue'],
      [t('ledger.sumVatToPay', { defaultValue: 'VAT to pay the government' }), summary.vatToPay, 'VAT Payable'],
      [t('ledger.sumToCollect', { defaultValue: 'Still to collect from clients' }), summary.toCollect, 'Accounts Receivable'],
    ],
    EXPENSE: [[t('ledger.sumExpenses', { defaultValue: 'Total expenses' }), summary.expenses, null]],
    CASH: [
      [t('ledger.sumCash', { defaultValue: 'Cash in hand' }), summary.cash, 'Cash in Hand'],
      [t('ledger.sumBank', { defaultValue: 'Bank' }), summary.bank, 'Bank Account'],
      [t('ledger.sumWallet', { defaultValue: 'Digital wallet' }), summary.wallet, 'Digital Wallet'],
    ],
  }[kind] || [];
  return (
    <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
      {items.map(([label, value, account]) => (
        <div key={label} className="rounded-xl border bg-card px-3 py-2.5">
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className={cn('font-mono text-base font-semibold', value < 0 && 'text-red-600 dark:text-red-400')}>{npr(value)}</p>
          {account && <p className="text-[10px] text-muted-foreground">{account}</p>}
        </div>
      ))}
    </div>
  );
}

const statusLabel = (t, s) => ({
  PAID: t('bills.statusPAID', { defaultValue: 'Paid' }),
  PARTIAL: t('bills.statusPARTIAL', { defaultValue: 'Partially paid' }),
  UNPAID: t('bills.statusPENDING', { defaultValue: 'Unpaid' }),
  OVERDUE: t('ledger.statusOverdue', { defaultValue: 'Overdue' }),
  CANCELLED: t('bills.statusCANCELLED', { defaultValue: 'Cancelled' }),
}[s] || s);

function headers(t, kind) {
  const date = { label: t('ledger.colDate', { defaultValue: 'Date' }) };
  if (kind === 'PURCHASE' || kind === 'SALES') {
    return [
      date,
      { label: kind === 'PURCHASE' ? t('ledger.colBill', { defaultValue: 'Bill' }) : t('ledger.colInvoice', { defaultValue: 'Invoice' }) },
      { label: kind === 'PURCHASE' ? t('ledger.vendor', { defaultValue: 'Vendor' }) : t('ledger.client', { defaultValue: 'Client' }) },
      { label: t('ledger.colAmountExVat', { defaultValue: 'Amount (excl. VAT)' }), right: true },
      { label: t('ledger.colVat', { defaultValue: 'VAT' }), right: true },
      { label: t('ledger.colTds', { defaultValue: 'TDS' }), right: true },
      { label: t('ledger.colTotal', { defaultValue: 'Total' }), right: true },
      // Taken off by credit / debit notes.
      { label: t('ledger.colReturned', { defaultValue: 'Returned' }), right: true },
      { label: t('ledger.colPaid', { defaultValue: 'Paid' }), right: true },
      { label: t('ledger.colDue', { defaultValue: 'Due' }), right: true },
      { label: t('ledger.colStatus', { defaultValue: 'Status' }) },
    ];
  }
  if (kind === 'EXPENSE') {
    return [date, { label: t('ledger.colExpense', { defaultValue: 'Expense' }) }, { label: t('ledger.colParty', { defaultValue: 'Party' }) }, { label: t('ledger.colDescription', { defaultValue: 'Description' }) }, { label: t('ledger.colAmount', { defaultValue: 'Amount' }), right: true }];
  }
  return [
    date,
    { label: t('ledger.colAccount', { defaultValue: 'Cash / Bank' }) },
    { label: t('ledger.colParty', { defaultValue: 'Party' }) },
    { label: t('ledger.colDescription', { defaultValue: 'Description' }) },
    { label: t('ledger.colIn', { defaultValue: 'In' }), right: true },
    { label: t('ledger.colOut', { defaultValue: 'Out' }), right: true },
    { label: t('ledger.colBalance', { defaultValue: 'Balance' }), right: true },
  ];
}

function cells(t, kind, r) {
  const date = { value: <span className="text-xs">{r.dateBs}<span className="block text-muted-foreground">{new Date(r.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span></span> };
  const dash = <span className="text-muted-foreground">—</span>;
  if (kind === 'PURCHASE' || kind === 'SALES') {
    return [
      date,
      { value: <span className="text-xs">{r.number}{r.vendorBillNumber && <span className="block text-muted-foreground">{t('purchase.vendorBillShort', { no: r.vendorBillNumber, defaultValue: 'Vendor bill {{no}}' })}</span>}</span> },
      { value: <span className="font-medium">{r.party}</span> },
      { value: fmt(r.amount), right: true },
      { value: r.vat ? fmt(r.vat) : dash, right: true },
      { value: r.tds ? fmt(r.tds) : dash, right: true },
      { value: <span className="font-semibold">{fmt(r.total)}</span>, right: true },
      { value: r.returned ? fmt(r.returned) : dash, right: true },
      { value: fmt(r.paid), right: true },
      { value: <span className={r.due > 0 ? 'font-semibold text-amber-600 dark:text-amber-400' : 'text-muted-foreground'}>{fmt(r.due)}</span>, right: true },
      { value: <span className={cn('rounded px-2 py-0.5 text-[11px] font-medium', STATUS_STYLE[r.status])}>{statusLabel(t, r.status)}</span> },
    ];
  }
  if (kind === 'EXPENSE') {
    return [date, { value: <span className="font-medium">{r.account}</span> }, { value: r.party || dash }, { value: <span className="text-xs">{r.description}</span> }, { value: fmt(r.amount), right: true }];
  }
  return [
    date,
    { value: r.account },
    { value: r.party || dash },
    { value: <span className="text-xs">{r.description}</span> },
    { value: r.in ? <span className="text-emerald-600 dark:text-emerald-400">{fmt(r.in)}</span> : dash, right: true },
    { value: r.out ? <span className="text-red-600 dark:text-red-400">{fmt(r.out)}</span> : dash, right: true },
    { value: fmt(r.balance), right: true },
  ];
}

// The voucher's Dr/Cr lines, and for a bill each payment's lines.
function VoucherLines({ refType, refId }) {
  const { t } = useTranslation();
  const [v, setV] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    ledgerApi.vouchers.detail(refType, refId)
      .then((res) => setV(res.data))
      .catch((err) => setError(apiErrorMessage(err, t('ledger.voucherFailed', { defaultValue: 'Could not load the entries' }))));
  }, [refType, refId]);
  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!v) return <p className="text-sm text-muted-foreground">{t('ledger.loading', { defaultValue: 'Loading…' })}</p>;
  return (
    <div className="space-y-3 max-w-2xl">
      <LinesTable lines={v.lines} totals={v.totals} />
      {v.payments.map((p) => (
        <div key={p.id} className="space-y-1">
          <p className="text-xs font-semibold text-muted-foreground">
            {t('ledger.paymentLine', { date: p.dateBs, method: paymentMethodLabel(t, p.method), amount: npr(p.amount), defaultValue: 'Payment {{date}} · {{method}} · {{amount}}' })}
            {p.tds > 0 && ` · ${t('ledger.tdsKeptBack', { tds: npr(p.tds), defaultValue: 'TDS kept back {{tds}}' })}`}
          </p>
          <LinesTable lines={p.lines} />
          {p.voided && (
            <>
              <p className="text-xs font-semibold text-destructive">
                {p.voided.reason === 'CANCELLED'
                  ? t('ledger.paymentCancelled', { date: p.voided.dateBs, defaultValue: 'Cheque cancelled {{date}} — payment reversed' })
                  : t('ledger.paymentBounced', { date: p.voided.dateBs, defaultValue: 'Cheque bounced {{date}} — payment reversed' })}
              </p>
              <LinesTable lines={p.voided.lines} />
            </>
          )}
        </div>
      ))}
      {(v.returns || []).map((r) => (
        <div key={r.id} className="space-y-1">
          <p className="text-xs font-semibold text-muted-foreground">
            {t('ledger.returnLine', { number: r.number, date: r.dateBs, amount: npr(r.amount), reason: r.reason, defaultValue: 'Return {{number}} · {{date}} · {{amount}} · {{reason}}' })}
            {r.refund > 0 && ` · ${t('ledger.refundLine', { amount: npr(r.refund), defaultValue: 'refund {{amount}}' })}`}
          </p>
          <LinesTable lines={r.lines} />
        </div>
      ))}
    </div>
  );
}

function LinesTable({ lines, totals }) {
  const { t } = useTranslation();
  const dr = totals?.debit ?? lines.reduce((s, l) => s + l.debit, 0);
  const cr = totals?.credit ?? lines.reduce((s, l) => s + l.credit, 0);
  return (
    <table className="w-full text-xs">
      <thead>
        <tr className="text-left text-muted-foreground">
          <th className="py-1 pr-3 font-medium">{t('ledger.colAccountName', { defaultValue: 'Account' })}</th>
          <th className="py-1 pr-3 text-right font-medium">{t('ledger.colDr', { defaultValue: 'Dr' })}</th>
          <th className="py-1 text-right font-medium">{t('ledger.colCr', { defaultValue: 'Cr' })}</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l, i) => (
          <tr key={i} className="border-t border-border/50">
            <td className={cn('py-1 pr-3', l.credit > 0 && 'pl-6')}>{l.account}</td>
            <td className="py-1 pr-3 text-right font-mono">{l.debit ? fmt(l.debit) : ''}</td>
            <td className="py-1 text-right font-mono">{l.credit ? fmt(l.credit) : ''}</td>
          </tr>
        ))}
        <tr className="border-t font-semibold">
          <td className="py-1 pr-3">{Math.abs(dr - cr) < 0.005 ? `✔ ${t('ledger.balanced', { defaultValue: 'Balanced' })}` : t('ledger.notBalanced', { defaultValue: 'Not balanced' })}</td>
          <td className="py-1 pr-3 text-right font-mono">{fmt(dr)}</td>
          <td className="py-1 text-right font-mono">{fmt(cr)}</td>
        </tr>
      </tbody>
    </table>
  );
}
