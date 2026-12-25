import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { vendorApi, clientApi, partyPaymentApi } from '@/api';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { RequiredNote } from '@/lib/useRequiredFields';
import { cn } from '@/lib/utils';
import { partyAllocations, vatCreditLeftUnpaid } from '@/lib/partyPayment';
import { LockMark } from '@/components/PlanLock';
import { useModules } from '@/lib/useModules';
import InfoTip from '@/components/shared/InfoTip';

const npr = (v) => `NPR ${Number(v || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

// Transactions → Purchase Account (pay a vendor) / Sales Account (receive from
// a client): pick the party, tick the bills (and opening balance) this money is
// for, then Full (every ticked bill in full) or Part (the typed amount, spread
// over the ticked bills oldest first). Figures are cash: TDS still to keep
// back (it goes to IRD) is shown apart.
export default function PartyPaymentFields({ kind, form, setForm, req }) {
  const { t } = useTranslation();
  const isVendor = kind === 'purchase';
  // Several bills in one payment is a Standard feature; Basic pays one at a time.
  const multi = useModules().has('FEATURE_PARTY_PAYMENTS');
  const { data: parties = [] } = useQuery({
    queryKey: [isVendor ? 'vendors' : 'clients'],
    queryFn: () => (isVendor ? vendorApi.list() : clientApi.list()).then((r) => r.data),
  });
  const { data: owed, isFetching } = useQuery({
    queryKey: ['party-outstanding', kind, form.party_id],
    queryFn: () => partyPaymentApi.outstanding(isVendor ? 'VENDOR' : 'CLIENT', form.party_id).then((r) => r.data),
    enabled: !!form.party_id,
  });
  const totalTds = owed?.totalTds || 0;
  const items = owed?.items || [];
  // Nothing ticked yet (party just chosen): tick everything owed.
  useEffect(() => {
    if (owed && form.picked == null) setForm((f) => ({ ...f, picked: multi ? owed.items.map((i) => i.id) : owed.items.slice(0, 1).map((i) => i.id) }));
  }, [owed, form.picked, setForm, multi]);
  const mode = form.pay_mode || 'FULL';
  const plan = partyAllocations(items, form.picked || [], mode, form.amount);
  // VAT purchases this payment leaves unpaid keep their VAT credit only if paid in full by their deadline.
  const vatAtRisk = isVendor ? vatCreditLeftUnpaid(items, form.picked || [], plan) : [];
  // Full: the amount is what the ticked bills owe.
  useEffect(() => {
    if (mode === 'FULL' && owed && plan.total !== undefined && String(plan.total) !== String(form.amount)) {
      setForm((f) => ({ ...f, amount: plan.total ? String(plan.total) : '' }));
    }
  }, [mode, owed, plan.total, form.amount, setForm]);
  const toggle = (id) => setForm((f) => {
    const cur = f.picked || [];
    if (!multi) return { ...f, picked: cur.includes(id) ? [] : [id] };
    return { ...f, picked: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] };
  });
  const day = (d) => (d ? String(d).slice(0, 10) : '');

  const cashDue = (p) => Number(p.balance?.cashDue ?? p.balance?.due ?? 0);
  const sorted = [...parties].sort((a, b) => (cashDue(b) > 0) - (cashDue(a) > 0) || a.name.localeCompare(b.name));

  return (
    <div className="space-y-2">
      <div>
        <Label className="text-xs font-medium">
          {isVendor ? t('partyPay.vendor', { defaultValue: 'Vendor *' }) : t('partyPay.client', { defaultValue: 'Client *' })}
        </Label>
        <Select value={form.party_id || undefined} onValueChange={(v) => setForm((f) => ({ ...f, party_id: v, picked: null }))}>
          <SelectTrigger className="h-9 mt-1 text-sm" aria-invalid={req.invalid('party', !form.party_id)}>
            <SelectValue placeholder={isVendor ? t('partyPay.pickVendor', { defaultValue: 'Choose the vendor you paid' }) : t('partyPay.pickClient', { defaultValue: 'Choose the client who paid' })} />
          </SelectTrigger>
          <SelectContent>
            {sorted.map((p) => {
              const due = cashDue(p);
              return (
                <SelectItem key={p.id} value={p.id} disabled={due <= 0}>
                  {p.name} — {due > 0 ? npr(due) : t('partyPay.nothingOwed', { defaultValue: 'nothing owed' })}
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
        <RequiredNote show={req.invalid('party', !form.party_id)} />
      </div>

      {form.party_id && (
        <div className="rounded-md border bg-muted/40 px-3 py-2 text-sm space-y-2">
          {isFetching && !owed ? (
            <span className="text-xs text-muted-foreground">{t('partyPay.loading', { defaultValue: 'Loading…' })}</span>
          ) : (
            <>
              <p className="text-xs font-semibold">
                {isVendor ? t('partyPay.whichBillsPay', { defaultValue: 'Which bills are you paying?' }) : t('partyPay.whichBillsReceive', { defaultValue: 'Which bills is this for?' })}
              </p>
              <div className="max-h-44 overflow-y-auto divide-y rounded border bg-background">
                {items.map((i) => (
                  <label key={i.id} className="flex items-center gap-2 px-2 py-1.5 cursor-pointer hover:bg-muted/50">
                    <input type="checkbox" checked={(form.picked || []).includes(i.id)} onChange={() => toggle(i.id)} />
                    <span className="flex-1 text-xs">
                      {i.number || t('partyPay.opening', { defaultValue: 'Opening balance' })}
                      {i.dateAd ? <span className="text-muted-foreground"> · {day(i.dateAd)}</span> : null}
                    </span>
                    <span className="text-xs font-mono">{npr(i.due)}</span>
                  </label>
                ))}
              </div>
              {!multi && items.length > 1 && (
                <p className="text-[11px] text-muted-foreground">
                  {t('partyPay.oneAtATime', { defaultValue: 'Your plan pays one bill at a time. Paying several bills together is in the Standard plan.' })}<LockMark feature="FEATURE_PARTY_PAYMENTS" />
                </p>
              )}
              <div role="radiogroup" className="grid grid-cols-2 gap-2">
                {[['FULL', isVendor ? t('partyPay.payFull', { defaultValue: 'Pay in full' }) : t('partyPay.receiveFull', { defaultValue: 'Received in full' })],
                  ['PART', isVendor ? t('partyPay.payPart', { defaultValue: 'Pay part' }) : t('partyPay.receivePart', { defaultValue: 'Part received' })]].map(([k, label]) => (
                  <button key={k} type="button" role="radio" aria-checked={mode === k}
                    onClick={() => setForm((f) => ({ ...f, pay_mode: k, ...(k === 'PART' ? { amount: '' } : {}) }))}
                    className={cn('rounded-md border px-2 py-1.5 text-xs font-medium', mode === k ? 'border-primary bg-primary/10 ring-1 ring-primary' : 'hover:bg-muted')}>
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-muted-foreground">{t('partyPay.tickedTotal', { defaultValue: 'Ticked bills owe' })}</span>
                <span className="font-mono font-semibold">{npr(plan.total ?? 0)}</span>
              </div>
              {mode === 'PART' && !plan.error && (
                <p className="text-[11px] text-muted-foreground">{t('partyPay.partSpread', { defaultValue: 'Goes to the ticked bills, oldest first.' })}</p>
              )}
              {isVendor && vatAtRisk.length > 0 && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300">
                  {t('partyPay.vatAtRisk', { bills: vatAtRisk.map((b) => `${b.number} (${b.deadline})`).join(', '), defaultValue: 'Still not paid in full after this: {{bills}}. Pay each in full by the date shown to keep its VAT credit.' })}
                  {' '}<InfoTip tip="partPayVat" />
                </p>
              )}
              {plan.error === 'pickBill' && <p className="text-[11px] text-red-600">{t('partyPay.pickBill', { defaultValue: 'Tick at least one bill.' })}</p>}
              {plan.error === 'over' && (
                <p className="text-[11px] text-red-600">
                  {t('partyPay.overTicked', { amount: npr(plan.total), defaultValue: 'More than the ticked bills owe ({{amount}}). Advance payments are not recorded here.' })}
                </p>
              )}
              {totalTds > 0 && (
                <p className="text-[11px] text-muted-foreground">
                  {isVendor
                    ? t('partyPay.tdsKept', { amount: npr(totalTds), defaultValue: '{{amount}} TDS is kept back for IRD (not paid to the vendor).' })
                    : t('partyPay.tdsKeptByClient', { amount: npr(totalTds), defaultValue: '{{amount}} TDS is kept back by the client for IRD.' })}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
