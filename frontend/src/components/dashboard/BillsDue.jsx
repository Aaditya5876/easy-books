import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { AlarmClock, CheckCircle2 } from 'lucide-react';
import { purchaseApi } from '@/api';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import BillPaymentDialog from '../shared/BillPaymentDialog';

const npr = (v) => `NPR ${Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const fmtDate = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

// Dashboard reminder: purchase bills still to pay — overdue first, then the
// ones due in the next 7 days — each with a Pay button (Record Payment).
export default function BillsToPay() {
  const { t } = useTranslation();
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [payBillId, setPayBillId] = useState(null);

  const load = () => purchaseApi.toPay().then((r) => { setData(r.data); setFailed(false); }).catch(() => setFailed(true));
  useEffect(() => { load(); }, []);

  if (failed || !data) return null; // the rest of the dashboard still shows
  const { overdue, dueThisWeek, totals } = data;

  const when = (b) => {
    if (b.daysLeft < 0) return t('dashboard.daysLate', { count: b.daysOverdue, defaultValue: '{{count}} day(s) late' });
    if (b.daysLeft === 0) return t('dashboard.dueToday', { defaultValue: 'Due today' });
    return t('dashboard.dueInDays', { count: b.daysLeft, defaultValue: 'in {{count}} day(s)' });
  };

  const row = (b, late) => (
    <li key={b.id} className="flex items-center gap-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{b.vendorName}</p>
        <p className="truncate text-xs text-muted-foreground">
          {b.orderNumber}{b.vendorBillNumber ? ` · ${b.vendorBillNumber}` : ''} · {fmtDate(b.dueDate)}
        </p>
      </div>
      <div className="text-right">
        <p className="font-mono text-sm font-semibold">{npr(b.due)}</p>
        <p className={cn('text-[11px] font-medium', late ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400')}>{when(b)}</p>
      </div>
      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setPayBillId(b.id)}>{t('dashboard.pay', { defaultValue: 'Pay' })}</Button>
    </li>
  );

  return (
    <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <AlarmClock className="h-4 w-4 text-primary" />{t('dashboard.billsToPay', { defaultValue: 'Bills to pay' })}
        </h2>
        <Link to="/purchase" className="text-xs font-medium text-primary hover:underline">{t('dashboard.allPurchaseBills', { defaultValue: 'All purchase bills →' })}</Link>
      </div>

      {totals.all.count === 0 ? (
        <p className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="h-4 w-4" />{t('dashboard.nothingToPay', { defaultValue: 'Nothing owed to vendors. All bills are paid.' })}
        </p>
      ) : (
        <>
          <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              ['overdue', t('dashboard.overdue', { defaultValue: 'Overdue' }), 'text-red-600 dark:text-red-400'],
              ['dueThisWeek', t('dashboard.dueThisWeek', { defaultValue: 'Due this week' }), 'text-amber-600 dark:text-amber-400'],
              ['later', t('dashboard.dueLater', { defaultValue: 'Due later' }), ''],
              ['noDueDate', t('dashboard.noDueDate', { defaultValue: 'No due date' }), 'text-muted-foreground'],
            ].map(([key, label, tone]) => (
              <div key={key} className="rounded-lg border bg-muted/20 px-3 py-2">
                <p className="text-[11px] text-muted-foreground">{label} · {totals[key].count}</p>
                <p className={cn('font-mono text-sm font-semibold', tone)}>{npr(totals[key].amount)}</p>
              </div>
            ))}
          </div>

          {overdue.length === 0 && dueThisWeek.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('dashboard.nothingDueSoon', { defaultValue: 'Nothing overdue or due this week.' })}</p>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {overdue.length > 0 && (
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-red-600 dark:text-red-400">{t('dashboard.overdue', { defaultValue: 'Overdue' })}</p>
                  <ul className="divide-y">{overdue.map((b) => row(b, true))}</ul>
                </div>
              )}
              {dueThisWeek.length > 0 && (
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-400">{t('dashboard.dueThisWeek', { defaultValue: 'Due this week' })}</p>
                  <ul className="divide-y">{dueThisWeek.map((b) => row(b, false))}</ul>
                </div>
              )}
            </div>
          )}
          {totals.noDueDate.count > 0 && (
            <p className="mt-3 text-xs text-muted-foreground">
              {t('dashboard.noDueDateHint', { count: totals.noDueDate.count, defaultValue: '{{count}} unpaid bill(s) have no due date — add one on the Purchase page to be reminded.' })}
            </p>
          )}
        </>
      )}

      <BillPaymentDialog
        kind="purchase"
        billId={payBillId}
        open={!!payBillId}
        onOpenChange={(o) => { if (!o) setPayBillId(null); }}
        onSaved={load}
        canPay
      />
    </section>
  );
}
