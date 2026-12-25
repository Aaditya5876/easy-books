import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Printer, FileSpreadsheet } from 'lucide-react';
import { companyApi, reportsApi } from '@/api';
import PageHeader from '../components/shared/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { apiErrorMessage, round2 } from '@/lib/bills';
import { cn } from '@/lib/utils';
import { vatRowHighlighted, vatRowNote } from '@/lib/vatRegister';
import { getActiveCompanyId } from '@/lib/companyContext';
import { useModules } from '@/lib/useModules';
import {
  bsMonthName, capToToday, fiscalYearOfBs, fiscalYearOptions, fiscalYearPeriod, fourMonthPeriodOf, fourMonthPeriods,
  monthPeriod, monthsOfFiscalYear, previousFiscalYear, todayAd, todayBs,
} from '@/lib/periods';

const fmt = (n) => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const neg = (n) => (Number(n) < 0 ? `(${fmt(Math.abs(n))})` : fmt(n));
const TABS = ['pl', 'bs', 'tb', 'cf', 'day', 'vat'];

// Profit & Loss, Balance Sheet, Trial Balance, Cash Flow, Day Book and the
// VAT register — all from the books (the ledger), for a fiscal year, a BS
// month or any dates. Each can be printed (or saved as PDF from the print
// dialog) and downloaded for Excel.
export default function FinancialStatements({ embedded = false }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState('pl');
  // Cash flow is a Standard-plan report.
  const { has } = useModules();
  const tabs = TABS.filter((k) => k !== 'cf' || has('FINANCE_ADVANCED'));
  const [mode, setMode] = useState('fy'); // fy | month | four (four-monthly VAT period) | custom
  const [fy, setFy] = useState(fiscalYearOfBs(todayBs()));
  const [month, setMonth] = useState(todayBs().slice(0, 7));
  const [four, setFour] = useState(fourMonthPeriodOf(todayBs()));
  const [custom, setCustom] = useState({ from: fiscalYearPeriod(fiscalYearOfBs(todayBs())).from, to: todayAd() });
  const [compare, setCompare] = useState(false);
  const printRef = useRef(null);
  // The company's name heads the printout.
  const companyId = getActiveCompanyId();
  const { data: company } = useQuery({
    queryKey: ['company', companyId],
    queryFn: () => companyApi.get(companyId).then((r) => r.data),
    enabled: !!companyId,
    staleTime: 5 * 60 * 1000,
  });

  // Four-monthly periods of the last few fiscal years, newest first.
  const fourOptions = useMemo(() => fiscalYearOptions().flatMap((y) => fourMonthPeriods(y)).sort((a, b) => b.from.localeCompare(a.from)), []);
  const fourPeriod = fourOptions.find((p) => p.key === four) || fourOptions[0];
  // A company filing VAT every four months (chaumasik) sees that period first on the VAT tab.
  const fourMonthly = company?.vatSubmissionFreq === 'TRIMESTERLY';
  const openTab = (k) => {
    setTab(k);
    if (k === 'vat' && fourMonthly && (mode === 'fy' || mode === 'month')) setMode('four');
  };

  const period = useMemo(() => {
    if (mode === 'month') return capToToday(monthPeriod(month));
    if (mode === 'four' && fourPeriod) return capToToday(fourPeriod);
    if (mode === 'custom') return custom;
    return capToToday(fiscalYearPeriod(fy));
  }, [mode, fy, month, fourPeriod, custom]);
  // "Compare with last year": the same span one fiscal year earlier.
  const previous = useMemo(() => {
    if (!compare || mode !== 'fy') return null;
    return fiscalYearPeriod(previousFiscalYear(fy));
  }, [compare, mode, fy]);
  const fourLabel = (p) => `${p.months[0]}–${p.months[1]} ${p.key.slice(0, 7)}`;
  const periodLabel = mode === 'fy' ? `${t('fs.fiscalYear', { defaultValue: 'Fiscal year' })} ${fy}`
    : mode === 'month' ? bsMonthName(month)
      : mode === 'four' && fourPeriod ? fourLabel(fourPeriod)
        : `${period.from} – ${period.to}`;

  const tabTitle = {
    pl: t('fs.pl', { defaultValue: 'Profit & Loss' }),
    bs: t('fs.bs', { defaultValue: 'Balance Sheet' }),
    tb: t('fs.tb', { defaultValue: 'Trial Balance' }),
    cf: t('fs.cf', { defaultValue: 'Cash Flow' }),
    day: t('fs.day', { defaultValue: 'Day Book' }),
    vat: t('fs.vat', { defaultValue: 'VAT Register' }),
  };

  const { data, isLoading, error } = useQuery({
    queryKey: ['fs', tab, period.from, period.to, previous?.from, previous?.to],
    queryFn: async () => {
      if (tab === 'pl') return (await reportsApi.profitAndLoss(period.from, period.to, previous?.from, previous?.to)).data;
      if (tab === 'bs') return (await reportsApi.balanceSheet(period.to, previous?.to)).data;
      if (tab === 'tb') return (await reportsApi.trialBalance(period.to)).data;
      if (tab === 'cf') return (await reportsApi.cashFlow(period.from, period.to)).data;
      if (tab === 'day') return (await reportsApi.dayBook(period.from, period.to)).data;
      return (await reportsApi.vatRegister(period.from, period.to)).data;
    },
  });

  function print() {
    const html = printRef.current?.innerHTML || '';
    const w = window.open('', '_blank', 'width=900,height=700');
    if (!w) return;
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${tabTitle[tab]} — ${periodLabel}</title>
      <style>body{font-family:system-ui,sans-serif;color:#111;margin:24px;font-size:12px}table{width:100%;border-collapse:collapse;margin:8px 0}
      th,td{padding:4px 6px;border-bottom:1px solid #ddd;text-align:left}td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
      .total td{font-weight:700;border-top:2px solid #333}.muted{color:#666}h2{margin:16px 0 4px;font-size:13px}button{display:none}</style></head>
      <body><h1 style="font-size:16px;margin:0">${company?.name || ''}</h1><div class="muted">${tabTitle[tab]} · ${periodLabel}</div>${html}</body></html>`);
    w.document.close();
    w.focus();
    w.print();
  }

  // Every table on the statement, as one CSV (opens in Excel; UTF-8 kept for Nepali names).
  function downloadCsv() {
    const tables = printRef.current?.querySelectorAll('table') || [];
    const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [[tabTitle[tab], periodLabel].map(cell).join(',')];
    tables.forEach((tbl) => {
      lines.push('');
      tbl.querySelectorAll('tr').forEach((tr) => {
        lines.push([...tr.querySelectorAll('th,td')].map((c) => cell(c.innerText.replace(/[(),]/g, (m) => (m === '(' ? '-' : '')))).join(','));
      });
    });
    const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${tabTitle[tab].replace(/\W+/g, '-')}-${period.from}-${period.to}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const asOfTab = tab === 'bs' || tab === 'tb';

  return (
    <div className="space-y-5 animate-fade-in">
      {!embedded && (
        <PageHeader
          title={t('fs.title', { defaultValue: 'Financial Statements' })}
          subtitle={t('fs.subtitle', { defaultValue: 'From your books — for a fiscal year, a month or any dates' })}
        />
      )}

      <div className="flex flex-wrap gap-1 rounded-lg bg-muted/40 p-1 w-fit">
        {tabs.map((k) => (
          <button key={k} type="button" onClick={() => openTab(k)}
            className={cn('rounded-md px-3 py-1.5 text-xs font-medium', tab === k ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground')}>
            {tabTitle[k]}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div>
          <Label className="text-xs">{t('fs.period', { defaultValue: 'Period' })}</Label>
          <Select value={mode} onValueChange={setMode}>
            <SelectTrigger className="h-8 w-36 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="fy">{t('fs.byYear', { defaultValue: 'Fiscal year' })}</SelectItem>
              <SelectItem value="month">{t('fs.byMonth', { defaultValue: 'Month' })}</SelectItem>
              <SelectItem value="four">{t('fs.byFourMonths', { defaultValue: 'Four months (VAT)' })}</SelectItem>
              <SelectItem value="custom">{t('fs.byDates', { defaultValue: 'Dates' })}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {mode === 'fy' && (
          <div>
            <Label className="text-xs">{t('fs.fiscalYear', { defaultValue: 'Fiscal year' })}</Label>
            <Select value={fy} onValueChange={setFy}>
              <SelectTrigger className="h-8 w-32 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>{fiscalYearOptions().map((y) => <SelectItem key={y} value={y}>{y}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}
        {mode === 'month' && (
          <div>
            <Label className="text-xs">{t('fs.month', { defaultValue: 'Month' })}</Label>
            <Select value={month} onValueChange={setMonth}>
              <SelectTrigger className="h-8 w-40 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {fiscalYearOptions().flatMap((y) => monthsOfFiscalYear(y)).sort().reverse().map((m) => <SelectItem key={m} value={m}>{bsMonthName(m)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
        {mode === 'four' && fourPeriod && (
          <div>
            <Label className="text-xs">{t('fs.fourMonthPeriod', { defaultValue: 'VAT period (four-monthly)' })}</Label>
            <Select value={fourPeriod.key} onValueChange={setFour}>
              <SelectTrigger className="h-8 w-48 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>{fourOptions.map((p) => <SelectItem key={p.key} value={p.key}>{fourLabel(p)}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}
        {mode === 'custom' && (
          <>
            {!asOfTab && (
              <div>
                <Label className="text-xs">{t('fs.from', { defaultValue: 'From' })}</Label>
                <Input type="date" className="h-8 text-xs" value={custom.from} max={custom.to} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} />
              </div>
            )}
            <div>
              <Label className="text-xs">{asOfTab ? t('fs.asOn', { defaultValue: 'As on' }) : t('fs.to', { defaultValue: 'To' })}</Label>
              <Input type="date" className="h-8 text-xs" value={custom.to} max={todayAd()} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} />
            </div>
          </>
        )}
        {mode === 'fy' && (tab === 'pl' || tab === 'bs') && (
          <label className="flex items-center gap-2 pb-1.5 text-xs">
            <input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />
            {t('fs.compare', { defaultValue: 'Compare with last year' })}
          </label>
        )}
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={print} disabled={!data}><Printer className="h-3.5 w-3.5" />{t('fs.print', { defaultValue: 'Print / PDF' })}</Button>
          <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={downloadCsv} disabled={!data}><FileSpreadsheet className="h-3.5 w-3.5" />{t('fs.excel', { defaultValue: 'Excel' })}</Button>
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        {asOfTab
          ? t('fs.asOnLine', { date: period.to, defaultValue: 'As on {{date}}' })
          : `${periodLabel} · ${period.from} – ${period.to}`}
      </p>

      <div ref={printRef} className="rounded-lg border bg-card p-4">
        {isLoading ? (
          <p className="py-10 text-center text-sm text-muted-foreground">{t('fs.loading', { defaultValue: 'Loading…' })}</p>
        ) : error ? (
          <p className="py-10 text-center text-sm text-destructive">{apiErrorMessage(error, t('fs.failed', { defaultValue: 'Could not load this statement' }))}</p>
        ) : !data ? null : tab === 'pl' ? <ProfitLoss t={t} d={data} />
          : tab === 'bs' ? <BalanceSheet t={t} d={data} />
            : tab === 'tb' ? <TrialBalance t={t} d={data} />
              : tab === 'cf' ? <CashFlow t={t} d={data} />
                : tab === 'day' ? <DayBook t={t} rows={data} />
                  : <VatRegister t={t} d={data} />}
      </div>
    </div>
  );
}

// A section: heading, its lines, and a total (optionally a second "previous" column).
function Section({ title, rows, total, totalLabel, previous }) {
  const prevBy = new Map((previous?.rows || []).map((r) => [r.name, r.amount]));
  return (
    <>
      <h2 className="mt-3 text-sm font-semibold">{title}</h2>
      <table className="w-full text-sm">
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className="border-b border-border/50">
              <td className="py-1 pl-3">{r.name}</td>
              {previous && <td className="n py-1 text-right font-mono text-muted-foreground">{neg(prevBy.get(r.name) ?? 0)}</td>}
              <td className="n py-1 text-right font-mono">{neg(r.amount)}</td>
            </tr>
          ))}
          {totalLabel && (
            <tr className="total font-semibold">
              <td className="py-1">{totalLabel}</td>
              {previous && <td className="n py-1 text-right font-mono text-muted-foreground">{neg(previous.total)}</td>}
              <td className="n py-1 text-right font-mono">{neg(total)}</td>
            </tr>
          )}
        </tbody>
      </table>
    </>
  );
}

function ResultLine({ label, value, prev, strong }) {
  return (
    <table className="w-full text-sm">
      <tbody>
        <tr className={cn('total', strong && 'text-base')}>
          <td className={cn('py-1.5 font-semibold', strong && 'font-bold')}>{label}</td>
          {prev !== undefined && <td className="n py-1.5 text-right font-mono text-muted-foreground">{neg(prev)}</td>}
          <td className={cn('n py-1.5 text-right font-mono font-semibold', Number(value) < 0 && 'text-red-600')}>{neg(value)}</td>
        </tr>
      </tbody>
    </table>
  );
}

function ProfitLoss({ t, d }) {
  const p = d.previous;
  const sec = (rows) => rows.map((r) => ({ name: r.name, amount: r.amount }));
  const prevOf = (key, totalKey) => (p ? { rows: sec(p[key]), total: p[totalKey] } : null);
  // Cost of goods sold: stock at the start + purchases + stock added − stock left at the end.
  const cogsRows = (x) => [
    ...(x.stock?.opening ? [{ name: t('fs.openingStock', { defaultValue: 'Stock at the start' }), amount: x.stock.opening }] : []),
    ...sec(x.purchases),
    ...(x.stock?.added ? [{ name: t('fs.stockAdded', { defaultValue: 'Opening stock added' }), amount: x.stock.added }] : []),
    ...(x.stock?.closing ? [{ name: t('fs.closingStock', { defaultValue: 'Less: stock left at the end' }), amount: -x.stock.closing }] : []),
  ];
  return (
    <div>
      {p && <p className="text-right text-[11px] text-muted-foreground">{t('fs.lastYear', { defaultValue: 'Last year' })} · {t('fs.thisPeriod', { defaultValue: 'This period' })}</p>}
      <Section title={t('fs.revenue', { defaultValue: 'Sales' })} rows={sec(d.revenue)} total={d.netRevenue} totalLabel={t('fs.netSales', { defaultValue: 'Net sales' })} previous={prevOf('revenue', 'netRevenue')} />
      <Section title={t('fs.cogs', { defaultValue: 'Cost of goods sold' })} rows={cogsRows(d)} total={d.costOfGoodsSold ?? d.netPurchases} totalLabel={t('fs.totalCogs', { defaultValue: 'Cost of goods sold' })} previous={p ? { rows: cogsRows(p), total: p.costOfGoodsSold ?? p.netPurchases } : null} />
      <ResultLine label={t('fs.grossProfit', { defaultValue: 'Gross profit' })} value={d.grossProfit} prev={p?.grossProfit} />
      {d.otherIncome.length > 0 && <Section title={t('fs.otherIncome', { defaultValue: 'Other income' })} rows={sec(d.otherIncome)} total={d.totalOtherIncome} totalLabel={t('fs.totalOtherIncome', { defaultValue: 'Total other income' })} previous={prevOf('otherIncome', 'totalOtherIncome')} />}
      <Section title={t('fs.expenses', { defaultValue: 'Expenses' })} rows={sec(d.expenses)} total={d.totalExpenses} totalLabel={t('fs.totalExpenses', { defaultValue: 'Total expenses' })} previous={prevOf('expenses', 'totalExpenses')} />
      <ResultLine strong label={d.netProfit >= 0 ? t('fs.netProfit', { defaultValue: 'Net profit' }) : t('fs.netLoss', { defaultValue: 'Net loss' })} value={d.netProfit} prev={p?.netProfit} />
      <p className="mt-3 text-[11px] text-muted-foreground">{t('fs.plNote', { defaultValue: 'Stock is valued at each item’s latest purchase price; goods still on the shelf are not a cost yet. Year-end closing entries are left out.' })}</p>
    </div>
  );
}

function BalanceSheet({ t, d }) {
  const p = d.previous;
  const rows = (list) => list.map((r) => ({ name: r.accountName, amount: r.balance }));
  const prevOf = (key, totalKey) => (p ? { rows: rows(p[key]), total: p[totalKey] } : null);
  const equityRows = [...rows(d.equity), { name: t('fs.unclosedProfit', { defaultValue: 'Profit not yet closed' }), amount: d.retainedEarnings }];
  const prevEquity = p ? { rows: [...rows(p.equity), { name: t('fs.unclosedProfit', { defaultValue: 'Profit not yet closed' }), amount: p.retainedEarnings }], total: p.totalEquity + p.retainedEarnings } : null;
  return (
    <div>
      {p && <p className="text-right text-[11px] text-muted-foreground">{p.asOf} · {d.asOf}</p>}
      <Section title={t('fs.assets', { defaultValue: 'Assets' })} rows={rows(d.assets)} total={d.totalAssets} totalLabel={t('fs.totalAssets', { defaultValue: 'Total assets' })} previous={prevOf('assets', 'totalAssets')} />
      <Section title={t('fs.liabilities', { defaultValue: 'Liabilities' })} rows={rows(d.liabilities)} total={d.totalLiabilities} totalLabel={t('fs.totalLiabilities', { defaultValue: 'Total liabilities' })} previous={prevOf('liabilities', 'totalLiabilities')} />
      <Section title={t('fs.equity', { defaultValue: 'Owner’s equity' })} rows={equityRows} total={round2(d.totalEquity + d.retainedEarnings)} totalLabel={t('fs.totalEquity', { defaultValue: 'Total equity' })} previous={prevEquity} />
      <ResultLine strong label={t('fs.totalLE', { defaultValue: 'Total liabilities + equity' })} value={d.totalLiabilitiesAndEquity} prev={p?.totalLiabilitiesAndEquity} />
      <p className={cn('mt-2 text-xs', d.balanced ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600')}>
        {d.balanced ? t('fs.balanced', { defaultValue: '✔ Assets equal liabilities + equity' }) : t('fs.notBalanced', { defaultValue: '✖ Does not balance — check the ledger' })}
      </p>
    </div>
  );
}

function TrialBalance({ t, d }) {
  const typeLabel = { ASSET: t('fs.asset', { defaultValue: 'Asset' }), LIABILITY: t('fs.liability', { defaultValue: 'Liability' }), EQUITY: t('fs.equityType', { defaultValue: 'Equity' }), INCOME: t('fs.income', { defaultValue: 'Income' }), EXPENSE: t('fs.expense', { defaultValue: 'Expense' }) };
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-xs text-muted-foreground">
          <th className="py-1">{t('fs.account', { defaultValue: 'Account' })}</th>
          <th className="py-1">{t('fs.type', { defaultValue: 'Type' })}</th>
          <th className="n py-1 text-right">{t('fs.debit', { defaultValue: 'Debit' })}</th>
          <th className="n py-1 text-right">{t('fs.credit', { defaultValue: 'Credit' })}</th>
        </tr>
      </thead>
      <tbody>
        {d.rows.map((r) => (
          <tr key={r.accountId} className="border-b border-border/50">
            <td className="py-1">{r.accountName}</td>
            <td className="py-1 text-xs text-muted-foreground">{typeLabel[r.accountType] || r.accountType}</td>
            <td className="n py-1 text-right font-mono">{r.debit ? fmt(r.debit) : ''}</td>
            <td className="n py-1 text-right font-mono">{r.credit ? fmt(r.credit) : ''}</td>
          </tr>
        ))}
        <tr className="total font-semibold">
          <td className="py-1.5">{t('fs.total', { defaultValue: 'Total' })}</td>
          <td />
          <td className="n py-1.5 text-right font-mono">{fmt(d.totalDebit)}</td>
          <td className="n py-1.5 text-right font-mono">{fmt(d.totalCredit)}</td>
        </tr>
      </tbody>
    </table>
  );
}

function CashFlow({ t, d }) {
  const title = { OPERATING: t('fs.operating', { defaultValue: 'From day-to-day business' }), INVESTING: t('fs.investing', { defaultValue: 'Assets bought / sold' }), FINANCING: t('fs.financing', { defaultValue: 'Owner and loans' }) };
  const total = { OPERATING: d.operating, INVESTING: d.investing, FINANCING: d.financing };
  return (
    <div>
      <ResultLine label={t('fs.openingCash', { defaultValue: 'Cash and bank at the start' })} value={d.openingCash} />
      {Math.abs(d.openingBalances || 0) >= 0.005 && (
        <ResultLine label={t('fs.openingBalances', { defaultValue: 'Opening balances entered (bank / cash you started with)' })} value={d.openingBalances} />
      )}
      {['OPERATING', 'INVESTING', 'FINANCING'].map((k) => (
        <Section key={k} title={title[k]} rows={(d.lines[k] || []).map((l) => ({ name: l.label, amount: l.amount }))} total={total[k]} totalLabel={t('fs.net', { defaultValue: 'Net' })} />
      ))}
      <ResultLine label={t('fs.netChange', { defaultValue: 'Net change in cash' })} value={d.netChange} />
      <ResultLine strong label={t('fs.closingCash', { defaultValue: 'Cash and bank at the end' })} value={d.closingCash} />
      <p className="mt-3 text-[11px] text-muted-foreground">{t('fs.cfNote', { defaultValue: 'Cash in hand, every bank and wallet. A cheque counts when it clears; cash moved into the bank is not a flow.' })}</p>
    </div>
  );
}

function DayBook({ t, rows }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-xs text-muted-foreground">
          <th className="py-1">{t('fs.date', { defaultValue: 'Date' })}</th>
          <th className="py-1">{t('fs.particulars', { defaultValue: 'Particulars' })}</th>
          <th className="py-1">{t('fs.debitAc', { defaultValue: 'Debit' })}</th>
          <th className="py-1">{t('fs.creditAc', { defaultValue: 'Credit' })}</th>
          <th className="n py-1 text-right">{t('fs.amount', { defaultValue: 'Amount' })}</th>
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-muted-foreground">{t('fs.nothing', { defaultValue: 'Nothing in this period.' })}</td></tr>}
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-border/50 align-top">
            <td className="py-1 text-xs whitespace-nowrap">{r.dateBs}</td>
            <td className="py-1 text-xs">{r.description}</td>
            <td className="py-1 text-xs">{r.debitAccount}</td>
            <td className="py-1 text-xs">{r.creditAccount}</td>
            <td className="n py-1 text-right font-mono">{fmt(r.amount)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function VatRegister({ t, d }) {
  const head = (purchase) => (
    <tr className="text-left text-xs text-muted-foreground">
      <th className="py-1">{t('fs.date', { defaultValue: 'Date' })}</th>
      <th className="py-1">{purchase ? t('fs.billNo', { defaultValue: 'Bill no.' }) : t('fs.invoiceNo', { defaultValue: 'Invoice no.' })}</th>
      <th className="py-1">{purchase ? t('fs.supplier', { defaultValue: 'Supplier' }) : t('fs.buyer', { defaultValue: 'Buyer' })}</th>
      <th className="py-1">{t('fs.pan', { defaultValue: 'PAN' })}</th>
      <th className="n py-1 text-right">{t('fs.totalAmt', { defaultValue: 'Total' })}</th>
      <th className="n py-1 text-right">{t('fs.exempt', { defaultValue: 'Non-taxable' })}</th>
      <th className="n py-1 text-right">{t('fs.taxable', { defaultValue: 'Taxable' })}</th>
      <th className="n py-1 text-right">{t('fs.vatAmt', { defaultValue: 'VAT' })}</th>
      {purchase && <th className="n py-1 text-right">{t('fs.customsVat', { defaultValue: 'Customs VAT' })}</th>}
      {/* Exports: zero-rated, with country and export declaration */}
      {!purchase && <th className="n py-1 text-right">{t('fs.exportAmt', { defaultValue: 'Export (0%)' })}</th>}
    </tr>
  );
  const body = (rows, totals, purchase) => (
    <tbody>
      {rows.length === 0 && <tr><td colSpan={9} className="py-4 text-center text-muted-foreground">{t('fs.nothing', { defaultValue: 'Nothing in this period.' })}</td></tr>}
      {rows.map((r, i) => (
        <tr key={i} className={cn('border-b border-border/50', vatRowHighlighted(r) && 'text-red-700 dark:text-red-400')}>
          <td className="py-1 text-xs whitespace-nowrap">{r.dateBs}</td>
          <td className="py-1 text-xs">
            {r.number}{r.isReturn && r.against ? ` (${t('fs.returnOf', { defaultValue: 'return of' })} ${r.against})` : ''}
            {vatRowNote(r, t) && <span className="block text-[10px] font-medium">{vatRowNote(r, t)}</span>}
          </td>
          <td className="py-1 text-xs">{r.party}</td>
          <td className="py-1 text-xs">{r.pan}</td>
          <td className="n py-1 text-right font-mono">{neg(r.total)}</td>
          <td className="n py-1 text-right font-mono">{r.exempt ? neg(r.exempt) : ''}</td>
          <td className="n py-1 text-right font-mono">{r.taxable ? neg(r.taxable) : ''}</td>
          <td className="n py-1 text-right font-mono">{r.vat ? neg(r.vat) : ''}</td>
          {purchase && <td className="n py-1 text-right font-mono">{r.customsVat ? neg(r.customsVat) : ''}</td>}
          {!purchase && (
            <td className="n py-1 text-right font-mono">
              {r.export ? neg(r.export) : ''}
              {r.export && (r.exportCountry || r.exportDeclarationNumber) ? (
                <span className="block text-[10px] text-muted-foreground font-sans">{[r.exportCountry, r.exportDeclarationNumber].filter(Boolean).join(' · ')}</span>
              ) : null}
            </td>
          )}
        </tr>
      ))}
      <tr className="total font-semibold">
        <td className="py-1.5" colSpan={4}>{t('fs.total', { defaultValue: 'Total' })}</td>
        <td className="n py-1.5 text-right font-mono">{neg(totals.total)}</td>
        <td className="n py-1.5 text-right font-mono">{neg(totals.exempt)}</td>
        <td className="n py-1.5 text-right font-mono">{neg(totals.taxable)}</td>
        <td className="n py-1.5 text-right font-mono">{neg(totals.vat)}</td>
        {purchase && <td className="n py-1.5 text-right font-mono">{neg(totals.customsVat)}</td>}
        {!purchase && <td className="n py-1.5 text-right font-mono">{neg(totals.export ?? 0)}</td>}
      </tr>
    </tbody>
  );
  return (
    <div className="overflow-x-auto">
      <h2 className="text-sm font-semibold">{t('fs.salesBook', { defaultValue: 'Sales book (बिक्री खाता)' })}</h2>
      <table className="w-full min-w-[760px] text-sm"><thead>{head(false)}</thead>{body(d.sales, d.salesTotals, false)}</table>
      <h2 className="mt-5 text-sm font-semibold">{t('fs.purchaseBook', { defaultValue: 'Purchase book (खरिद खाता)' })}</h2>
      <table className="w-full min-w-[820px] text-sm"><thead>{head(true)}</thead>{body(d.purchases, d.purchaseTotals, true)}</table>
      <table className="mt-4 w-full max-w-md text-sm">
        <tbody>
          <tr><td className="py-1">{t('fs.vatOnSales', { defaultValue: 'VAT on sales' })}</td><td className="n py-1 text-right font-mono">{fmt(d.salesTotals.vat)}</td></tr>
          <tr><td className="py-1">{t('fs.vatOnPurchases', { defaultValue: 'Less: VAT on purchases' })}</td><td className="n py-1 text-right font-mono">({fmt(d.purchaseTotals.vat)})</td></tr>
          {d.purchaseTotals.customsVat !== 0 && <tr><td className="py-1">{t('fs.vatAtCustoms', { defaultValue: 'Less: VAT paid at customs' })}</td><td className="n py-1 text-right font-mono">({fmt(d.purchaseTotals.customsVat)})</td></tr>}
          <tr className="total font-semibold">
            <td className="py-1.5">{d.vatPayable >= 0 ? t('fs.vatToPay', { defaultValue: 'VAT to pay to IRD' }) : t('fs.vatCredit', { defaultValue: 'VAT credit carried forward' })}</td>
            <td className="n py-1.5 text-right font-mono">{fmt(Math.abs(d.vatPayable))}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
