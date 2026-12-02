import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { billDue, billStatusKey, isBillOverdue } from '@/lib/bills';

const STYLES = {
  PENDING: 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  PARTIAL: 'bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-500/30',
  PAID: 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
  CANCELLED: 'bg-muted text-muted-foreground',
  RETURNED: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-500/15 dark:text-slate-300 dark:border-slate-500/30',
};

const LABELS = { PENDING: 'Unpaid', PARTIAL: 'Partially paid', PAID: 'Paid', CANCELLED: 'Cancelled', RETURNED: 'Returned' };

// Unpaid / Partially paid / Paid — always worked out from Total vs Paid.
export default function BillStatusBadge({ bill }) {
  const { t } = useTranslation();
  const key = billStatusKey(bill);
  return (
    <Badge variant="outline" className={STYLES[key]}>
      {t(`bills.status${key}`, { defaultValue: LABELS[key] })}
    </Badge>
  );
}

export function billStatusLabel(t, bill) {
  const key = billStatusKey(bill);
  return t(`bills.status${key}`, { defaultValue: LABELS[key] });
}

// Under the status: when what is still owed is due — red "Overdue" once the
// date has passed. Nothing when nothing is owed or there is no due date.
export function BillDueDate({ bill }) {
  const { t } = useTranslation();
  if (!bill?.due_date || billDue(bill) <= 0.005 || billStatusKey(bill) === 'CANCELLED') return null;
  const date = new Date(bill.due_date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return isBillOverdue(bill)
    ? <div className="mt-1 text-[11px] font-semibold text-red-600 dark:text-red-400">{t('bills.overdueSince', { date, defaultValue: 'Overdue · due {{date}}' })}</div>
    : <div className="mt-1 text-[11px] text-muted-foreground">{t('bills.dueOn', { date, defaultValue: 'Due {{date}}' })}</div>;
}
