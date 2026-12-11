import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import {
  Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { reportsApi } from '@/api';
import PageHeader from '../components/shared/PageHeader';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { apiErrorMessage } from '@/lib/bills';
import { useModules } from '@/lib/useModules';
import FinancialStatements from './FinancialStatements';
import TdsReport from './TdsReport';
import { cn } from '@/lib/utils';
import {
  bsMonthName, capToToday, fiscalYearOfBs, fiscalYearOptions, fiscalYearPeriod, monthPeriod, monthsOfFiscalYear,
  todayAd, todayBs,
} from '@/lib/periods';

// Reports & Analysis: charts worked out on the server from the books, bills,
// payments and stock (GET /reports/analysis + /reports/monthly-profit), for a
// fiscal year, a BS month or any dates. Who owes whom and slow stock are as of today.
const COLORS = {
  income: 'hsl(160, 60%, 40%)',
  expense: 'hsl(0, 72%, 55%)',
  profit: 'hsl(217, 71%, 50%)',
  last: 'hsl(217, 25%, 70%)',
};
// Not due yet → 90+ days late: green to red.
const AGING_COLORS = ['hsl(160,55%,42%)', 'hsl(45,90%,48%)', 'hsl(30,90%,52%)', 'hsl(12,80%,52%)', 'hsl(0,72%,45%)'];

const npr = (v) => `NPR ${(Number(v) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
// Axis ticks: 15k, 2.5L, 1.2Cr
const short = (v) => {
  const a = Math.abs(v);
  if (a >= 1e7) return `${+(v / 1e7).toFixed(1)}Cr`;
  if (a >= 1e5) return `${+(v / 1e5).toFixed(1)}L`;
  if (a >= 1e3) return `${+(v / 1e3).toFixed(0)}k`;
  return String(v);
};
const trim = (s, n = 16) => (s && s.length > n ? `${s.slice(0, n)}…` : s);

// Reports: Analysis (charts — advanced finance plans), Financial Statements
// and TDS & Tax as tabs; ?tab=statements|tds opens one directly.
export default function Reports() {
  const { t } = useTranslation();
  const { has } = useModules();
  const canAnalyse = has('FINANCE_ADVANCED');
  const [params, setParams] = useSearchParams();
  const tabs = [
    ...(canAnalyse ? [['analysis', t('analysis.tabAnalysis', { defaultValue: 'Analysis' })]] : []),
    ['statements', t('analysis.tabStatements', { defaultValue: 'Financial Statements' })],
    ['tds', t('analysis.tabTds', { defaultValue: 'TDS & Tax' })],
  ];
  const tab = tabs.some(([k]) => k === params.get('tab')) ? params.get('tab') : tabs[0][0];

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        title={t('analysis.reportsTitle', { defaultValue: 'Reports' })}
        subtitle={t('analysis.subtitle', { defaultValue: 'How the business is doing, from your bills and books' })}
      />
      <div className="flex flex-wrap gap-1 rounded-lg border bg-muted/40 p-1 w-fit" role="tablist">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setParams({ tab: key }, { replace: true })}
            className={cn('rounded-md px-4 py-1.5 text-sm font-medium transition-colors', tab === key ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'analysis' && <Analysis />}
      {tab === 'statements' && <FinancialStatements embedded />}
      {tab === 'tds' && <TdsReport embedded />}
    </div>
  );
}

function Analysis() {
  const { t } = useTranslation();
  const [mode, setMode] = useState('fy'); // fy | month | custom
  const [fy, setFy] = useState(fiscalYearOfBs(todayBs()));
  const [month, setMonth] = useState(todayBs().slice(0, 7));
  const [custom, setCustom] = useState({ from: fiscalYearPeriod(fiscalYearOfBs(todayBs())).from, to: todayAd() });
  const period = useMemo(() => {
    if (mode === 'month') return capToToday(monthPeriod(month));
    if (mode === 'custom') return custom;
    return capToToday(fiscalYearPeriod(fy));
  }, [mode, fy, month, custom]);

  const monthLabel = (m) => t(`tds.month${String(m).padStart(2, '0')}`, { defaultValue: bsMonthName(`2000-${String(m).padStart(2, '0')}`).split(' ')[0] });

  const { data: monthly = [] } = useQuery({
    queryKey: ['monthly-profit', period.from, period.to],
    queryFn: () => reportsApi.monthlyProfit(period.from, period.to).then((r) => (Array.isArray(r.data) ? r.data : [])),
    enabled: period.from <= period.to,
  });
  const { data: a, isLoading, error } = useQuery({
    queryKey: ['report-analysis', period.from, period.to],
    queryFn: () => reportsApi.analysis(period.from, period.to).then((r) => r.data),
    enabled: period.from <= period.to,
  });

  const plData = useMemo(() => monthly.map((m) => ({ ...m, label: monthLabel(Number(m.month.split('-')[1])) })), [monthly, t]);
  const agingLabel = (key) => ({
    NOT_DUE: t('analysis.notDue', { defaultValue: 'Not due yet' }),
    D1_30: t('analysis.late1_30', { defaultValue: '1–30 days late' }),
    D31_60: t('analysis.late31_60', { defaultValue: '31–60 days late' }),
    D61_90: t('analysis.late61_90', { defaultValue: '61–90 days late' }),
    D90_PLUS: t('analysis.late90', { defaultValue: '90+ days late' }),
  }[key]);

  return (
    <div className="space-y-8">

      <div className="flex flex-wrap items-end gap-3">
        <div>
          <Label className="text-xs">{t('fs.period', { defaultValue: 'Period' })}</Label>
          <Select value={mode} onValueChange={setMode}>
            <SelectTrigger className="h-8 w-36 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="fy">{t('fs.byYear', { defaultValue: 'Fiscal year' })}</SelectItem>
              <SelectItem value="month">{t('fs.byMonth', { defaultValue: 'Month' })}</SelectItem>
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
        {mode === 'custom' && (
          <>
            <div>
              <Label className="text-xs">{t('fs.from', { defaultValue: 'From' })}</Label>
              <Input type="date" className="h-8 text-xs" value={custom.from} max={custom.to} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} />
            </div>
            <div>
              <Label className="text-xs">{t('fs.to', { defaultValue: 'To' })}</Label>
              <Input type="date" className="h-8 text-xs" value={custom.to} max={todayAd()} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} />
            </div>
          </>
        )}
        <p className="text-xs text-muted-foreground pb-2">{period.from} – {period.to}</p>
      </div>

      {error ? (
        <p className="text-sm text-destructive">{apiErrorMessage(error, t('analysis.failed', { defaultValue: 'Could not load the reports' }))}</p>
      ) : isLoading || !a ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {[0, 1, 2, 3].map((i) => <div key={i} className="glass-card rounded-xl h-64 animate-pulse bg-muted/30" />)}
        </div>
      ) : (
        <>
          <Section title={t('analysis.secProfit', { defaultValue: 'Profit' })}>
            <Card
              className="lg:col-span-2"
              title={t('analysis.monthlyProfit', { defaultValue: 'Income, expenses and profit by month' })}
              note={t('analysis.monthlyProfitNote', { defaultValue: 'From your books: sales after returns; costs = goods sold (stock counted), expenses, salaries and depreciation.' })}
            >
              {plData.length === 0 ? <Empty t={t} /> : (
                <ResponsiveContainer width="100%" height={260}>
                  <ComposedChart data={plData} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" className="opacity-30" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} tickFormatter={short} />
                    <Tooltip formatter={(v) => npr(v)} />
                    <Legend />
                    <Bar dataKey="income" name={t('analysis.income', { defaultValue: 'Income' })} fill={COLORS.income} radius={[3, 3, 0, 0]} />
                    <Bar dataKey="expense" name={t('analysis.expenses', { defaultValue: 'Expenses' })} fill={COLORS.expense} radius={[3, 3, 0, 0]} />
                    <Line dataKey="profit" name={t('analysis.profit', { defaultValue: 'Profit' })} stroke={COLORS.profit} strokeWidth={2} />
                  </ComposedChart>
                </ResponsiveContainer>
              )}
            </Card>
          </Section>

          <Section title={t('analysis.secOwed', { defaultValue: 'Money owed (as of today)' })}>
            <AgingCard
              t={t} agingLabel={agingLabel} data={a.receivables}
              title={t('analysis.whoOwesMe', { defaultValue: 'Customers owe you' })}
              lateTitle={t('analysis.mostLateCustomers', { defaultValue: 'Late the most' })}
              empty={t('analysis.nothingOwedToYou', { defaultValue: 'Nobody owes you anything.' })}
            />
            <AgingCard
              t={t} agingLabel={agingLabel} data={a.payables}
              title={t('analysis.whomIOwe', { defaultValue: 'You owe suppliers' })}
              lateTitle={t('analysis.mostLateSuppliers', { defaultValue: 'Late the most' })}
              empty={t('analysis.nothingYouOwe', { defaultValue: 'You owe nothing.' })}
            />
          </Section>

          <Section title={t('analysis.secParties', { defaultValue: 'Customers and suppliers' })}>
            <Card
              title={t('analysis.topCustomers', { defaultValue: 'Top 10 customers' })}
              note={t('analysis.partyNote', { defaultValue: 'Bills in this period, after returns, without VAT.' })}
            >
              <HBar data={a.topCustomers} dataKey="amount" color={COLORS.profit} t={t} />
            </Card>
            <Card
              title={t('analysis.topSuppliers', { defaultValue: 'Top 10 suppliers' })}
              note={t('analysis.partyNote', { defaultValue: 'Bills in this period, after returns, without VAT.' })}
            >
              <HBar data={a.topSuppliers} dataKey="amount" color={COLORS.expense} t={t} />
            </Card>
          </Section>

          <Section title={t('analysis.secSales', { defaultValue: 'Sales' })}>
            <Card
              className="lg:col-span-2"
              title={t('analysis.salesYoY', { year: a.salesByMonth.fiscalYear, last: a.salesByMonth.previousFiscalYear, defaultValue: 'Sales {{year}} vs {{last}}' })}
              note={t('analysis.salesYoYNote', { defaultValue: 'By Nepali month, Shrawan to Ashadh. After returns, without VAT.' })}
            >
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={a.salesByMonth.months.map((m) => ({ ...m, label: monthLabel(m.month) }))} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" className="opacity-30" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} tickFormatter={short} />
                  <Tooltip formatter={(v) => npr(v)} />
                  <Legend />
                  <Bar dataKey="lastYear" name={a.salesByMonth.previousFiscalYear} fill={COLORS.last} radius={[3, 3, 0, 0]} />
                  <Bar dataKey="thisYear" name={a.salesByMonth.fiscalYear} fill={COLORS.profit} radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </Card>
            <Card
              title={t('analysis.bestItems', { defaultValue: 'Best-selling items' })}
              note={t('analysis.bestItemsNote', { defaultValue: 'Sold in this period, returns taken off. Amount before VAT.' })}
            >
              {a.bestItems.length === 0 ? <Empty t={t} /> : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-muted-foreground">
                      <th className="py-1 font-medium">{t('analysis.item', { defaultValue: 'Item' })}</th>
                      <th className="py-1 text-right font-medium">{t('analysis.qtySold', { defaultValue: 'Sold' })}</th>
                      <th className="py-1 text-right font-medium">{t('analysis.amount', { defaultValue: 'Amount' })}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {a.bestItems.map((r) => (
                      <tr key={r.name} className="border-t border-border/50">
                        <td className="py-1.5">{r.name}</td>
                        <td className="py-1.5 text-right font-mono text-xs">{r.quantity.toLocaleString('en-IN')} {r.unit || ''}</td>
                        <td className="py-1.5 text-right font-mono text-xs">{npr(r.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            <Card
              title={t('analysis.quotations', { defaultValue: 'Quotations' })}
              note={t('analysis.quotationsNote', { defaultValue: 'Made in this period. Past its "valid until" date counts as expired.' })}
            >
              {a.quotations.total === 0 ? <Empty t={t} /> : (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {[
                      ['converted', t('analysis.qConverted', { defaultValue: 'Became a sale' }), 'text-emerald-700 dark:text-emerald-400'],
                      ['open', t('analysis.qOpen', { defaultValue: 'Still open' }), 'text-blue-700 dark:text-blue-400'],
                      ['expired', t('analysis.qExpired', { defaultValue: 'Expired' }), 'text-muted-foreground'],
                      ['cancelled', t('analysis.qCancelled', { defaultValue: 'Cancelled' }), 'text-red-700 dark:text-red-400'],
                    ].map(([k, label, color]) => (
                      <div key={k} className="rounded-lg border p-3">
                        <div className="text-xs text-muted-foreground">{label}</div>
                        <div className={cn('text-xl font-semibold', color)}>{a.quotations[k]?.count ?? 0}</div>
                        <div className="font-mono text-[11px] text-muted-foreground">{npr(a.quotations[k]?.amount ?? 0)}</div>
                      </div>
                    ))}
                  </div>
                  {a.quotations.conversionRate != null && (
                    <p className="text-sm">
                      {t('analysis.conversionRate', { rate: a.quotations.conversionRate, defaultValue: '{{rate}}% of decided quotations became a sale.' })}
                    </p>
                  )}
                </div>
              )}
            </Card>
          </Section>

          <Section title={t('analysis.secStock', { defaultValue: 'Stock and payments' })}>
            <Card
              title={t('analysis.slowStock', { defaultValue: 'Stock not selling' })}
              note={t('analysis.slowStockNote', { days: a.slowStock.days, defaultValue: 'On the shelf today with no sale in {{days}} days, at purchase price.' })}
            >
              {a.slowStock.count === 0 ? <Empty t={t} text={t('analysis.noSlowStock', { defaultValue: 'Everything on the shelf has sold recently.' })} /> : (
                <>
                  <p className="mb-2 text-sm">
                    {t('analysis.slowStockTotal', { count: a.slowStock.count, amount: npr(a.slowStock.total), defaultValue: '{{count}} item(s) worth {{amount}} sitting idle.' })}
                  </p>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-muted-foreground">
                        <th className="py-1 font-medium">{t('analysis.item', { defaultValue: 'Item' })}</th>
                        <th className="py-1 text-right font-medium">{t('analysis.inStock', { defaultValue: 'In stock' })}</th>
                        <th className="py-1 text-right font-medium">{t('analysis.value', { defaultValue: 'Value' })}</th>
                        <th className="py-1 text-right font-medium">{t('analysis.lastSold', { defaultValue: 'Last sold' })}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.slowStock.items.map((r) => (
                        <tr key={r.name} className="border-t border-border/50">
                          <td className="py-1.5">{r.name}</td>
                          <td className="py-1.5 text-right font-mono text-xs">{r.quantity.toLocaleString('en-IN')} {r.unit || ''}</td>
                          <td className="py-1.5 text-right font-mono text-xs">{npr(r.value)}</td>
                          <td className="py-1.5 text-right text-xs text-muted-foreground">{r.lastSold || t('analysis.never', { defaultValue: 'Never' })}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </Card>
            <Card
              title={t('analysis.latePayers', { defaultValue: 'Customers who pay late' })}
              note={t('analysis.latePayersNote', { defaultValue: 'Average days from the bill to the payment, for payments received in this period.' })}
            >
              {a.latePayers.length === 0 ? <Empty t={t} text={t('analysis.noLatePayers', { defaultValue: 'Every payment in this period came on the bill day.' })} /> : (
                <ResponsiveContainer width="100%" height={Math.max(160, a.latePayers.length * 34)}>
                  <BarChart data={a.latePayers.map((r) => ({ ...r, short: trim(r.name) }))} layout="vertical" margin={{ top: 0, right: 16, left: 8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" className="opacity-30" horizontal={false} />
                    <XAxis type="number" tick={{ fontSize: 11 }} />
                    <YAxis type="category" dataKey="short" width={110} tick={{ fontSize: 11 }} />
                    <Tooltip formatter={(v) => t('analysis.days', { count: v, defaultValue: '{{count}} days' })} />
                    <Bar dataKey="avgDays" name={t('analysis.avgDays', { defaultValue: 'Average days' })} fill={COLORS.expense} radius={[0, 3, 3, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </Card>
          </Section>
        </>
      )}
    </div>
  );
}

function Section({ title, children }) {
  return (
    <section>
      <div className="flex items-center gap-2 mb-4">
        <div className="w-1 h-5 bg-primary rounded-full" />
        <h2 className="text-base font-semibold">{title}</h2>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">{children}</div>
    </section>
  );
}

function Card({ title, note, className, children }) {
  return (
    <div className={cn('glass-card rounded-xl p-5 min-w-0', className)}>
      <p className="text-sm font-medium">{title}</p>
      {note && <p className="mb-3 mt-0.5 text-[11px] text-muted-foreground">{note}</p>}
      {children}
    </div>
  );
}

function Empty({ t, text }) {
  return (
    <div className="flex h-[160px] items-center justify-center text-sm text-muted-foreground">
      {text || t('analysis.noData', { defaultValue: 'Nothing in this period.' })}
    </div>
  );
}

function HBar({ data, dataKey, color, t }) {
  if (!data.length) return <Empty t={t} />;
  return (
    <ResponsiveContainer width="100%" height={Math.max(160, data.length * 30)}>
      <BarChart data={data.map((r) => ({ ...r, short: trim(r.name) }))} layout="vertical" margin={{ top: 0, right: 16, left: 8, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" className="opacity-30" horizontal={false} />
        <XAxis type="number" tick={{ fontSize: 11 }} tickFormatter={short} />
        <YAxis type="category" dataKey="short" width={110} tick={{ fontSize: 11 }} />
        <Tooltip formatter={(v) => npr(v)} labelFormatter={(_, p) => p?.[0]?.payload?.name} />
        <Bar dataKey={dataKey} name={t('analysis.amount', { defaultValue: 'Amount' })} fill={color} radius={[0, 3, 3, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

// Unpaid bills by how late they are: one bar per bucket, then who is late the most.
function AgingCard({ t, agingLabel, data, title, lateTitle, empty }) {
  return (
    <div className="glass-card rounded-xl p-5 min-w-0">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-sm font-medium">{title}</p>
        <p className="font-mono text-sm font-semibold">{npr(data.total)}</p>
      </div>
      <p className="mb-3 mt-0.5 text-[11px] text-muted-foreground">
        {t('analysis.agingNote', { defaultValue: 'Unpaid bills, after returns and TDS. Late = days after the due date (or the bill date when it has none).' })}
      </p>
      {data.total <= 0 ? <Empty t={t} text={empty} /> : (
        <>
          <div className="space-y-1.5">
            {data.buckets.map((b, i) => (
              <div key={b.key} className="flex items-center gap-2 text-xs">
                <span className="w-28 shrink-0">{agingLabel(b.key)}</span>
                <div className="h-3 flex-1 rounded bg-muted/50">
                  <div className="h-3 rounded" style={{ width: `${data.total ? Math.max(b.amount > 0 ? 2 : 0, (b.amount / data.total) * 100) : 0}%`, background: AGING_COLORS[i] }} />
                </div>
                <span className="w-32 shrink-0 text-right font-mono">{npr(b.amount)}</span>
              </div>
            ))}
          </div>
          {data.late.length > 0 && (
            <div className="mt-4">
              <p className="mb-1 text-xs font-semibold text-muted-foreground">{lateTitle}</p>
              <div className="divide-y rounded-md border text-xs">
                {data.late.map((p) => (
                  <div key={p.name} className="flex items-center justify-between gap-2 px-2 py-1.5">
                    <span className="truncate">{p.name}</span>
                    <span className="shrink-0 text-muted-foreground">{t('analysis.daysLate', { count: p.daysLate, defaultValue: '{{count}} days late' })}</span>
                    <span className="w-28 shrink-0 text-right font-mono">{npr(p.amount)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
