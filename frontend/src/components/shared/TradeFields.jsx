import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SmartNumberInput } from '@/components/ui/smart-number-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { round2 } from '@/lib/bills';
import { BankAccountSelect, useBankAccounts } from './BankAccountSelect';
import { CustomsSection } from './TaxFields';

// Helpers (EMPTY_TRADE, tradePayload…) live in lib/trade.js.
export { EMPTY_TRADE, CURRENCIES, PRICE_TERMS, CHARGE_KINDS, isForeign, tradeRate, chargesTotal, tradeError, tradePayload, nprLineTotals } from '@/lib/trade';
import { CURRENCIES, PRICE_TERMS, CHARGE_KINDS, isForeign, tradeRate, chargesTotal, tradeError, nprLineTotals } from '@/lib/trade';

export function tradeErrorText(t, error) {
  if (error === 'tradeCurrency') return t('trade.errCurrency', { defaultValue: 'Enter a 3-letter currency code (e.g. USD)' });
  if (error === 'tradeRate') return t('trade.errRate', { defaultValue: 'Enter the exchange rate (NPR for 1 unit)' });
  if (error === 'tradeCharge') return t('trade.errCharge', { defaultValue: 'Each cost needs an amount — or remove the row' });
  return null;
}

const VAT_RATE = 0.13;
const num = (v) => (v === '' || v === null || v === undefined ? 0 : Number(v));
const chargeOf = (v, kind) => round2(v.charges.filter((c) => c.kind === kind).reduce((s, c) => s + num(c.amount), 0));

export const chargeLabel = (t, kind) => ({
  FREIGHT: t('trade.kindFreight', { defaultValue: 'Freight' }),
  INSURANCE: t('trade.kindInsurance', { defaultValue: 'Insurance' }),
  CLEARING: t('trade.kindClearing', { defaultValue: 'Clearing / agent fee' }),
  LEGAL: t('trade.kindLegal', { defaultValue: 'Legal / documentation fee' }),
  TRANSPORT: t('trade.kindTransport', { defaultValue: 'Local transport' }),
  BANK: t('trade.kindBank', { defaultValue: 'Bank / LC charges' }),
  OTHER: t('trade.kindOther', { defaultValue: 'Other cost' }),
}[kind] || kind);

export const termsLabel = (t, terms) => ({
  EXW: t('trade.termsEXW', { defaultValue: 'EXW — ex works' }),
  FOB: t('trade.termsFOB', { defaultValue: 'FOB — freight & insurance not included' }),
  CFR: t('trade.termsCFR', { defaultValue: 'CFR — freight included' }),
  CIF: t('trade.termsCIF', { defaultValue: 'CIF — freight & insurance included' }),
}[terms] || terms);

const npr = (n) => `NPR ${round2(n).toLocaleString()}`;

