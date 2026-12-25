import { useTranslation } from 'react-i18next';
import { TDS_RATE_PRESETS, TDS_MAX_RATE } from '@easy-books/shared';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import InfoTip from '@/components/shared/InfoTip';
import { SmartNumberInput } from '@/components/ui/smart-number-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { PAYMENT_METHODS, round2 } from '@/lib/bills';
import { paymentMethodLabel } from './PayNowSection';
import { BankAccountSelect, useBankAccounts } from './BankAccountSelect';

const npr = (n) => `NPR ${round2(n).toLocaleString()}`;

// TDS on a bill — value: { choice: 'NONE' | '1.5' | '10' | '15' | 'CUSTOM', custom: '' }.
// kind 'purchase': we keep it back from the vendor. 'sales': the customer keeps it back from us.
export const EMPTY_TDS = { choice: 'NONE', custom: '', touched: false };

export function tdsRateOf(value) {
  if (!value || value.choice === 'NONE') return 0;
  return value.choice === 'CUSTOM' ? Number(value.custom) || 0 : Number(value.choice);
}

export function tdsError(value) {
  if (value?.choice !== 'CUSTOM') return null;
  const rate = Number(value.custom);
  return value.custom === '' || !Number.isFinite(rate) || rate <= 0 || rate > TDS_MAX_RATE ? 'tdsRateInvalid' : null;
}

export function TdsField({ kind, value, onChange, tds, total }) {
  const { t } = useTranslation();
  const isSale = kind === 'sales';
  const presetLabel = (p) => t(`bills.tdsPreset${String(p.rate).replace('.', '_')}`, { defaultValue: p.label });
  const error = tdsError(value);
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">
        {isSale
          ? t('bills.tdsSaleLabel', { defaultValue: 'TDS kept back by the customer' })
          : t('bills.tdsPurchaseLabel', { defaultValue: 'TDS to keep back (tax deducted at source)' })}
        {' '}<InfoTip tip={isSale ? 'tdsSale' : 'tdsPurchase'} />
      </Label>
      <div className="flex gap-2">
        <Select value={value.choice} onValueChange={(choice) => onChange({ ...value, choice, touched: true })}>
          <SelectTrigger className="h-9 text-sm flex-1"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="NONE">{t('bills.tdsNone', { defaultValue: 'No TDS' })}</SelectItem>
            {TDS_RATE_PRESETS.map((p) => (
              <SelectItem key={p.rate} value={String(p.rate)}>{p.rate}% — {presetLabel(p)}</SelectItem>
            ))}
            <SelectItem value="CUSTOM">{t('bills.tdsCustom', { defaultValue: 'Other rate…' })}</SelectItem>
          </SelectContent>
        </Select>
        {value.choice === 'CUSTOM' && (
          <div className="relative w-24">
            <SmartNumberInput className="h-9 text-sm pr-6" value={value.custom} onChange={(e) => onChange({ ...value, custom: e.target.value, touched: true })} />
            <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">%</span>
          </div>
        )}
      </div>
      {error && <p className="text-xs text-destructive">{t('bills.tdsRateInvalid', { max: TDS_MAX_RATE, defaultValue: 'Enter a TDS rate between 0 and {{max}}%' })}</p>}
      {tds > 0 && !error && (
        <p className="text-xs text-muted-foreground">
          {isSale
            ? t('bills.tdsSaleHint', { tds: npr(tds), net: npr(total - tds), defaultValue: 'TDS {{tds}} (on the amount before VAT) — the customer pays {{net}}.' })
            : t('bills.tdsPurchaseHint', { tds: npr(tds), net: npr(total - tds), defaultValue: 'TDS {{tds}} (on the amount before VAT) — the vendor is paid {{net}}; deposit the TDS with IRD.' })}
        </p>
      )}
      {!isSale && (
        <p className="text-[11px] text-muted-foreground">
          {t('bills.tdsPurchaseRule', { defaultValue: 'Usually 1.5% for services or contracts from a VAT-registered supplier, 15% from a PAN-only supplier. Ordinary stock purchases normally have no TDS.' })}
        </p>
      )}
    </div>
  );
}

// Import: customs duty and VAT paid at customs, from the customs declaration
// (Pragyapan Patra). value: { enabled, duty, vat, declaration_number, method }.
export const EMPTY_CUSTOMS = { enabled: false, duty: '', vat: '', declaration_number: '', method: 'BANK_TRANSFER', bank_account_id: '' };

