import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { creditNoteApi, debitNoteApi, purchaseApi, salesApi } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SmartNumberInput } from '@/components/ui/smart-number-input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useIdempotencyKey } from '@/lib/useIdempotencyKey';
import { askReason } from '@/lib/confirm';
import { PAYMENT_METHODS, apiErrorMessage, canRetainVat, returnVatPreview, round2 } from '@/lib/bills';
import { paymentMethodLabel } from './PayNowSection';
import { BankAccountSelect, useBankAccounts } from './BankAccountSelect';

const localToday = () => new Date().toLocaleDateString('en-CA');
const npr = (n) => `NPR ${round2(n).toLocaleString('en-IN')}`;
const active = (note) => note.status !== 'CANCELLED' && note.status !== 'CLOSED';

// Return against one bill — kind 'sales' makes a credit note (customer brings
// goods back / was overcharged), 'purchase' a debit note (JBL sends goods back
// to the vendor). Pick qty per line (stock items move) or type an amount
// before VAT; VAT is worked out from the bill. If the bill was already paid
// more than what is left, the money can be refunded now or kept as credit.
export default function ReturnNoteDialog({ kind, billId, open, onOpenChange, onSaved, canEdit }) {
  const { t } = useTranslation();
  const isSale = kind === 'sales';
  const billApi = isSale ? salesApi : purchaseApi;
  const noteApi = isSale ? creditNoteApi : debitNoteApi;
  const saveKey = useIdempotencyKey();
  const [bill, setBill] = useState(null);
  const [notes, setNotes] = useState([]);
  const [mode, setMode] = useState('lines');
  const [qty, setQty] = useState({});
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [date, setDate] = useState(localToday());
  const [refundMode, setRefundMode] = useState('refund');
  const [refundMethod, setRefundMethod] = useState('CASH');
  const [refundBank, setRefundBank] = useState('');
  const banks = useBankAccounts();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // "Keep VAT on the bill" (return after the credit term) — see canRetainVat.
  const [keepVat, setKeepVat] = useState(false);

  async function load() {
    const [b, n] = await Promise.all([billApi.get(billId), noteApi.listForBill(billId)]);
    setBill(b.data);
    setNotes(Array.isArray(n.data) ? n.data : []);
  }

  useEffect(() => {
    if (!open || !billId) return;
    setBill(null); setQty({}); setAmount(''); setReason(''); setDate(localToday()); setError(''); setMode('lines'); setRefundMode('refund'); setKeepVat(false);
    load().catch((err) => toast.error(apiErrorMessage(err, t('returns.loadFailed', { defaultValue: 'Could not load this bill' }))));
  }, [open, billId]);

  // Qty already returned per bill line (notes not cancelled).
  const returnedQty = useMemo(() => {
    const m = {};
    for (const note of notes.filter(active)) for (const l of note.items || []) m[l.orderItemId] = round2((m[l.orderItemId] || 0) + Number(l.quantity));
    return m;
  }, [notes]);

  const items = bill?.items || [];
  const net = mode === 'lines'
    ? round2(items.reduce((s, it) => s + (Number(qty[it.id]) || 0) * (Number(it.lineTotal) / Number(it.quantity)), 0))
    : round2(Number(amount) || 0);
  const retainRule = canRetainVat({ is_vat: bill?.isVat, due_date: bill?.dueDate, vat_credit_reversed_at: bill?.vatCreditReversedAt }, date);
  const retain = retainRule.forced || (retainRule.allowed && keepVat);
  // VAT only on taxable goods: returned lines by their flag, an amount by the bill's taxable share.
  const retVat = returnVatPreview({
    isVat: !!bill?.isVat, retain, amount: net, bill,
    lines: mode === 'lines' ? items.filter((it) => Number(qty[it.id]) > 0).map((it) => ({ amount: round2(Number(qty[it.id]) * (Number(it.lineTotal) / Number(it.quantity))), vatExempt: !!it.vatExempt })) : null,
  });
  const ret = { net, vat: retVat, total: round2(net + retVat) };
  const total = Number(bill?.totalAmount || 0);
  const returned = Number(bill?.returnedAmount || 0);
  const left = round2(total - returned);
  // Goods (before VAT) still on the bill: VAT kept by an earlier return stays owed.
  const goodsLeft = round2(left - (Number(bill?.vatAmount || 0) - Number(bill?.returnedVat || 0)));
  const paid = Number(bill?.paidAmount || 0);
  const leftAfter = round2(left - ret.total);
  // Paid more than what is left once this return is taken off: can be refunded.
  const overpaidAfter = Math.max(0, round2(paid - leftAfter));
  const refund = refundMode === 'refund' ? overpaidAfter : 0;

  function check() {
    if (!reason.trim()) return t('returns.reasonRequired', { defaultValue: 'Write the reason (e.g. 5 kg damaged).' });
    if (!(net > 0)) return mode === 'lines'
      ? t('returns.qtyRequired', { defaultValue: 'Enter the quantity returned on at least one line.' })
      : t('returns.amountRequired', { defaultValue: 'Enter the amount before VAT.' });
    for (const it of items) {
      const q = Number(qty[it.id]) || 0;
      const can = round2(Number(it.quantity) - (returnedQty[it.id] || 0));
      if (mode === 'lines' && q > can + 1e-9) return t('returns.tooManyQty', { name: it.description, can, defaultValue: 'Only {{can}} of "{{name}}" can still be returned.' });
    }
    if (ret.total > left + 0.05) return t('returns.tooMuch', { left: npr(left), defaultValue: 'More than what is left on the bill ({{left}}).' });
    if (net > goodsLeft + 0.05) return t('returns.tooMuchGoods', { left: npr(Math.max(0, goodsLeft)), defaultValue: 'More than what is left on the bill ({{left}} before VAT).' });
    return '';
  }

  async function save() {
    const msg = check();
    setError(msg);
    if (msg) return;
    setSaving(true);
    try {
      const body = {
        [isSale ? 'salesOrderId' : 'purchaseOrderId']: billId,
        dateAd: date,
        reason: reason.trim(),
        ...(mode === 'lines'
          ? { lines: items.filter((it) => Number(qty[it.id]) > 0).map((it) => ({ orderItemId: it.id, quantity: Number(qty[it.id]) })) }
          : { amount: net }),
        ...(retain ? { vatRetained: true } : {}),
        ...(refund > 0 ? { refund: { amount: refund, paymentMethod: refundMethod, ...(refundMethod !== 'CASH' && refundBank ? { bankAccountId: refundBank } : {}) } } : {}),
      };
      const res = await noteApi.create(body, { idempotencyKey: saveKey.key });
      saveKey.renew();
      const number = isSale ? res.data.creditNoteNumber : res.data.debitNoteNumber;
      toast.success(isSale
        ? t('returns.creditSaved', { number, defaultValue: 'Credit note {{number}} saved' })
        : t('returns.debitSaved', { number, defaultValue: 'Debit note {{number}} saved' }));
      setQty({}); setAmount(''); setReason('');
      await load();
      onSaved?.();
    } catch (err) {
      setError(apiErrorMessage(err, t('returns.saveFailed', { defaultValue: 'Could not save the return' })));
    } finally {
      setSaving(false);
    }
  }

  async function cancelNote(note) {
    const number = isSale ? note.creditNoteNumber : note.debitNoteNumber;
    // Kept on record as cancelled, with the reason (VAT Act s.29); the ledger gets reversing entries today.
    const reason = await askReason({
      title: t('returns.cancelTitle', { number, defaultValue: 'Cancel {{number}}?' }),
      description: t('returns.cancelConfirm', { number, defaultValue: 'It stays on record, marked cancelled. Stock and the bill go back to how they were before it, and the ledger is reversed today.' }),
      reasonLabel: t('returns.cancelReason', { defaultValue: 'Why is it cancelled?' }),
      confirmLabel: t('returns.cancelConfirmButton', { defaultValue: 'Cancel note' }),
      cancelLabel: t('common.back', { defaultValue: 'Back' }),
      variant: 'destructive',
    });
    if (!reason) return;
    try {
      await noteApi.cancel(note.id, reason);
      toast.success(t('returns.cancelled', { number, defaultValue: '{{number}} cancelled' }));
      await load();
      onSaved?.();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('returns.cancelFailed', { defaultValue: 'Could not cancel it' })));
    }
  }

  const title = isSale
    ? t('returns.creditTitle', { defaultValue: 'Return / Credit note' })
    : t('returns.debitTitle', { defaultValue: 'Return / Debit note' });
  const number = bill ? (isSale ? bill.invoiceNumber : bill.orderNumber) : '';
  const party = bill ? (isSale ? bill.clientName : bill.vendorName) : '';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {bill && <p className="text-sm text-muted-foreground">{number} · {party}</p>}
        </DialogHeader>

        {!bill ? (
          <div className="py-8 text-center text-sm text-muted-foreground">{t('returns.loading', { defaultValue: 'Loading…' })}</div>
        ) : (
          <div className="space-y-4">
            <p className="text-xs text-muted-foreground">
              {isSale
                ? t('returns.creditHelp', { defaultValue: 'The customer brought goods back or was charged too much. What they owe goes down, the VAT on it comes back off, and returned stock goes back on the shelf.' })
                : t('returns.debitHelp', { defaultValue: 'You sent goods back to the vendor or they charged too much. What you owe them goes down, the VAT you can claim goes down, and the stock goes out.' })}
            </p>

            <div className="grid grid-cols-3 gap-2 text-center">
              {[
                [t('returns.billTotal', { defaultValue: 'Bill total' }), total],
                [t('returns.alreadyReturned', { defaultValue: 'Returned so far' }), returned],
                [t('returns.leftOnBill', { defaultValue: 'Left on bill' }), left],
              ].map(([label, v]) => (
                <div key={label} className="rounded-md border p-2">
                  <div className="text-[11px] text-muted-foreground">{label}</div>
                  <div className="font-mono text-sm font-semibold">{npr(v)}</div>
                </div>
              ))}
            </div>

            {notes.length > 0 && (
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">
                  {isSale ? t('returns.creditNotes', { defaultValue: 'Credit notes on this bill' }) : t('returns.debitNotes', { defaultValue: 'Debit notes on this bill' })}
                </p>
                <div className="rounded-md border divide-y text-sm">
                  {notes.map((note) => (
                    <div key={note.id} className={`flex items-center gap-2 px-3 py-1.5 ${active(note) ? '' : 'opacity-60'}`}>
                      <span className="text-xs font-medium whitespace-nowrap">{isSale ? note.creditNoteNumber : note.debitNoteNumber}</span>
                      <span className="text-xs text-muted-foreground flex-1 truncate">
                        {note.dateBs} · {note.reason}
                        {Number(note.refundAmount) > 0 && ` · ${t('returns.refunded', { amount: npr(note.refundAmount), defaultValue: 'refunded {{amount}}' })}`}
                        {note.vatRetained && ` · ${t('returns.vatKeptTag', { defaultValue: 'VAT kept on bill' })}`}
                      </span>
                      <span className="font-mono text-xs">{npr(note.amount)}</span>
                      {active(note) ? (
                        canEdit && <Button size="sm" variant="ghost" className="h-6 px-2 text-xs text-destructive" onClick={() => cancelNote(note)}>{t('returns.cancel', { defaultValue: 'Cancel' })}</Button>
                      ) : (
                        <span className="text-[11px] text-muted-foreground">{t('returns.cancelledTag', { defaultValue: 'Cancelled' })}</span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {canEdit && left > 0.005 && (
              <div className="rounded-lg border bg-secondary/40 p-3 space-y-3">
                <div className="flex gap-1 rounded-md bg-muted p-1 w-fit">
                  {[['lines', t('returns.modeLines', { defaultValue: 'Items returned' })], ['amount', t('returns.modeAmount', { defaultValue: 'Amount only (overcharge / discount)' })]].map(([m, label]) => (
                    <button key={m} type="button" onClick={() => { setMode(m); setError(''); }}
                      className={`rounded px-3 py-1 text-xs ${mode === m ? 'bg-background shadow-sm font-medium' : 'text-muted-foreground'}`}>{label}</button>
                  ))}
                </div>

                {mode === 'lines' ? (
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-left text-muted-foreground">
                        <th className="py-1 pr-2 font-medium">{t('returns.colItem', { defaultValue: 'Item' })}</th>
                        <th className="py-1 pr-2 text-right font-medium">{isSale ? t('returns.colSold', { defaultValue: 'Sold' }) : t('returns.colBought', { defaultValue: 'Bought' })}</th>
                        <th className="py-1 pr-2 text-right font-medium">{t('returns.colCanReturn', { defaultValue: 'Can return' })}</th>
                        <th className="py-1 pr-2 text-right font-medium">{t('returns.colRate', { defaultValue: 'Rate' })}</th>
                        <th className="py-1 w-24 text-right font-medium">{t('returns.colReturnQty', { defaultValue: 'Return qty' })}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((it) => {
                        const can = round2(Number(it.quantity) - (returnedQty[it.id] || 0));
                        return (
                          <tr key={it.id} className="border-t border-border/50">
                            <td className="py-1 pr-2">{it.description}{!it.inventoryItemId && <span className="text-muted-foreground"> · {t('returns.notStock', { defaultValue: 'not a stock item' })}</span>}</td>
                            <td className="py-1 pr-2 text-right font-mono">{Number(it.quantity)}</td>
                            <td className="py-1 pr-2 text-right font-mono">{can}</td>
                            <td className="py-1 pr-2 text-right font-mono">{round2(Number(it.lineTotal) / Number(it.quantity)).toLocaleString('en-IN')}</td>
                            <td className="py-1 text-right">
                              <SmartNumberInput className="h-7 text-xs text-right" disabled={can <= 0} value={qty[it.id] ?? ''}
                                onChange={(e) => setQty((q) => ({ ...q, [it.id]: e.target.value }))} placeholder="0" />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                  <div className="max-w-xs">
                    <Label className="text-xs">{t('returns.amountBeforeVat', { defaultValue: 'Amount before VAT' })}</Label>
                    <SmartNumberInput className="h-8 text-sm" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-xs">{t('returns.reason', { defaultValue: 'Reason' })} *</Label>
                    <Input className="h-8 text-sm" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('returns.reasonPlaceholder', { defaultValue: 'e.g. 5 kg rice damaged' })} />
                  </div>
                  <div>
                    <Label className="text-xs">{t('returns.date', { defaultValue: 'Date' })}</Label>
                    <Input type="date" className="h-8 text-sm" value={date} onChange={(e) => setDate(e.target.value)} />
                  </div>
                </div>

                {bill.isVat && (retainRule.allowed || retainRule.forced) && (
                  <div className="rounded-md border border-sky-200 bg-sky-50 p-2 text-xs text-sky-950 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-100 space-y-1">
                    <label className="flex items-start gap-2">
                      <input type="checkbox" className="mt-0.5" checked={retain} disabled={retainRule.forced} onChange={(e) => setKeepVat(e.target.checked)} />
                      <span>
                        <span className="font-medium">{t('returns.keepVat', { defaultValue: 'Keep the VAT on the bill' })}</span>
                        {' — '}
                        {retainRule.forced
                          ? t('returns.keepVatForced', { defaultValue: "this bill's input VAT credit was already taken back (not paid within the claim period), so only the amount before VAT comes off." })
                          : t('returns.keepVatHelp', { defaultValue: 'returned after the credit term: only the amount before VAT comes off; the VAT charged stays owed on the bill.' })}
                      </span>
                    </label>
                    {isSale && !retainRule.forced && (
                      <p className="text-[11px] text-sky-800 dark:text-sky-200">{t('returns.keepVatAccountant', { defaultValue: 'Confirm with your accountant before using this on a sale.' })}</p>
                    )}
                  </div>
                )}

                {net > 0 && (
                  <div className="rounded-md border bg-background p-2 text-xs space-y-0.5">
                    <div className="flex justify-between"><span>{t('returns.beforeVat', { defaultValue: 'Before VAT' })}</span><span className="font-mono">{npr(ret.net)}</span></div>
                    {bill.isVat && <div className="flex justify-between"><span>{retain ? t('returns.vatKept', { defaultValue: 'VAT (kept on the bill)' }) : t('returns.vat', { defaultValue: 'VAT 13%' })}</span><span className="font-mono">{npr(ret.vat)}</span></div>}
                    <div className="flex justify-between font-semibold"><span>{isSale ? t('returns.creditTotal', { defaultValue: 'Credit note total' }) : t('returns.debitTotal', { defaultValue: 'Debit note total' })}</span><span className="font-mono">{npr(ret.total)}</span></div>
                    <div className="flex justify-between text-muted-foreground"><span>{t('returns.leftAfter', { defaultValue: 'Left on bill after this' })}</span><span className="font-mono">{npr(Math.max(0, leftAfter))}</span></div>
                  </div>
                )}

                {overpaidAfter > 0.005 && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100 space-y-2">
                    <p>{isSale
                      ? t('returns.overpaidSale', { amount: npr(overpaidAfter), defaultValue: 'The customer already paid {{amount}} more than what is left.' })
                      : t('returns.overpaidPurchase', { amount: npr(overpaidAfter), defaultValue: 'You already paid the vendor {{amount}} more than what is left.' })}</p>
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="flex items-center gap-1"><input type="radio" checked={refundMode === 'refund'} onChange={() => setRefundMode('refund')} />
                        {isSale ? t('returns.refundNow', { defaultValue: 'Give the money back now' }) : t('returns.refundBack', { defaultValue: 'Vendor gives the money back now' })}</label>
                      <label className="flex items-center gap-1"><input type="radio" checked={refundMode === 'keep'} onChange={() => setRefundMode('keep')} />
                        {t('returns.keepCredit', { defaultValue: 'Keep as credit for the next bill' })}</label>
                    </div>
                    {refundMode === 'refund' && (
                      <div className="flex items-center gap-2">
                        <span>{npr(overpaidAfter)}</span>
                        <Select value={refundMethod} onValueChange={setRefundMethod}>
                          <SelectTrigger className="h-7 w-40 text-xs"><SelectValue /></SelectTrigger>
                          <SelectContent>{PAYMENT_METHODS.map((m) => <SelectItem key={m} value={m}>{paymentMethodLabel(t, m)}</SelectItem>)}</SelectContent>
                        </Select>
                        {refundMethod !== 'CASH' && (
                          <BankAccountSelect className="w-48" banks={banks} value={refundBank} onChange={setRefundBank} label={t('banks.bank', { defaultValue: 'Bank' })} />
                        )}
                      </div>
                    )}
                  </div>
                )}

                {error && <p className="text-xs text-destructive">{error}</p>}
              </div>
            )}
            {left <= 0.005 && <p className="text-sm text-muted-foreground">{t('returns.fullyReturned', { defaultValue: 'This bill is fully returned.' })}</p>}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('returns.close', { defaultValue: 'Close' })}</Button>
          {bill && canEdit && left > 0.005 && (
            <Button onClick={save} disabled={saving}>
              {saving ? t('returns.saving', { defaultValue: 'Saving…' }) : isSale ? t('returns.saveCredit', { defaultValue: 'Save credit note' }) : t('returns.saveDebit', { defaultValue: 'Save debit note' })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
