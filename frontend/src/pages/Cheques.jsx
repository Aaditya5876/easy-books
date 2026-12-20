import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { chequeApi } from '@/api';
import PageHeader from '../components/shared/PageHeader';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { BankAccountSelect, useBankAccounts } from '../components/shared/BankAccountSelect';
import { apiErrorMessage, round2 } from '@/lib/bills';
import { cn } from '@/lib/utils';
import { Paperclip } from 'lucide-react';
import { FileAttachmentZone } from '@/components/ui/file-attachment-zone';
import { PaymentProofLinks } from '@/components/shared/PaymentProof';
import { attachmentUrls } from '@/lib/attachments';

const npr = (n) => `NPR ${round2(n).toLocaleString('en-IN')}`;
const day = (d) => (d ? String(d).slice(0, 10) : '');
// Nepal's date — the server checks a cheque's date against the same day.
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(new Date());

const STATUS_STYLE = {
  ISSUED: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
  DEPOSITED: 'bg-blue-100 text-blue-800 dark:bg-blue-500/15 dark:text-blue-300',
  CLEARED: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
  BOUNCED: 'bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300',
  CANCELLED: 'bg-muted text-muted-foreground',
};

// Cheques JBL received from customers and gave to vendors. They come from
// "Receive / Record Payment" (and Paid now) by Cheque, and from Transactions.
//   Received: In hand → Deposited → Cleared (money in the bank) · Bounced: the bill is owed again
//   Issued:   Issued → Cleared (money out of the bank) · Bounced / Cancelled: we owe the vendor again
// Before the date on the cheque only Returned / Cancel is offered (the bank
// won't pay it yet); a customer's cheque can only bounce once deposited.
// embedded: shown as the Cheques tab of Transactions (no page header of its own).
export default function Cheques({ embedded = false }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [tab, setTab] = useState('received');
  const [show, setShow] = useState('open');
  const [bankFilter, setBankFilter] = useState('all');
  const [action, setAction] = useState(null); // { cheque, status }
  const [bank, setBank] = useState('');
  const [saving, setSaving] = useState(false);
  const banks = useBankAccounts();
  // The photo of one cheque: { cheque, files }.
  const [photoFor, setPhotoFor] = useState(null);
  const [savingPhoto, setSavingPhoto] = useState(false);

  async function savePhoto() {
    setSavingPhoto(true);
    try {
      await chequeApi.setAttachments(photoFor.cheque.id, attachmentUrls(photoFor.files));
      await qc.invalidateQueries({ queryKey: ['cheques'] });
      setPhotoFor(null);
    } catch (e) {
      toast.error(apiErrorMessage(e, t('cheques.photoSaveFailed', { defaultValue: 'Could not save the photo.' })));
    } finally {
      setSavingPhoto(false);
    }
  }

  const { data: cheques = [], isLoading } = useQuery({
    queryKey: ['cheques'],
    queryFn: () => chequeApi.list().then((r) => (Array.isArray(r.data) ? r.data : [])),
  });

  const statusLabel = (c) => ({
    ISSUED: c.isReceivable ? t('cheques.inHand', { defaultValue: 'In hand' }) : t('cheques.issued', { defaultValue: 'Issued' }),
    DEPOSITED: t('cheques.deposited', { defaultValue: 'Deposited' }),
    CLEARED: t('cheques.cleared', { defaultValue: 'Cleared' }),
    BOUNCED: t('cheques.bounced', { defaultValue: 'Bounced' }),
    CANCELLED: t('cheques.cancelled', { defaultValue: 'Cancelled' }),
  }[c.status] || c.status);

  const rows = useMemo(() => cheques
    .filter((c) => c.isReceivable === (tab === 'received'))
    .filter((c) => (show === 'open' ? ['ISSUED', 'DEPOSITED'].includes(c.status)
      : show === 'postDated' ? ['ISSUED', 'DEPOSITED'].includes(c.status) && day(c.dateAd) > today()
        : true))
    .filter((c) => bankFilter === 'all' || c.bankAccountId === bankFilter), [cheques, tab, show, bankFilter]);
  const open = (received) => cheques.filter((c) => c.isReceivable === received && ['ISSUED', 'DEPOSITED'].includes(c.status));
  const openTotal = (received) => round2(open(received).reduce((s, c) => s + Number(c.amount), 0));

  function start(cheque, status) {
    setAction({ cheque, status });
    setBank(cheque.bankAccountId || '');
  }

  async function confirm() {
    const { cheque, status } = action;
    setSaving(true);
    try {
      await chequeApi.setStatus(cheque.id, { status, ...(bank && (status === 'DEPOSITED' || status === 'CLEARED') ? { bankAccountId: bank } : {}) });
      toast.success(t('cheques.saved', { number: cheque.chequeNumber, status: statusLabel({ ...cheque, status }), defaultValue: 'Cheque {{number}}: {{status}}' }));
      setAction(null);
      qc.invalidateQueries({ queryKey: ['cheques'] });
    } catch (err) {
      toast.error(apiErrorMessage(err, t('cheques.failed', { defaultValue: 'Could not update the cheque' })));
    } finally {
      setSaving(false);
    }
  }

  const actionsFor = (c) => {
    const notYet = day(c.dateAd) > today();
    if (c.isReceivable) {
      if (c.status === 'ISSUED') return notYet ? ['CANCELLED'] : ['DEPOSITED', 'CLEARED', 'CANCELLED'];
      if (c.status === 'DEPOSITED') return notYet ? [] : ['CLEARED', 'BOUNCED'];
      return [];
    }
    if (c.status !== 'ISSUED') return [];
    return notYet ? ['CANCELLED'] : ['CLEARED', 'BOUNCED', 'CANCELLED'];
  };
  const actionLabel = (s, c) => ({
    DEPOSITED: t('cheques.doDeposit', { defaultValue: 'Deposit' }),
    CLEARED: t('cheques.doClear', { defaultValue: 'Cleared' }),
    BOUNCED: t('cheques.doBounce', { defaultValue: 'Bounced' }),
    CANCELLED: c.isReceivable ? t('cheques.doReturn', { defaultValue: 'Returned' }) : t('cheques.doCancel', { defaultValue: 'Cancel' }),
  }[s]);

  const explain = (status, c) => {
    if (status === 'DEPOSITED') return t('cheques.explainDeposit', { defaultValue: 'You took the cheque to the bank. Choose which bank; the money counts when it clears.' });
    if (status === 'CLEARED') return c.isReceivable
      ? t('cheques.explainClearIn', { amount: npr(c.amount), defaultValue: '{{amount}} goes into the bank account below.' })
      : t('cheques.explainClearOut', { amount: npr(c.amount), defaultValue: '{{amount}} comes out of the bank account below (the vendor cashed it).' });
    if (status === 'BOUNCED') return c.isReceivable
      ? t('cheques.explainBounceIn2', { defaultValue: 'The bank refused it. The payment is undone with a reversing entry (both stay in the ledger) and the customer owes the bill again.' })
      : t('cheques.explainBounceOut2', { defaultValue: 'The bank refused it. The payment is undone with a reversing entry (both stay in the ledger) and you owe the vendor again.' });
    return c.isReceivable
      ? t('cheques.explainReturnIn', { defaultValue: 'You gave the cheque back without depositing it: the bill is owed again.' })
      : t('cheques.explainCancelOut', { defaultValue: 'The cheque was never cashed (lost / torn): the payment is undone and you owe the vendor again.' });
  };

  return (
    <div className="space-y-5 animate-fade-in">
      {embedded ? (
        <p className="text-sm text-muted-foreground">{t('cheques.subtitle', { defaultValue: 'Cheques received from customers and given to vendors, until they clear' })}</p>
      ) : (
        <PageHeader
          title={t('cheques.title', { defaultValue: 'Cheques' })}
          subtitle={t('cheques.subtitle', { defaultValue: 'Cheques received from customers and given to vendors, until they clear' })}
        />
      )}

      <div className="grid grid-cols-2 gap-3 max-w-xl">
        <div className="rounded-lg border p-3">
          <div className="text-xs text-muted-foreground">{t('cheques.toReceive', { defaultValue: 'Received, not cleared yet' })}</div>
          <div className="font-mono text-lg font-semibold">{npr(openTotal(true))}</div>
          <div className="text-[11px] text-muted-foreground">{t('cheques.count', { count: open(true).length, defaultValue: '{{count}} cheque(s)' })}</div>
        </div>
        <div className="rounded-lg border p-3">
          <div className="text-xs text-muted-foreground">{t('cheques.toPayOut', { defaultValue: 'Issued, not cashed yet' })}</div>
          <div className="font-mono text-lg font-semibold">{npr(openTotal(false))}</div>
          <div className="text-[11px] text-muted-foreground">{t('cheques.count', { count: open(false).length, defaultValue: '{{count}} cheque(s)' })}</div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1 rounded-lg bg-muted/40 p-1">
          {[['received', t('cheques.tabReceived', { defaultValue: 'Received' })], ['issued', t('cheques.tabIssued', { defaultValue: 'Issued' })]].map(([k, label]) => (
            <button key={k} type="button" onClick={() => setTab(k)}
              className={cn('rounded-md px-3 py-1.5 text-xs font-medium', tab === k ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground')}>{label}</button>
          ))}
        </div>
        <Select value={show} onValueChange={setShow}>
          <SelectTrigger className="h-8 w-40 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="open">{t('cheques.showOpen', { defaultValue: 'Not cleared yet' })}</SelectItem>
            <SelectItem value="postDated">{t('cheques.showPostDated', { defaultValue: 'Post-dated (date not come)' })}</SelectItem>
            <SelectItem value="all">{t('cheques.showAll', { defaultValue: 'All cheques' })}</SelectItem>
          </SelectContent>
        </Select>
        {(banks || []).length > 1 && (
          <Select value={bankFilter} onValueChange={setBankFilter}>
            <SelectTrigger className="h-8 w-48 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('cheques.allBanks', { defaultValue: 'All banks' })}</SelectItem>
              {banks.map((b) => <SelectItem key={b.id} value={b.id}>{b.bankName} · {b.accountNumber}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">{t('cheques.colDate', { defaultValue: 'Date on cheque' })}</th>
              <th className="px-3 py-2 font-medium">{t('cheques.colNumber', { defaultValue: 'Cheque no.' })}</th>
              <th className="px-3 py-2 font-medium">{tab === 'received' ? t('cheques.colFrom', { defaultValue: 'From' }) : t('cheques.colTo', { defaultValue: 'To' })}</th>
              <th className="px-3 py-2 font-medium">{t('cheques.colFor', { defaultValue: 'For' })}</th>
              <th className="px-3 py-2 font-medium">{t('cheques.colBank', { defaultValue: 'Bank' })}</th>
              <th className="px-3 py-2 text-right font-medium">{t('cheques.colAmount', { defaultValue: 'Amount' })}</th>
              <th className="px-3 py-2 font-medium">{t('cheques.colStatus', { defaultValue: 'Status' })}</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {isLoading ? (
              <tr><td colSpan={8} className="py-10 text-center text-muted-foreground">{t('cheques.loading', { defaultValue: 'Loading…' })}</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={8} className="py-10 text-center text-muted-foreground">
                {t('cheques.empty', { defaultValue: 'No cheques here. They appear when a bill is paid or received by Cheque.' })}
              </td></tr>
            ) : rows.map((c) => {
              const openNow = ['ISSUED', 'DEPOSITED'].includes(c.status);
              const due = openNow && day(c.dateAd) <= today();
              const notYet = openNow && day(c.dateAd) > today();
              return (
                <tr key={c.id} className={due ? 'bg-amber-50/60 dark:bg-amber-950/20' : ''}>
                  <td className="px-3 py-2 text-xs">
                    <div>{c.dateBs || day(c.dateAd)}</div>
                    <div className="text-muted-foreground">{day(c.dateAd)}</div>
                    {notYet && <span className="rounded bg-amber-100 px-1 text-[10px] text-amber-800 dark:bg-amber-950 dark:text-amber-300">{t('cheques.postDated', { defaultValue: 'Post-dated' })}</span>}
                    {due && <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-400">{t('cheques.canDeposit', { defaultValue: c.isReceivable ? 'Can be deposited' : 'Can be cashed' })}</span>}
                  </td>
                  <td className="px-3 py-2 font-mono text-xs">
                    <div className="flex items-center gap-1.5">
                      {c.chequeNumber || '—'}
                      <PaymentProofLinks files={c.files} title={t('cheques.viewFiles', { defaultValue: 'Cheque photo / payment proof' })} />
                    </div>
                    <button type="button" className="mt-0.5 inline-flex items-center gap-0.5 font-sans text-[11px] text-primary hover:underline"
                      onClick={() => setPhotoFor({ cheque: c, files: c.chequeFiles || [] })}>
                      <Paperclip className="h-3 w-3" />{(c.chequeFiles || []).length ? t('cheques.changePhoto', { defaultValue: 'Change photo' }) : t('cheques.addPhoto', { defaultValue: 'Add photo' })}
                    </button>
                  </td>
                  <td className="px-3 py-2 font-medium">{c.partyName}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{c.notes || '—'}</td>
                  <td className="px-3 py-2 text-xs">{c.bankAccount ? `${c.bankAccount.bankName} · ${c.bankAccount.accountNumber}` : <span className="text-muted-foreground">—</span>}</td>
                  <td className="px-3 py-2 text-right font-mono font-semibold">{npr(c.amount)}</td>
                  <td className="px-3 py-2"><span className={cn('rounded px-2 py-0.5 text-[11px] font-medium', STATUS_STYLE[c.status])}>{statusLabel(c)}</span></td>
                  <td className="px-3 py-2">
                    <div className="flex items-center justify-end gap-1">
                      {notYet && (
                        <span className="text-[11px] text-muted-foreground">{c.isReceivable
                            ? t('cheques.fromDate', { date: c.dateBs || day(c.dateAd), defaultValue: 'Deposit from {{date}}' })
                            : t('cheques.cashFrom', { date: c.dateBs || day(c.dateAd), defaultValue: 'Can be cashed from {{date}}' })}</span>
                      )}
                      {actionsFor(c).map((s) => (
                        <Button key={s} size="sm" variant={s === 'CLEARED' || s === 'DEPOSITED' ? 'outline' : 'ghost'}
                          className={cn('h-7 px-2 text-xs', (s === 'BOUNCED' || s === 'CANCELLED') && 'text-destructive')}
                          onClick={() => start(c, s)}>{actionLabel(s, c)}</Button>
                      ))}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <Dialog open={!!photoFor} onOpenChange={(o) => { if (!o && !savingPhoto) setPhotoFor(null); }}>
        <DialogContent className="max-w-md">
          {photoFor && (
            <>
              <DialogHeader>
                <DialogTitle>{t('cheques.photoTitle', { defaultValue: 'Cheque photo' })} — {photoFor.cheque.chequeNumber}</DialogTitle>
                <DialogDescription>{photoFor.cheque.partyName} · {npr(photoFor.cheque.amount)}</DialogDescription>
              </DialogHeader>
              <FileAttachmentZone files={photoFor.files} onChange={(files) => setPhotoFor((p) => ({ ...p, files }))} maxFiles={4}
                label={t('cheques.photoHint', { defaultValue: 'Front and back of the cheque' })} />
              <p className="text-[11px] text-muted-foreground">{t('cheques.photoMemoNote', { defaultValue: "Saved in Memo → Supporting Documents. Proof given with the payment stays with the payment." })}</p>
              <DialogFooter>
                <Button variant="outline" disabled={savingPhoto} onClick={() => setPhotoFor(null)}>{t('cheques.back', { defaultValue: 'Back' })}</Button>
                <Button disabled={savingPhoto} onClick={savePhoto}>{savingPhoto ? t('cheques.saving', { defaultValue: 'Saving…' }) : t('cheques.savePhoto', { defaultValue: 'Save' })}</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!action} onOpenChange={(o) => { if (!o) setAction(null); }}>
        <DialogContent className="max-w-md">
          {action && (
            <>
              <DialogHeader>
                <DialogTitle>{actionLabel(action.status, action.cheque)} — {action.cheque.chequeNumber}</DialogTitle>
                <DialogDescription>{action.cheque.partyName} · {npr(action.cheque.amount)}</DialogDescription>
              </DialogHeader>
              <p className="text-sm">{explain(action.status, action.cheque)}</p>
              {(action.status === 'DEPOSITED' || action.status === 'CLEARED') && (
                <BankAccountSelect banks={banks} value={bank} onChange={setBank}
                  label={action.cheque.isReceivable ? t('banks.depositInto', { defaultValue: 'Deposit into' }) : t('banks.chequeFrom', { defaultValue: 'Cheque from (our bank)' })} />
              )}
              <DialogFooter>
                <Button variant="outline" onClick={() => setAction(null)}>{t('cheques.back', { defaultValue: 'Back' })}</Button>
                <Button onClick={confirm} disabled={saving} variant={action.status === 'BOUNCED' || action.status === 'CANCELLED' ? 'destructive' : 'default'}>
                  {saving ? t('cheques.saving', { defaultValue: 'Saving…' }) : t('cheques.confirm', { defaultValue: 'Confirm' })}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
