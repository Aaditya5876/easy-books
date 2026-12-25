import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { purchaseApi, salesApi } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SmartNumberInput } from '@/components/ui/smart-number-input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { formatDate } from '@/lib/utils';
import { useIdempotencyKey } from '@/lib/useIdempotencyKey';
import { PAYMENT_METHODS, apiErrorMessage, billDue, round2, tdsPreview, validatePayment } from '@/lib/bills';
import BillStatusBadge, { VatCreditDeadline } from './BillStatusBadge';
import { paymentMethodLabel, payErrorText, ReferenceLabel } from './PayNowSection';
import { MoneyDetails, useBankAccounts } from './BankAccountSelect';
import { PaymentProofInput, PaymentProofLinks, proofUrls } from './PaymentProof';
import { cn } from '@/lib/utils';
import { chargeLabel, termsLabel } from './TradeFields';
import { nepalToday } from '@/lib/nepalToday';
import { askReason } from '@/lib/confirm';
import InfoTip from '@/components/shared/InfoTip';

// Money is paid / received in Transactions (one place for all money). This
// box shows the bill's payments; its old payment form is kept switched off —
// it is still needed for foreign bills at a floating rate (paid in their
// currency at the day's rate), which come back with CIF / import-export.
const PAY_HERE = false;

const localToday = () => nepalToday(); // Nepal date, whatever the computer's time zone
const asRow = (b) => ({
  total_amount: b?.totalAmount, paid_amount: b?.paidAmount, status: b?.status,
  vat_amount: b?.vatAmount, tds_rate: b?.tdsRate, tds_amount: b?.tdsAmount, tds_withheld: b?.tdsWithheld,
  returned_amount: b?.returnedAmount, returned_vat: b?.returnedVat,
  vat_credit_deadline: b?.vatCreditDeadline, vat_credit_reversed_at: b?.vatCreditReversedAt, vat_credit_reversed_amount: b?.vatCreditReversedAmount,
});
const npr = (n) => `NPR ${round2(n).toLocaleString()}`;

