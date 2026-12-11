import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { vendorApi, clientApi, partyPaymentApi } from '@/api';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { RequiredNote } from '@/lib/useRequiredFields';

const npr = (v) => `NPR ${Number(v || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

// Transactions → Purchase Account (pay a vendor) / Sales Account (receive from
// a client): pick the party and see the cash still to pay / receive. The
// server spreads the amount over the opening balance, then the oldest bills.
// The figure is cash: TDS still to keep back (it goes to IRD) is shown apart.
export default function PartyPaymentFields({ kind, form, setForm, req }) {
  const { t } = useTranslation();
  const isVendor = kind === 'purchase';
  const { data: parties = [] } = useQuery({
    queryKey: [isVendor ? 'vendors' : 'clients'],
    queryFn: () => (isVendor ? vendorApi.list() : clientApi.list()).then((r) => r.data),
  });
  const { data: owed, isFetching } = useQuery({
    queryKey: ['party-outstanding', kind, form.party_id],
    queryFn: () => partyPaymentApi.outstanding(isVendor ? 'VENDOR' : 'CLIENT', form.party_id).then((r) => r.data),
    enabled: !!form.party_id,
  });
  const totalDue = owed?.totalDue || 0;
  const totalTds = owed?.totalTds || 0;
  const over = !!form.party_id && !!owed && !isFetching && Number(form.amount) > totalDue + 0.005;

  const cashDue = (p) => Number(p.balance?.cashDue ?? p.balance?.due ?? 0);
  const sorted = [...parties].sort((a, b) => (cashDue(b) > 0) - (cashDue(a) > 0) || a.name.localeCompare(b.name));

  return (
    <div className="space-y-2">
      <div>
        <Label className="text-xs font-medium">
          {isVendor ? t('partyPay.vendor', { defaultValue: 'Vendor *' }) : t('partyPay.client', { defaultValue: 'Client *' })}
        </Label>
        <Select value={form.party_id || undefined} onValueChange={(v) => setForm((f) => ({ ...f, party_id: v }))}>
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
        <div className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
          {isFetching && !owed ? (
            <span className="text-xs text-muted-foreground">{t('partyPay.loading', { defaultValue: 'Loading…' })}</span>
          ) : (
            <>
              <div className="font-semibold">
                {isVendor ? t('partyPay.toPay', { defaultValue: 'To pay' }) : t('partyPay.toReceive', { defaultValue: 'To receive' })}: {npr(totalDue)}
              </div>
              {totalTds > 0 && (
                <p className="text-[11px] text-muted-foreground">
                  {isVendor
                    ? t('partyPay.tdsKept', { amount: npr(totalTds), defaultValue: '{{amount}} TDS is kept back for IRD (not paid to the vendor).' })
                    : t('partyPay.tdsKeptByClient', { amount: npr(totalTds), defaultValue: '{{amount}} TDS is kept back by the client for IRD.' })}
                </p>
              )}
              <p className="text-[11px] text-muted-foreground">
                {t('partyPay.oldestFirst', { defaultValue: 'Goes to the opening balance first, then the oldest bills.' })}
              </p>
              {over && (
                <p className="text-[11px] text-red-600">
                  {t('partyPay.overOwed', { amount: npr(totalDue), defaultValue: 'More than is owed ({{amount}}). Advance payments are not recorded here.' })}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