// kind 'purchase' (Import: CIF / landed cost, with customs) or 'sales' (Export).
// lines: the bill's items [{ description, quantity, total }] in the bill's currency.
export default function TradeSection({ kind, value, onChange, customs, onCustomsChange, lines = [] }) {
  const { t } = useTranslation();
  const banks = useBankAccounts();
  const isImport = kind === 'purchase';
  const set = (patch) => onChange({ ...value, ...patch });
  const setCharge = (i, patch) => set({ charges: value.charges.map((c, n) => (n === i ? { ...c, ...patch } : c)) });
  const foreign = isForeign(value);
  const rate = tradeRate(value);
  const foreignTotal = round2(lines.reduce((s, i) => s + (Number(i.total) || 0), 0));
  const goods = round2(nprLineTotals(lines, value).reduce((s, x) => s + x, 0));
  const costs = chargesTotal(value);
  const duty = isImport ? num(customs?.duty) : 0;
  // What customs values the goods at: CIF (freight + insurance added when the price leaves them out).
  const cif = round2(goods + (value.terms === 'CIF' ? 0 : value.terms === 'CFR' ? chargeOf(value, 'INSURANCE') : chargeOf(value, 'FREIGHT') + chargeOf(value, 'INSURANCE')));
  const landed = round2(goods + duty + costs);
  const error = tradeError(value);

  return (
    <div className="rounded-lg border p-2.5 space-y-2">
      <label className="flex items-center gap-2 cursor-pointer">
        <Checkbox checked={value.enabled} onCheckedChange={(c) => set({ enabled: !!c })} />
        <span className="text-sm font-medium">
          {isImport ? t('trade.importToggle', { defaultValue: 'Import (CIF / landed cost)' }) : t('trade.exportToggle', { defaultValue: 'Export' })}
        </span>
      </label>
      {value.enabled && (
        <>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <Label className="text-xs">{t('trade.currency', { defaultValue: 'Currency' })}</Label>
              <Input className="h-8 text-sm uppercase" list="trade-currencies" maxLength={3} value={value.currency}
                onChange={(e) => set({ currency: e.target.value.toUpperCase().replace(/[^A-Z]/g, '') })} />
              <datalist id="trade-currencies">{CURRENCIES.map((c) => <option key={c} value={c} />)}</datalist>
            </div>
            {foreign && (
              <>
                <div>
                  <Label className="text-xs">{t('trade.rate', { currency: value.currency, defaultValue: 'NPR for 1 {{currency}}' })}</Label>
                  <SmartNumberInput className="h-8 text-sm" value={value.rate} onChange={(e) => set({ rate: e.target.value })} />
                </div>
                <div>
                  <Label className="text-xs">{t('trade.rateType', { defaultValue: 'Rate' })}</Label>
                  <Select value={value.rate_type} onValueChange={(rate_type) => set({ rate_type })}>
                    <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="FIXED">{t('trade.rateFixed', { defaultValue: 'Fixed (agreed)' })}</SelectItem>
                      <SelectItem value="FLOATING">{t('trade.rateFloating', { defaultValue: 'Floating (day of payment)' })}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </>
            )}
          </div>
          {foreign && (
            <p className="text-[11px] text-muted-foreground">
              {value.rate_type === 'FIXED'
                ? t('trade.rateFixedHint', { defaultValue: 'Fixed: the rate agreed in the deal — the bill is settled in NPR at this rate.' })
                : isImport
                  ? t('trade.rateFloatingHintImport', { defaultValue: 'Floating: each payment is made in {{currency}} at that day\'s rate; paying at a higher rate is an exchange loss, a lower one a gain.', currency: value.currency })
                  : t('trade.rateFloatingHintExport', { defaultValue: 'Floating: each receipt is in {{currency}} at that day\'s rate; a higher rate is an exchange gain, a lower one a loss.', currency: value.currency })}
              {' '}{t('trade.pricesIn', { currency: value.currency, defaultValue: 'Item prices below are in {{currency}}.' })}
            </p>
          )}
          <div className={`grid gap-2 ${isImport ? 'grid-cols-1' : 'grid-cols-2'}`}>
            <div>
              <Label className="text-xs">{t('trade.terms', { defaultValue: 'Price terms' })}</Label>
              <Select value={value.terms} onValueChange={(terms) => set({ terms })}>
                <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                <SelectContent>{PRICE_TERMS.map((p) => <SelectItem key={p} value={p}>{termsLabel(t, p)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            {!isImport && (
              <div>
                <Label className="text-xs">{t('trade.country', { defaultValue: 'Exported to (country)' })}</Label>
                <Input className="h-8 text-sm" value={value.country} onChange={(e) => set({ country: e.target.value })} />
              </div>
            )}
          </div>
          {!isImport && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">{t('trade.exportDeclaration', { defaultValue: 'Export declaration (Pragyapan Patra) no.' })}</Label>
                <Input className="h-8 text-sm" value={value.declaration_number} onChange={(e) => set({ declaration_number: e.target.value })} />
              </div>
              <div>
                <Label className="text-xs">{t('trade.declarationDate', { defaultValue: 'Declaration date' })}</Label>
                <Input type="date" className="h-8 text-sm" value={value.declaration_date} onChange={(e) => set({ declaration_date: e.target.value })} />
              </div>
            </div>
          )}

          {/* Customs duty + VAT, typed from the customs declaration. */}
          {isImport && <CustomsSection embedded value={customs} onChange={onCustomsChange} />}
          {isImport && cif > 0 && (
            <p className="text-[11px] text-muted-foreground">
              {t('trade.customsVatCheck', { cif: npr(cif), vat: npr((cif + duty) * VAT_RATE), defaultValue: 'Check: 13% of (CIF {{cif}} + duty) = {{vat}}. Use the VAT on the declaration.' })}
            </p>
          )}

          {/* Costs paid to others */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs">
                {isImport
                  ? t('trade.importCosts', { defaultValue: 'Costs paid to others (NPR) — added to the goods\' cost' })
                  : t('trade.exportCosts', { defaultValue: 'Costs we pay (NPR) — export expenses' })}
              </Label>
              <Button type="button" size="sm" variant="outline" className="h-7 text-xs"
                onClick={() => set({ charges: [...value.charges, { kind: value.charges.length ? 'OTHER' : 'FREIGHT', label: '', amount: '', method: 'CASH', bank_account_id: '' }] })}>
                <Plus className="w-3 h-3 mr-1" />{t('trade.addCost', { defaultValue: 'Add cost' })}
              </Button>
            </div>
            {value.charges.map((c, i) => (
              <div key={i} className="rounded-md border p-1.5 space-y-1.5">
                <div className="grid grid-cols-12 gap-1 items-center">
                  <div className="col-span-5">
                    <Select value={c.kind} onValueChange={(kind) => setCharge(i, { kind })}>
                      <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>{CHARGE_KINDS.map((k) => <SelectItem key={k} value={k}>{chargeLabel(t, k)}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="col-span-3">
                    <SmartNumberInput className="h-8 text-sm" value={c.amount} aria-label={t('trade.amount', { defaultValue: 'Amount' })} onChange={(e) => setCharge(i, { amount: e.target.value })} />
                  </div>
                  <div className="col-span-3">
                    <Select value={c.method === 'CASH' ? 'CASH' : 'BANK_TRANSFER'} onValueChange={(method) => setCharge(i, { method })}>
                      <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="CASH">{t('trade.paidCash', { defaultValue: 'Cash' })}</SelectItem>
                        <SelectItem value="BANK_TRANSFER">{t('trade.paidBank', { defaultValue: 'Bank' })}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="col-span-1">
                    <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={t('trade.removeCost', { defaultValue: 'Remove cost' })}
                      onClick={() => set({ charges: value.charges.filter((_, n) => n !== i) })}>
                      <Trash2 className="w-3 h-3 text-destructive" />
                    </Button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <Input className="h-7 text-xs" value={c.label} placeholder={t('trade.paidTo', { defaultValue: 'Paid to / note (optional)' })} onChange={(e) => setCharge(i, { label: e.target.value })} />
                  {c.method !== 'CASH' && (
                    <BankAccountSelect banks={banks} value={c.bank_account_id} onChange={(id) => setCharge(i, { bank_account_id: id })} label=" " />
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* What it all comes to */}
          {foreignTotal > 0 && (
            <div className="rounded-md bg-muted/50 px-2.5 py-2 text-xs space-y-0.5">
              {foreign && (
                <div className="flex justify-between">
                  <span>{isImport ? t('trade.supplierInvoice', { defaultValue: 'Supplier\'s invoice' }) : t('trade.exportInvoice', { defaultValue: 'Invoice' })}</span>
                  <span className="font-mono">{value.currency} {foreignTotal.toLocaleString()} {rate > 0 ? `= ${npr(goods)}` : ''}</span>
                </div>
              )}
              {isImport ? (
                <>
                  <div className="flex justify-between text-muted-foreground"><span>{t('trade.cifValue', { defaultValue: 'CIF value' })}</span><span className="font-mono">{npr(cif)}</span></div>
                  <div className="flex justify-between font-semibold"><span>{t('trade.landedCost', { defaultValue: 'Landed cost (VAT not included)' })}</span><span className="font-mono">{npr(landed)}</span></div>
                  {lines.filter((l) => Number(l.quantity) > 0 && Number(l.total) > 0 && l.description).map((l, n) => {
                    const lineNpr = round2((Number(l.total) || 0) * rate);
                    const each = goods > 0 ? (lineNpr + ((duty + costs) * lineNpr) / goods) / Number(l.quantity) : 0;
                    return (
                      <div key={n} className="flex justify-between text-muted-foreground">
                        <span className="truncate">{l.description} × {l.quantity}</span>
                        <span className="font-mono">{t('trade.perUnit', { amount: npr(each), defaultValue: '{{amount}} each' })}</span>
                      </div>
                    );
                  })}
                </>
              ) : (
                <>
                  <p className="text-muted-foreground">{t('trade.zeroRated', { defaultValue: 'Zero-rated: no VAT is charged; the VAT register shows it as an export.' })}</p>
                  {/* Finance Ordinance 2083: a service exported is zero-rated only when billed in foreign currency. */}
                  <p className="text-amber-700 dark:text-amber-300">{t('trade.serviceInNpr', { defaultValue: 'Services billed in NPR (not foreign currency) carry 13% VAT; goods stay zero-rated. Billed to or paid by a Nepal office? Then it is not an export.' })}</p>
                </>
              )}
            </div>
          )}
          {error && <p className="text-xs text-destructive">{tradeErrorText(t, error)}</p>}
        </>
      )}
    </div>
  );
}