// Opened from a Purchase / Sales row: the bill's Total / Paid / Due, every
// payment made so far, and (while something is due) a form to record the next
// one. kind: 'purchase' (Record Payment — we pay) | 'sales' (Receive Payment).
// canCancel: ADMIN / ACCOUNTANT may cancel an unpaid bill (it is kept on record, VAT Act s.29).
export default function BillPaymentDialog({ kind, billId, open, onOpenChange, onSaved, canPay, canCancel }) {
  const { t } = useTranslation();
  const isSale = kind === 'sales';
  const api = isSale ? salesApi : purchaseApi;
  const saveKey = useIdempotencyKey();
  const [bill, setBill] = useState(null);
  const [form, setForm] = useState({ amount: '', method: 'CASH', date: localToday(), reference: '', bank_account_id: '', cheque_date: '', fx_amount: '', fx_rate: '', proof: [] });
  const banks = useBankAccounts();
  const [saving, setSaving] = useState(false);
  const [touched, setTouched] = useState(false);

  async function load() {
    const res = await api.get(billId);
    setBill(res.data);
    return res.data;
  }

  useEffect(() => {
    if (!open || !billId) return;
    setBill(null);
    setTouched(false);
    load()
      .then((b) => setForm({ amount: String(billDue(asRow(b)) || ''), method: 'CASH', date: localToday(), reference: '', bank_account_id: '', cheque_date: '', proof: [], ...fxDefaults(b) }))
      .catch((err) => toast.error(apiErrorMessage(err, t('bills.loadFailed', { defaultValue: 'Could not load this bill' }))));
  }, [open, billId]);

  const due = bill ? billDue(asRow(bill)) : 0;
  // Only a bill nobody has paid and with no return yet (a paid one gets a credit / debit note).
  const livePayments = (bill?.payments || []).filter((p) => !p.voidedAt);
  const cancellable = !!bill && canCancel && String(bill.status) !== 'CANCELLED' && !bill.isFixedAsset
    && livePayments.length === 0 && !(Number(bill.returnedAmount) > 0);

  async function cancelBill() {
    const number = isSale ? bill.invoiceNumber : bill.orderNumber;
    const reason = await askReason({
      title: t('bills.cancelTitle', { number, defaultValue: 'Cancel bill {{number}}?' }),
      description: t('bills.cancelDescription', { defaultValue: 'A bill is never deleted (IRD rule). It stays on record marked Cancelled, its stock goes back, and the ledger is reversed today. Its number is not used again.' }),
      reasonLabel: t('bills.cancelReason', { defaultValue: 'Why is it cancelled?' }),
      confirmLabel: t('bills.cancelBill', { defaultValue: 'Cancel bill' }),
      cancelLabel: t('common.back', { defaultValue: 'Back' }),
      variant: 'destructive',
    });
    if (!reason) return;
    setSaving(true);
    try {
      await api.cancel(bill.id, reason);
      toast.success(t('bills.cancelled', { number, defaultValue: 'Bill {{number}} cancelled' }));
      await load();
      onSaved?.();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('bills.cancelFailed', { defaultValue: 'Could not cancel the bill' })));
    } finally {
      setSaving(false);
    }
  }
  // A foreign bill at a floating rate is paid in its currency at the day's rate:
  // it clears its share at the bill's rate; the rest is an exchange gain / loss.
  const floating = isFloating(bill);
  const billRate = Number(bill?.exchangeRate || 0);
  const foreignDue = floating && billRate > 0 ? round2(due / billRate) : 0;
  const fxAmount = Number(form.fx_amount) || 0;
  const fxRate = Number(form.fx_rate) || 0;
  const fxCash = round2(fxAmount * fxRate);
  const fxClears = fxAmount >= foreignDue - 0.005 ? due : round2(fxAmount * billRate);
  const fxDiff = round2(fxCash - fxClears);
  const fxError = !floating ? null
    : !(fxAmount > 0) ? 'fxAmount'
    : fxAmount > foreignDue + 0.005 ? 'fxOver'
    : !(fxRate > 0) ? 'fxRate' : null;
  const error = fxError || validatePayment(floating ? { ...form, amount: String(fxClears) } : form, due);
  // TDS on this bill (kept back when paid, on the amount before VAT).
  const tdsRate = Number(bill?.tdsRate || 0);
  const tdsTotal = Number(bill?.tdsAmount || 0);
  const preview = bill && tdsTotal > 0 && !error ? tdsPreview(asRow(bill), form.amount) : null;
  const payments = [...(bill?.payments || [])].sort((a, b) => String(a.dateAd).localeCompare(String(b.dateAd)) || String(a.createdAt).localeCompare(String(b.createdAt)));

  async function save() {
    setTouched(true);
    if (error) return;
    setSaving(true);
    try {
      await api.recordPayment(billId, {
        ...(floating ? { foreignAmount: round2(fxAmount), exchangeRate: fxRate, amount: fxCash } : { amount: round2(form.amount) }),
        paymentMethod: form.method,
        dateAd: form.date,
        ...(form.reference.trim() ? { referenceNumber: form.reference.trim() } : {}),
        ...(form.method !== 'CASH' && form.bank_account_id ? { bankAccountId: form.bank_account_id } : {}),
        ...(form.method === 'CHEQUE' && form.cheque_date ? { chequeDate: form.cheque_date } : {}),
        ...(form.proof?.length ? { attachments: proofUrls(form.proof) } : {}),
      }, { idempotencyKey: saveKey.key });
      saveKey.renew();
      toast.success(isSale ? t('bills.receivedToast', { defaultValue: 'Payment received' }) : t('bills.paidToast', { defaultValue: 'Payment recorded' }));
      const fresh = await load();
      setTouched(false);
      setForm((f) => ({ ...f, amount: String(billDue(asRow(fresh)) || ''), reference: '', proof: [], ...fxDefaults(fresh) }));
      onSaved?.();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('bills.saveFailed', { defaultValue: 'Could not save the payment' })));
    } finally {
      setSaving(false);
    }
  }

  const navigate = useNavigate();
  const partyId = bill ? (isSale ? bill.clientId : bill.vendorId) : null;
  const payInTransactions = () => {
    onOpenChange(false);
    navigate(`/transactions?pay=${isSale ? 'sales' : 'purchase'}&party=${partyId}&bill=${billId}`);
  };

  const number = bill ? (isSale ? bill.invoiceNumber : bill.orderNumber) : '';
  const party = bill ? (isSale ? bill.clientName : bill.vendorName) : '';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {t('bills.payments', { defaultValue: 'Payments' })}
          </DialogTitle>
          {bill && <p className="text-sm text-muted-foreground">{number} · {party}</p>}
        </DialogHeader>

        {!bill ? (
          <div className="py-8 text-center text-sm text-muted-foreground">{t('bills.loading', { defaultValue: 'Loading…' })}</div>
        ) : (
          <div className="space-y-4">
            <div className={`grid gap-2 text-center ${Number(bill.returnedAmount) > 0 ? 'grid-cols-4' : 'grid-cols-3'}`}>
              {[
                [t('bills.total', { defaultValue: 'Total' }), Number(bill.totalAmount), false],
                // Taken off by credit / debit notes (Return).
                ...(Number(bill.returnedAmount) > 0 ? [[t('bills.returned', { defaultValue: 'Returned' }), Number(bill.returnedAmount), false]] : []),
                [t('bills.colPaid', { defaultValue: 'Paid' }), Number(bill.paidAmount), false],
                [t('bills.colDue', { defaultValue: 'Due' }), due, true],
              ].map(([label, amount, isDue]) => (
                <div key={label} className="rounded-md border p-2">
                  <div className="text-[11px] text-muted-foreground">{label}</div>
                  <div className={`font-mono text-sm font-semibold ${isDue && amount > 0 ? 'text-amber-600 dark:text-amber-400' : ''}`}>NPR {round2(amount).toLocaleString()}</div>
                </div>
              ))}
            </div>
            {tdsTotal > 0 && (
              <p className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
                {isSale
                  ? t('bills.tdsSaleNote', { rate: tdsRate, tds: npr(tdsTotal), net: npr(Number(bill.totalAmount) - tdsTotal), defaultValue: 'The customer keeps back TDS {{rate}}% ({{tds}}) and pays {{net}}. The TDS is tax paid for you — claim it in your income tax return.' })
                  : t('bills.tdsPurchaseNote', { rate: tdsRate, tds: npr(tdsTotal), net: npr(Number(bill.totalAmount) - tdsTotal), defaultValue: 'TDS {{rate}}% ({{tds}}) is kept back from the vendor: pay them {{net}} and deposit the TDS with IRD by the 25th of next month.' })}
              </p>
            )}
            <TradeInfo t={t} bill={bill} isSale={isSale} />
            <div className="flex flex-col items-end"><BillStatusBadge bill={asRow(bill)} />{!isSale && <VatCreditDeadline bill={asRow(bill)} />}</div>
            {String(bill.status) === 'CANCELLED' && (
              <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
                {t('bills.cancelledNote', { date: bill.cancelledAt ? formatDate(bill.cancelledAt) : '', reason: bill.cancelReason || '', defaultValue: 'Cancelled on {{date}}: {{reason}}. Kept on record; the ledger was reversed that day.' })}
              </p>
            )}

            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">{t('bills.paymentHistory', { defaultValue: 'Payment history' })}</p>
              {payments.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('bills.noPayments', { defaultValue: 'No payments yet.' })}</p>
              ) : (
                <div className="rounded-md border divide-y text-sm">
                  {payments.map((p) => (
                    <div key={p.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                      <span className={cn('text-xs', p.voidedAt && 'text-muted-foreground')}>
                        {formatDate(p.dateAd)}{p.dateBs ? <span className="text-muted-foreground"> · {p.dateBs}</span> : null}
                      </span>
                      <span className="text-xs text-muted-foreground flex-1 truncate">
                        {paymentMethodLabel(t, p.paymentMethod)}{p.referenceNumber ? ` · ${p.referenceNumber}` : ''}
                      </span>
                      <PaymentProofLinks files={p.attachments} />
                      {/* The cheque bounced / was cancelled: kept on record, no longer counts. */}
                      {p.voidedAt && (
                        <span className="shrink-0 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-medium text-red-800 dark:bg-red-500/15 dark:text-red-300">
                          {p.cheque?.status === 'CANCELLED'
                            ? t('bills.chequeCancelled', { defaultValue: 'Cheque cancelled — undone' })
                            : t('bills.chequeBounced', { defaultValue: 'Cheque bounced — undone' })}
                        </span>
                      )}
                      <span className={cn('font-mono text-right', p.voidedAt && 'line-through text-muted-foreground')}>
                        NPR {Number(p.amount).toLocaleString()}
                        {Number(p.tdsAmount) > 0 && <span className="block text-[11px] text-muted-foreground">+ {t('bills.tdsShort', { defaultValue: 'TDS' })} {Number(p.tdsAmount).toLocaleString()}</span>}
                        {Number(p.foreignAmount) > 0 && (
                          <span className="block text-[11px] text-muted-foreground">
                            {bill.currency} {Number(p.foreignAmount).toLocaleString()} @ {Number(p.exchangeRate)}
                            {Number(p.forexDiff) !== 0 && ` · ${fxDiffLabel(t, Number(p.forexDiff), isSale)} ${Math.abs(Number(p.forexDiff)).toLocaleString()}`}
                          </span>
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {PAY_HERE && due > 0 && canPay ? (
              <div className="rounded-lg border bg-secondary/40 p-3 space-y-2">
                {floating && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label className="text-xs">{t('trade.payAmount', { currency: bill.currency, defaultValue: 'Amount ({{currency}})' })}</Label>
                      <SmartNumberInput className="h-8 text-sm" value={form.fx_amount} onChange={(e) => setForm({ ...form, fx_amount: e.target.value })} />
                      <p className="mt-0.5 text-[11px] text-muted-foreground">{t('trade.foreignDue', { amount: `${bill.currency} ${foreignDue.toLocaleString()}`, defaultValue: 'Due: {{amount}}' })}</p>
                    </div>
                    <div>
                      <Label className="text-xs">{t('trade.todayRate', { currency: bill.currency, defaultValue: "Today's rate (NPR for 1 {{currency}})" })}</Label>
                      <SmartNumberInput className="h-8 text-sm" value={form.fx_rate} onChange={(e) => setForm({ ...form, fx_rate: e.target.value })} />
                      <p className="mt-0.5 text-[11px] text-muted-foreground">{t('trade.billRate', { rate: billRate, defaultValue: 'Bill rate: {{rate}}' })}</p>
                    </div>
                    {!fxError && (
                      <p className="col-span-2 text-xs">
                        {isSale
                          ? t('trade.fxPreviewIn', { cash: npr(fxCash), clears: npr(fxClears), defaultValue: '{{cash}} comes in — clears {{clears}} of the bill.' })
                          : t('trade.fxPreviewOut', { cash: npr(fxCash), clears: npr(fxClears), defaultValue: '{{cash}} goes out — clears {{clears}} of the bill.' })}
                        {fxDiff !== 0 && (
                          <span className={fxDiffIsLoss(fxDiff, isSale) ? 'text-red-600' : 'text-emerald-600'}> {fxDiffLabel(t, fxDiff, isSale)} {npr(Math.abs(fxDiff))}</span>
                        )}
                      </p>
                    )}
                    {touched && fxError && (
                      <p className="col-span-2 text-xs text-destructive">
                        {fxError === 'fxOver'
                          ? t('trade.errFxOver', { amount: `${bill.currency} ${foreignDue.toLocaleString()}`, defaultValue: 'More than is due ({{amount}})' })
                          : fxError === 'fxRate'
                            ? t('trade.errFxRate', { defaultValue: "Enter today's exchange rate" })
                            : t('trade.errFxAmount', { defaultValue: 'Enter the amount paid' })}
                      </p>
                    )}
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2">
                  {!floating && (
                    <div>
                      <Label className="text-xs">{t('bills.amount', { defaultValue: 'Amount' })}</Label>
                      <SmartNumberInput className="h-8 text-sm" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
                    </div>
                  )}
                  <div>
                    <Label className="text-xs">{t('bills.date', { defaultValue: 'Date' })}</Label>
                    <Input type="date" className="h-8 text-sm" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
                  </div>
                  <div>
                    <Label className="text-xs">{isSale ? t('bills.receivedBy', { defaultValue: 'Received by' }) : t('bills.paidBy', { defaultValue: 'Paid by' })}</Label>
                    <Select value={form.method} onValueChange={(v) => setForm({ ...form, method: v })}>
                      <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {PAYMENT_METHODS.map((m) => <SelectItem key={m} value={m}>{paymentMethodLabel(t, m)}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <ReferenceLabel t={t} cheque={form.method === 'CHEQUE'} />
                    <Input className="h-8 text-sm" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} placeholder={t('bills.referencePlaceholder', { defaultValue: 'Cheque / transaction no.' })} />
                  </div>
                  <MoneyDetails kind={kind} value={form} onChange={(patch) => setForm((f) => ({ ...f, ...patch }))} banks={banks} />
                </div>
                <PaymentProofInput files={form.proof} onChange={(proof) => setForm((f) => ({ ...f, proof }))} received={isSale} />
                {form.method === 'CHEQUE' && (
                  <p className="text-[11px] text-muted-foreground">
                    {isSale
                      ? t('bills.chequeReceivedHint', { defaultValue: 'The bill is settled now; the money reaches the bank when the cheque clears (Accounts → Cheques). If it bounces, the bill is owed again.' })
                      : t('bills.chequeIssuedHint', { defaultValue: 'The bill is settled now; the bank goes down when the vendor cashes the cheque (Accounts → Cheques).' })}
                  </p>
                )}
                {preview && preview.tds > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {t('bills.tdsOnPayment', { tds: npr(preview.tds), settles: npr(preview.settles), defaultValue: 'TDS kept back on this payment: {{tds}} — clears {{settles}} of the bill.' })}
                  </p>
                )}
                {touched && error && !fxError && <p className="text-xs text-destructive">{payErrorText(t, error, { forDue: true })}</p>}
              </div>
            ) : due > 0 && !partyId ? (
              <p className="text-xs text-muted-foreground">{t('bills.noPartyToPay', { defaultValue: 'This bill has no saved vendor / client. Edit the bill and pick one, then pay it in Transactions.' })}</p>
            ) : due <= 0 ? (
              <p className="text-sm text-emerald-600 dark:text-emerald-400">{t('bills.fullyPaid', { defaultValue: 'This bill is fully paid.' })}</p>
            ) : null}
          </div>
        )}

        <DialogFooter>
          {cancellable && (
            <span className="mr-auto inline-flex items-center gap-1.5">
              <Button variant="outline" className="text-destructive" onClick={cancelBill} disabled={saving}>
                {t('bills.cancelBill', { defaultValue: 'Cancel bill' })}
              </Button>
              <InfoTip tip="cancelBill" />
            </span>
          )}
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('bills.close', { defaultValue: 'Close' })}</Button>
          {/* Paid / received in Transactions, with this bill ticked. */}
          {!PAY_HERE && bill && due > 0 && canPay && partyId && Number(bill.totalAmount) > 0 && String(bill.status) !== 'CANCELLED' && (
            <Button onClick={payInTransactions}>
              {isSale ? t('bills.receiveInTransactions', { defaultValue: 'Receive in Transactions' }) : t('bills.payInTransactions', { defaultValue: 'Pay in Transactions' })}
            </Button>
          )}
          {PAY_HERE && bill && due > 0 && canPay && (
            <Button onClick={save} disabled={saving}>
              {saving ? t('bills.saving', { defaultValue: 'Saving…' }) : t('bills.savePayment', { defaultValue: 'Save Payment' })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// A foreign bill at a floating rate (paid in its currency at the day's rate).
const isFloating = (b) => b?.rateType === 'FLOATING' && !!b?.currency && b.currency !== 'NPR';
const fxDefaults = (b) => (isFloating(b) && Number(b.exchangeRate) > 0
  ? { fx_amount: String(round2(billDue(asRow(b)) / Number(b.exchangeRate)) || ''), fx_rate: '' }
  : { fx_amount: '', fx_rate: '' });
// diff = cash moved − what it cleared: paying more is a loss, receiving more a gain.
const fxDiffIsLoss = (diff, isSale) => (isSale ? diff < 0 : diff > 0);
const fxDiffLabel = (t, diff, isSale) => (fxDiffIsLoss(diff, isSale)
  ? t('trade.exchangeLoss', { defaultValue: 'Exchange loss' })
  : t('trade.exchangeGain', { defaultValue: 'Exchange gain' }));

// Import / export details of a bill: currency and rate, terms, costs paid to
// others and (import) the landed cost of each item.
function TradeInfo({ t, bill, isSale }) {
  const trade = isSale ? bill.isExport : bill.isImport;
  if (!trade) return null;
  const foreign = bill.currency && bill.currency !== 'NPR';
  const charges = bill.tradeCharges || [];
  const landed = (bill.items || []).filter((i) => i.landedUnitCost != null);
  return (
    <div className="rounded-md border px-3 py-2 text-xs space-y-1">
      <div className="font-semibold">
        {isSale ? t('trade.exportBadge', { defaultValue: 'Export (zero-rated)' }) : t('trade.importBadge', { defaultValue: 'Import' })}
        {bill.priceTerms ? ` · ${termsLabel(t, bill.priceTerms).split(' — ')[0]}` : ''}
        {isSale && bill.exportCountry ? ` · ${bill.exportCountry}` : ''}
      </div>
      {foreign && (
        <div className="text-muted-foreground">
          {bill.currency} {Number(bill.foreignTotal).toLocaleString()} @ {Number(bill.exchangeRate)} ·{' '}
          {bill.rateType === 'FLOATING' ? t('trade.rateFloating', { defaultValue: 'Floating (day of payment)' }) : t('trade.rateFixed', { defaultValue: 'Fixed (agreed)' })}
        </div>
      )}
      {isSale && bill.exportDeclarationNumber && (
        <div className="text-muted-foreground">{t('trade.exportDeclaration', { defaultValue: 'Export declaration (Pragyapan Patra) no.' })}: {bill.exportDeclarationNumber}</div>
      )}
      {Number(bill.customsDuty) + Number(bill.customsVat) > 0 && (
        <div className="text-muted-foreground">
          {t('bills.customsDuty', { defaultValue: 'Customs duty (NPR)' })}: {Number(bill.customsDuty).toLocaleString()} · {t('bills.customsVat', { defaultValue: 'VAT paid at customs (NPR)' })}: {Number(bill.customsVat).toLocaleString()}
        </div>
      )}
      {charges.map((c) => (
        <div key={c.id} className="flex justify-between text-muted-foreground">
          <span>{chargeLabel(t, c.kind)}{c.label ? ` — ${c.label}` : ''}</span>
          <span className="font-mono">NPR {Number(c.amount).toLocaleString()}</span>
        </div>
      ))}
      {landed.length > 0 && (
        <div className="border-t pt-1">
          <div className="font-medium">{t('trade.landedPerUnit', { defaultValue: 'Landed cost per unit' })}</div>
          {landed.map((i) => (
            <div key={i.id} className="flex justify-between text-muted-foreground">
              <span className="truncate">{i.description} × {Number(i.quantity)}</span>
              <span className="font-mono">NPR {Number(i.landedUnitCost).toLocaleString()}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
