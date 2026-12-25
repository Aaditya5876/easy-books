import { useTranslation } from 'react-i18next';
import { PAYMENT_TERMS, CREDIT_DAYS_MAX, CREDIT_DAYS_MIN } from '@easy-books/shared';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import InfoTip from '@/components/shared/InfoTip';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

// i18n keys of each term (vendors.paymentTerm.* — shared by vendors and clients).
const TERM_KEYS = {
  Immediate: 'immediate', 'NET-15': 'net15', 'NET-30': 'net30', 'NET-45': 'net45', 'NET-60': 'net60',
  'NET-90': 'net90', 'NET-180': 'net180', CUSTOM: 'custom',
};

export const termLabel = (t, term) => t(`vendors.paymentTerm.${TERM_KEYS[term] || term}`, { defaultValue: term === 'CUSTOM' ? 'Custom (agreed days)' : term });

// A party's terms in words: "NET-30", or "Custom (agreed days) · 240 days".
export const termsText = (t, party) => (party?.payment_terms === 'CUSTOM' && party?.credit_days
  ? `${termLabel(t, 'CUSTOM')} · ${t('vendors.creditDaysCount', { count: party.credit_days, defaultValue: '{{count}} days' })}`
  : termLabel(t, party?.payment_terms));

// Payment terms on a vendor / client form: the terms (Standard plan), the
// agreed days for custom terms, and the date of a written credit agreement.
// For a vendor that date matters for VAT (VAT Act s.17(9)): input VAT is lost
// on a bill not paid in full within 180 days — unless an agreement made
// before the bill gives longer. `value` / `onChange` use the form's
// snake_case keys: payment_terms, credit_days, credit_agreement_date.
export default function CreditTermsFields({ value, onChange, termsOn, kind = 'vendor' }) {
  const { t } = useTranslation();
  const set = (patch) => onChange({ ...value, ...patch });
  const custom = value.payment_terms === 'CUSTOM';
  return (
    <>
      {termsOn && (
        <div className="space-y-1">
          <Label className="text-xs font-medium">{t('vendors.paymentTerms', { defaultValue: 'Payment Terms' })} <InfoTip tip={kind === 'vendor' ? 'vendorTerms' : 'clientTerms'} /></Label>
          <Select value={value.payment_terms || 'Immediate'} onValueChange={(v) => set({ payment_terms: v, ...(v === 'CUSTOM' ? {} : { credit_days: '' }) })}>
            <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
            <SelectContent>
              {PAYMENT_TERMS.map((term) => <SelectItem key={term} value={term}>{termLabel(t, term)}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      )}
      {termsOn && custom && (
        <div className="space-y-1">
          <Label className="text-xs font-medium" htmlFor={`${kind}-credit-days`}>{t('vendors.creditDays', { defaultValue: 'Agreed days to pay' })}</Label>
          <Input
            id={`${kind}-credit-days`} type="number" inputMode="numeric" min={CREDIT_DAYS_MIN} max={CREDIT_DAYS_MAX} step={1}
            className="h-9 text-sm" value={value.credit_days ?? ''}
            onChange={(e) => set({ credit_days: e.target.value })}
            placeholder={t('vendors.creditDaysPlaceholder', { defaultValue: 'e.g. 240' })}
          />
        </div>
      )}
      <div className="space-y-1">
        <Label className="text-xs font-medium" htmlFor={`${kind}-agreement-date`}>{t('vendors.creditAgreementDate', { defaultValue: 'Written credit agreement date' })} <span className="text-muted-foreground">({t('vendors.optional', { defaultValue: 'optional' })})</span> <InfoTip tip="creditAgreement" /></Label>
        <Input
          id={`${kind}-agreement-date`} type="date" className="h-9 text-sm"
          value={value.credit_agreement_date ? String(value.credit_agreement_date).slice(0, 10) : ''}
          onChange={(e) => set({ credit_agreement_date: e.target.value })}
        />
        {kind === 'vendor' && (
          <p className="text-[11px] text-muted-foreground">
            {t('vendors.creditAgreementHint', { defaultValue: 'VAT rule: a VAT bill not paid in full within 180 days loses its VAT credit. A written agreement signed before the bill, giving longer credit, moves that deadline. Attach the signed agreement below.' })}
          </p>
        )}
      </div>
    </>
  );
}

// Form values → API body: days only for custom terms; '' dates → null.
export function creditTermsPayload(form) {
  const custom = form.payment_terms === 'CUSTOM';
  return {
    credit_days: custom && form.credit_days !== '' && form.credit_days != null ? Number(form.credit_days) : null,
    credit_agreement_date: form.credit_agreement_date ? String(form.credit_agreement_date).slice(0, 10) : null,
  };
}
