import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { purchaseApi } from '@/api';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import BillPaymentDialog from '../shared/BillPaymentDialog';

const npr = (v) => `NPR ${Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const fmtDate = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

// 180-day input VAT rule (VAT Act s.17(9)): unpaid VAT purchase bills within
// 30 days of their VAT claim deadline (pay them in full in time or the input
// VAT is lost), and the credit already lost this fiscal year. Hidden when
// there is nothing to show, or for roles that can't see it.
export default function VatCreditRisk() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [billId, setBillId] = useState(null);

  const load = () => purchaseApi.vatCreditAtRisk().then((r) => setData(r.data)).catch(() => setData(null));
  useEffect(() => { load(); }, []);

  if (!data || (data.totals.atRiskCount === 0 && data.totals.lostCount === 0)) return null;
  const { atRisk, totals } = data;

  const when = (b) => {
    if (b.daysLeft < 0) return t('dashboard.vatCreditEnded', { defaultValue: 'Claim period ended' });
    if (b.daysLeft === 0) return t('dashboard.vatCreditLastDay', { defaultValue: 'Last day today' });
    return t('dashboard.vatCreditDaysLeft', { count: b.daysLeft, defaultValue: '{{count}} day(s) left' });
  };

  return (
    <section className="rounded-xl border border-red-200 bg-card p-5 shadow-sm dark:border-red-500/30">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <ShieldAlert className="h-4 w-4 text-red-600 dark:text-red-400" />
          {t('dashboard.vatCreditTitle', { defaultValue: 'VAT credit at risk (180-day rule)' })}
        </h2>
        <Link to="/purchase" className="text-xs font-medium text-primary hover:underline">
          {t('dashboard.allPurchaseBills', { defaultValue: 'All purchase bills →' })}
        </Link>
      </div>
      <p className="mb-3 text-xs text-muted-foreground">
        {t('dashboard.vatCreditExplain', { defaultValue: 'A VAT bill not paid in full within 180 days of its date (or the period in a written credit agreement) loses its input VAT credit. Paying later does not bring it back.' })}
      </p>
      <div className="mb-3 grid grid-cols-2 gap-2">
        <div className="rounded-lg border bg-muted/20 px-3 py-2">
          <p className="text-[11px] text-muted-foreground">{t('dashboard.vatCreditAtRisk', { defaultValue: 'At risk (30 days)' })} · {totals.atRiskCount}</p>
          <p className="font-mono text-sm font-semibold text-amber-700 dark:text-amber-400">{npr(totals.atRiskVat)}</p>
        </div>
        <div className="rounded-lg border bg-muted/20 px-3 py-2">
          <p className="text-[11px] text-muted-foreground">{t('dashboard.vatCreditLostFY', { fy: totals.fiscalYear, defaultValue: 'Lost in FY {{fy}}' })} · {totals.lostCount}</p>
          <p className="font-mono text-sm font-semibold text-red-600 dark:text-red-400">{npr(totals.lostVat)}</p>
        </div>
      </div>
      {atRisk.length > 0 && (
        <ul className="divide-y">
          {atRisk.map((b) => (
            <li key={b.id} className="flex items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{b.vendorName}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {b.orderNumber} · {t('dashboard.vatCreditPayBy', { date: fmtDate(b.deadline), defaultValue: 'pay by {{date}}' })} · {t('dashboard.vatCreditDue', { amount: npr(b.due), defaultValue: 'owed {{amount}}' })}
                </p>
              </div>
              <div className="text-right">
                <p className="font-mono text-sm font-semibold">{t('dashboard.vatCreditVat', { amount: npr(b.vat), defaultValue: 'VAT {{amount}}' })}</p>
                <p className={cn('text-[11px] font-medium', b.daysLeft <= 7 ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400')}>{when(b)}</p>
              </div>
              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => {
                if (b.vendorId) navigate(`/transactions?pay=purchase&party=${b.vendorId}&bill=${b.id}`);
                else setBillId(b.id);
              }}>
                {t('dashboard.pay', { defaultValue: 'Pay' })}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <BillPaymentDialog
        kind="purchase"
        billId={billId}
        open={!!billId}
        onOpenChange={(o) => { if (!o) setBillId(null); }}
        onSaved={load}
        canPay
      />
    </section>
  );
}
