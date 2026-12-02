import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { billTds, round2 } from '@/lib/bills';
import { isQuotationExpired } from '@/lib/quotations';
import { TdsField, EMPTY_TDS, tdsRateOf, tdsError } from './TaxFields';

const npr = (v) => `NPR ${Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const localToday = () => new Date().toLocaleDateString('en-CA');

// "To Sale": the quotation becomes an udharo sales bill at the quoted prices.
// Optional: when the client should pay (shows in Money to collect) and TDS
// the client keeps back. A quotation past Valid Until needs a confirmation.
export default function ConvertQuotationDialog({ quotation, onClose, onConvert, busy }) {
  const { t } = useTranslation();
  const [dueDate, setDueDate] = useState('');
  const [tds, setTds] = useState({ ...EMPTY_TDS });
  const [acceptExpired, setAcceptExpired] = useState(false);
  const expired = isQuotationExpired(quotation);
  const total = Number(quotation.total_amount || 0);
  const vat = Number(quotation.vat_amount || 0);
  const tdsAmount = billTds({ total, vat, rate: tdsRateOf(tds) });
  const blocked = (expired && !acceptExpired) || !!tdsError(tds) || (dueDate && dueDate < localToday());

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('quotations.toSaleTitle', { defaultValue: 'Bill this quotation' })}</DialogTitle>
          <DialogDescription>
            {quotation.quotation_number} · {quotation.client_name} · {npr(total)}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          <p className="text-xs text-muted-foreground">
            {t('quotations.toSaleHint', { defaultValue: 'Creates an unpaid (udharo) sales bill at the quoted prices. Record the money with Receive Payment on the sale.' })}
          </p>

          {expired && (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
              <p className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                {t('quotations.expiredWarning', { date: String(quotation.valid_until).slice(0, 10), defaultValue: 'This quotation expired on {{date}}. Prices may have changed — edit it with a new Valid Until date, or bill it at the quoted prices anyway.' })}
              </p>
              <label className="mt-2 flex items-center gap-2 text-xs font-medium">
                <Checkbox checked={acceptExpired} onCheckedChange={(v) => setAcceptExpired(!!v)} />
                {t('quotations.billAnyway', { defaultValue: 'Bill it at the quoted prices anyway' })}
              </label>
            </div>
          )}

          <div className="space-y-1">
            <Label className="text-xs">{t('quotations.collectBy', { defaultValue: 'Collect by (due date, optional)' })}</Label>
            <Input type="date" className="h-9 text-sm" min={localToday()} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            {dueDate && dueDate < localToday() && <p className="text-xs text-destructive">{t('quotations.dueNotPast', { defaultValue: "The due date can't be in the past" })}</p>}
          </div>

          <TdsField kind="sales" value={tds} onChange={setTds} tds={tdsAmount} total={total} />
          {tdsAmount > 0 && (
            <p className="text-xs">{t('bills.customerPays', { defaultValue: 'Customer pays' })}: <strong>{npr(round2(total - tdsAmount))}</strong></p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t('quotations.cancel', { defaultValue: 'Cancel' })}</Button>
          <Button
            disabled={!!blocked || busy}
            onClick={() => onConvert({
              ...(dueDate ? { dueDate } : {}),
              ...(tdsRateOf(tds) > 0 ? { tdsRate: tdsRateOf(tds) } : {}),
              ...(expired ? { acceptExpired: true } : {}),
            })}
          >
            {busy ? t('quotations.converting', { defaultValue: 'Converting...' }) : t('quotations.createBill', { defaultValue: 'Create sales bill' })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
