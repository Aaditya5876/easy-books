import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { AlarmClock, HandCoins, CheckCircle2 } from 'lucide-react';
import { purchaseApi, salesApi } from '@/api';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import BillPaymentDialog from '../shared/BillPaymentDialog';

const npr = (v) => `NPR ${Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const fmtDate = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

// Dashboard reminders, overdue first then due in the next 7 days, each with
// a button that records the payment right here.
//   kind 'pay'     — purchase bills JBL still has to pay (Record Payment)
//   kind 'collect' — sales money clients still owe (Receive Payment)
export default function BillsDue({ kind }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isPay = kind === 'pay';
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [billId, setBillId] = useState(null);

  const load = () => (isPay ? purchaseApi.toPay() : salesApi.toCollect())
    .then((r) => { setData(r.data); setFailed(false); })
    .catch(() => setFailed(true));
  useEffect(() => { load(); }, [kind]);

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
        <p className="truncate text-sm font-medium">{isPay ? b.vendorName : b.clientName}</p>
        <p className="truncate text-xs text-muted-foreground">
          {isPay ? b.orderNumber : b.invoiceNumber}{b.vendorBillNumber ? ` · ${b.vendorBillNumber}` : ''} · {fmtDate(b.dueDate)}
        </p>
      </div>
      <div className="text-right">
        <p className="font-mono text-sm font-semibold">{npr(b.due)}</p>
        <p className={cn('text-[11px] font-medium', late ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400')}>{when(b)}</p>
      </div>
      {/* Paid / received in Transactions with this bill ticked (no saved party: the Payments box explains). */}
      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => {
        const party = isPay ? b.vendorId : b.clientId;
        if (party) navigate(`/transactions?pay=${isPay ? 'purchase' : 'sales'}&party=${party}&bill=${b.id}`);
        else setBillId(b.id);
      }}>
        {isPay ? t('dashboard.pay', { defaultValue: 'Pay' }) : t('dashboard.receive', { defaultValue: 'Receive' })}
      </Button>
    </li>
  );

  const Icon = isPay ? AlarmClock : HandCoins;
  return (
    <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Icon className="h-4 w-4 text-primary" />
          {isPay ? t('dashboard.billsToPay', { defaultValue: 'Bills to pay' }) : t('dashboard.moneyToCollect', { defaultValue: 'Money to collect' })}
        </h2>
        <Link to={isPay ? '/purchase' : '/sales'} className="text-xs font-medium text-primary hover:underline">
          {isPay ? t('dashboard.allPurchaseBills', { defaultValue: 'All purchase bills →' }) : t('dashboard.allSalesBills', { defaultValue: 'All sales bills →' })}
        </Link>
      </div>

      {totals.all.count === 0 ? (
        <p className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="h-4 w-4" />
          {isPay
            ? t('dashboard.nothingToPay', { defaultValue: 'Nothing owed to vendors. All bills are paid.' })
            : t('dashboard.nothingToCollect', { defaultValue: 'No client owes you anything. All bills are paid.' })}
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
              {isPay
                ? t('dashboard.noDueDateHint', { count: totals.noDueDate.count, defaultValue: '{{count}} unpaid bill(s) have no due date — add one on the Purchase page to be reminded.' })
                : t('dashboard.noDueDateHintSales', { count: totals.noDueDate.count, defaultValue: '{{count}} unpaid sale(s) have no due date — add one on the Sales page to be reminded.' })}
            </p>
          )}
        </>
      )}

      <BillPaymentDialog
        kind={isPay ? 'purchase' : 'sales'}
        billId={billId}
        open={!!billId}
        onOpenChange={(o) => { if (!o) setBillId(null); }}
        onSaved={load}
        canPay
      />
    </section>
  );
}