export function customsError(value) {
  if (!value?.enabled) return null;
  const duty = value.duty === '' ? 0 : Number(value.duty);
  const vat = value.vat === '' ? 0 : Number(value.vat);
  if (!Number.isFinite(duty) || duty < 0 || !Number.isFinite(vat) || vat < 0) return 'customsInvalid';
  if (duty === 0 && vat === 0) return 'customsEmpty';
  return null;
}

// Inside the Import box the customs fields are always shown: empty = none paid yet.
export function importCustomsError(value) {
  if (!value || (num0(value.duty) === 0 && num0(value.vat) === 0)) return null;
  return customsError({ ...value, enabled: true });
}
export function importCustomsPayload(value) {
  if (!value || (num0(value.duty) === 0 && num0(value.vat) === 0)) return undefined;
  return customsPayload({ ...value, enabled: true });
}
const num0 = (v) => (v === '' || v === undefined || v === null ? 0 : Number(v) || 0);

export function customsPayload(value) {
  if (!value?.enabled || customsError(value)) return undefined;
  return {
    duty: round2(value.duty || 0),
    vat: round2(value.vat || 0),
    ...(value.declaration_number.trim() ? { declarationNumber: value.declaration_number.trim() } : {}),
    paymentMethod: value.method,
    // The bank customs was paid from (its balance goes down, not a shared "Bank").
    ...(value.method !== 'CASH' && value.bank_account_id ? { bankAccountId: value.bank_account_id } : {}),
  };
}

// embedded: inside the Import (CIF) box — no switch of its own, fields always shown.
export function CustomsSection({ value, onChange, embedded = false }) {
  const { t } = useTranslation();
  const banks = useBankAccounts();
  const set = (patch) => onChange({ ...value, ...patch });
  const error = embedded ? importCustomsError(value) : customsError(value);
  return (
    <div className={embedded ? 'space-y-2' : 'rounded-lg border p-2.5 space-y-2'}>
      {!embedded && (
        <div className="flex items-center gap-3">
          <Switch checked={value.enabled} onCheckedChange={(enabled) => set({ enabled })} />
          <Label className="text-sm">{t('bills.customsToggle', { defaultValue: 'Import — customs paid' })}</Label>
        </div>
      )}
      {(embedded || value.enabled) && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label className="text-xs">{t('bills.customsDuty', { defaultValue: 'Customs duty (NPR)' })}</Label>
              <SmartNumberInput className="h-8 text-sm" value={value.duty} onChange={(e) => set({ duty: e.target.value })} />
            </div>
            <div>
              <Label className="text-xs">{t('bills.customsVat', { defaultValue: 'VAT paid at customs (NPR)' })}</Label>
              <SmartNumberInput className="h-8 text-sm" value={value.vat} onChange={(e) => set({ vat: e.target.value })} />
            </div>
            <div>
              <Label className="text-xs">{t('bills.customsDeclaration', { defaultValue: 'Declaration (Pragyapan Patra) no.' })}</Label>
              <Input className="h-8 text-sm" value={value.declaration_number} onChange={(e) => set({ declaration_number: e.target.value })} />
            </div>
            <div>
              <Label className="text-xs">{t('bills.customsPaidBy', { defaultValue: 'Paid to customs by' })}</Label>
              <Select value={value.method} onValueChange={(method) => set({ method })}>
                <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PAYMENT_METHODS.map((m) => <SelectItem key={m} value={m}>{paymentMethodLabel(t, m)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {value.method !== 'CASH' && (
              <BankAccountSelect
                className="col-span-2"
                banks={banks}
                value={value.bank_account_id || ''}
                onChange={(id) => onChange({ ...value, bank_account_id: id })}
                label={t('banks.paidFrom', { defaultValue: 'Paid from' })}
              />
            )}
          </div>
          <p className="text-[11px] text-muted-foreground">
            {t('bills.customsHint', { defaultValue: 'Enter the amounts from your customs declaration. Duty is added to the cost of the goods; VAT paid at customs is claimable like purchase VAT. The supplier is still owed only the bill.' })}
          </p>
          {error && (
            <p className="text-xs text-destructive">
              {error === 'customsEmpty'
                ? t('bills.customsEmpty', { defaultValue: 'Enter the customs duty or VAT, or switch this off' })
                : t('bills.customsInvalid', { defaultValue: 'Customs amounts must be 0 or more' })}
            </p>
          )}
        </>
      )}
    </div>
  );
}
