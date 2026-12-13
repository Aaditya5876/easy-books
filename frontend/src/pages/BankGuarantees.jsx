import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { bankGuaranteeApi } from '@/api';
import PageHeader from '../components/shared/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SmartNumberInput } from '@/components/ui/smart-number-input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { BankAccountSelect, useBankAccounts } from '../components/shared/BankAccountSelect';
import { apiErrorMessage, round2 } from '@/lib/bills';
import { useIdempotencyKey } from '@/lib/useIdempotencyKey';
import { cn } from '@/lib/utils';
import { FileAttachmentZone } from '@/components/ui/file-attachment-zone';
import { fileUrl } from '@/lib/fileUrl';
import { Paperclip } from 'lucide-react';

const npr = (n) => `NPR ${round2(n).toLocaleString('en-IN')}`;
const localToday = () => new Date().toLocaleDateString('en-CA');
const day = (d) => (d ? String(d).slice(0, 10) : '');
const KINDS = ['BID', 'PERFORMANCE', 'ADVANCE', 'OTHER'];
const EMPTY = { bgNumber: '', partyName: '', kind: 'PERFORMANCE', bankAccountId: '', bankName: '', amount: '', marginAmount: '', commission: '', issuedDateAd: localToday(), expiryDateAd: '', purpose: '', attachments: [] };

const STATUS_STYLE = {
  ACTIVE: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
  RELEASED: 'bg-muted text-muted-foreground',
  EXPIRED: 'bg-muted text-muted-foreground',
  CLAIMED: 'bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300',
};

// Bank guarantees JBL gave (through its bank, to a client: bid / performance /
// advance) and received (from a vendor's bank). The guarantee itself is not
// money; the margin the bank blocks, its commission and any claim are booked.
export default function BankGuarantees() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const banks = useBankAccounts();
  const saveKey = useIdempotencyKey();
  const [tab, setTab] = useState('GIVEN');
  const [show, setShow] = useState('ACTIVE');
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [action, setAction] = useState(null); // { bg, type: 'extend' | 'release' | 'expire' | 'claim' }
  const [actionForm, setActionForm] = useState({ expiryDateAd: '', commission: '', amount: '', bankAccountId: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // The certificate of one guarantee: { bg, files } while its dialog is open.
  const [cert, setCert] = useState(null);

  const { data: list = [], isLoading } = useQuery({
    queryKey: ['bank-guarantees'],
    queryFn: () => bankGuaranteeApi.list().then((r) => (Array.isArray(r.data) ? r.data : [])),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['bank-guarantees'] });

  const kindLabel = (k) => ({
    BID: t('bg.kindBID', { defaultValue: 'Bid bond (tender)' }),
    PERFORMANCE: t('bg.kindPERFORMANCE', { defaultValue: 'Performance' }),
    ADVANCE: t('bg.kindADVANCE', { defaultValue: 'Advance payment' }),
    OTHER: t('bg.kindOTHER', { defaultValue: 'Other' }),
  }[k] || '—');
  const statusLabel = (s) => ({
    ACTIVE: t('bg.statusACTIVE', { defaultValue: 'Active' }),
    RELEASED: t('bg.statusRELEASED', { defaultValue: 'Released' }),
    EXPIRED: t('bg.statusEXPIRED', { defaultValue: 'Expired' }),
    CLAIMED: t('bg.statusCLAIMED', { defaultValue: 'Claimed' }),
  }[s] || s);

  const rows = useMemo(() => list
    .filter((b) => b.direction === tab)
    .filter((b) => (show === 'ACTIVE' ? b.status === 'ACTIVE' : b.status !== 'ACTIVE')), [list, tab, show]);
  const active = list.filter((b) => b.direction === tab && b.status === 'ACTIVE');
  const activeAmount = round2(active.reduce((s, b) => s + Number(b.amount), 0));
  const marginHeld = round2(active.reduce((s, b) => s + Number(b.marginAmount), 0));
  const expiringSoon = active.filter((b) => b.daysLeft <= 30).length;

  function openAdd() {
    setForm({ ...EMPTY, issuedDateAd: localToday() });
    setError('');
    setAdding(true);
  }

  async function saveNew() {
    const given = tab === 'GIVEN';
    const amount = Number(form.amount);
    const margin = Number(form.marginAmount || 0);
    if (!form.bgNumber.trim() || !form.partyName.trim()) return setError(t('bg.errRequired', { defaultValue: 'BG number and party are required.' }));
    if (!(amount > 0)) return setError(t('bg.errAmount', { defaultValue: 'Enter the guarantee amount.' }));
    if (!form.expiryDateAd || form.expiryDateAd < form.issuedDateAd) return setError(t('bg.errExpiry', { defaultValue: 'Expiry date must be on or after the issue date.' }));
    if (given && margin > amount) return setError(t('bg.errMargin', { defaultValue: "Margin can't be more than the guarantee amount." }));
    if (!given && !form.bankName.trim()) return setError(t('bg.errBankName', { defaultValue: 'Write the bank that gave the guarantee.' }));
    setSaving(true);
    try {
      await bankGuaranteeApi.create({
        direction: tab, kind: form.kind, bgNumber: form.bgNumber.trim(), partyName: form.partyName.trim(), amount,
        issuedDateAd: form.issuedDateAd, expiryDateAd: form.expiryDateAd,
        ...(form.purpose.trim() ? { purpose: form.purpose.trim() } : {}),
        ...(form.attachments.length ? { attachments: form.attachments.map((f) => f.url) } : {}),
        ...(given
          ? { marginAmount: margin, commission: Number(form.commission || 0), ...(form.bankAccountId ? { bankAccountId: form.bankAccountId } : {}) }
          : { bankName: form.bankName.trim() }),
      }, { idempotencyKey: saveKey.key });
      saveKey.renew();
      toast.success(t('bg.saved', { defaultValue: 'Bank guarantee saved' }));
      setAdding(false);
      refresh();
    } catch (err) {
      setError(apiErrorMessage(err, t('bg.saveFailed', { defaultValue: 'Could not save the guarantee' })));
    } finally {
      setSaving(false);
    }
  }

  async function saveCertificate() {
    setSaving(true);
    try {
      await bankGuaranteeApi.update(cert.bg.id, { attachments: cert.files.map((f) => f.url) });
      toast.success(t('bg.certSaved', { defaultValue: 'Certificate saved — also in Memo → Supporting Documents' }));
      setCert(null);
      refresh();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('bg.certFailed', { defaultValue: 'Could not save the certificate' })));
    } finally {
      setSaving(false);
    }
  }

  function startAction(bg, type) {
    setAction({ bg, type });
    setActionForm({ expiryDateAd: '', commission: '', amount: String(Number(bg.amount)), bankAccountId: '' });
    setError('');
  }

  async function doAction() {
    const { bg, type } = action;
    setSaving(true);
    try {
      if (type === 'extend') {
        await bankGuaranteeApi.extend(bg.id, { expiryDateAd: actionForm.expiryDateAd, ...(Number(actionForm.commission) > 0 ? { commission: Number(actionForm.commission) } : {}) });
      } else if (type === 'claim') {
        await bankGuaranteeApi.claim(bg.id, { amount: Number(actionForm.amount), ...(actionForm.bankAccountId ? { bankAccountId: actionForm.bankAccountId } : {}) });
      } else if (type === 'release') {
        await bankGuaranteeApi.release(bg.id);
      } else {
        await bankGuaranteeApi.expire(bg.id);
      }
      toast.success(t('bg.updated', { number: bg.bgNumber, defaultValue: 'Bank guarantee {{number}} updated' }));
      setAction(null);
      refresh();
    } catch (err) {
      setError(apiErrorMessage(err, t('bg.updateFailed', { defaultValue: 'Could not update the guarantee' })));
    } finally {
      setSaving(false);
    }
  }

  const given = tab === 'GIVEN';
  const actionTitle = (type) => ({
    extend: t('bg.doExtend', { defaultValue: 'Extend' }),
    release: t('bg.doRelease', { defaultValue: 'Released' }),
    expire: t('bg.doExpire', { defaultValue: 'Expired' }),
    claim: t('bg.doClaim', { defaultValue: 'Claimed' }),
  }[type]);
  const explain = (bg, type) => {
    const g = bg.direction === 'GIVEN';
    const margin = Number(bg.marginAmount);
    if (type === 'extend') return g
      ? t('bg.explainExtendGiven', { defaultValue: 'The bank extends the guarantee to a new date. Enter the extension fee if the bank charged one.' })
      : t('bg.explainExtendReceived', { defaultValue: "The vendor's bank extended it to a new date." });
    if (type === 'release' || type === 'expire') return g && margin > 0
      ? t('bg.explainCloseMargin', { margin: npr(margin), defaultValue: 'It is over. The margin of {{margin}} comes back to the bank account.' })
      : t('bg.explainClose', { defaultValue: 'It is over; nothing to book.' });
    return g
      ? t('bg.explainClaimGiven', { margin: npr(margin), defaultValue: 'The party asked the bank to pay. The margin ({{margin}}) is used first and the rest comes out of the bank account; it is booked as a loss.' })
      : t('bg.explainClaimReceived', { defaultValue: "You asked the vendor's bank to pay: the money comes into your bank account." });
  };

  return (
    <div className="space-y-5 animate-fade-in">
      <PageHeader
        title={t('bg.title', { defaultValue: 'Bank Guarantees' })}
        subtitle={t('bg.subtitle', { defaultValue: 'Guarantees given through your bank and received from vendors' })}
        onAdd={openAdd}
        canAdd
        addLabel={given ? t('bg.addGiven', { defaultValue: 'Add guarantee given' }) : t('bg.addReceived', { defaultValue: 'Add guarantee received' })}
      />

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1 rounded-lg bg-muted/40 p-1">
          {[['GIVEN', t('bg.tabGiven', { defaultValue: 'Given by us' })], ['RECEIVED', t('bg.tabReceived', { defaultValue: 'Received' })]].map(([k, label]) => (
            <button key={k} type="button" onClick={() => setTab(k)}
              className={cn('rounded-md px-3 py-1.5 text-xs font-medium', tab === k ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground')}>{label}</button>
          ))}
        </div>
        <Select value={show} onValueChange={setShow}>
          <SelectTrigger className="h-8 w-36 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ACTIVE">{t('bg.showActive', { defaultValue: 'Active' })}</SelectItem>
            <SelectItem value="CLOSED">{t('bg.showClosed', { defaultValue: 'Closed' })}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 max-w-2xl">
        <div className="rounded-lg border p-3">
          <div className="text-xs text-muted-foreground">{t('bg.activeTotal', { defaultValue: 'Active guarantees' })}</div>
          <div className="font-mono text-lg font-semibold">{npr(activeAmount)}</div>
          <div className="text-[11px] text-muted-foreground">{t('bg.count', { count: active.length, defaultValue: '{{count}} guarantee(s)' })}</div>
        </div>
        {given && (
          <div className="rounded-lg border p-3">
            <div className="text-xs text-muted-foreground">{t('bg.marginHeld', { defaultValue: 'Margin held by bank' })}</div>
            <div className="font-mono text-lg font-semibold">{npr(marginHeld)}</div>
          </div>
        )}
        <div className={cn('rounded-lg border p-3', expiringSoon > 0 && 'border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30')}>
          <div className="text-xs text-muted-foreground">{t('bg.expiringSoon', { defaultValue: 'Expiring within 30 days' })}</div>
          <div className="font-mono text-lg font-semibold">{expiringSoon}</div>
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">{t('bg.colNumber', { defaultValue: 'BG no.' })}</th>
              <th className="px-3 py-2 font-medium">{given ? t('bg.colInFavour', { defaultValue: 'In favour of' }) : t('bg.colFrom', { defaultValue: 'From (vendor)' })}</th>
              <th className="px-3 py-2 font-medium">{t('bg.colKind', { defaultValue: 'Type' })}</th>
              <th className="px-3 py-2 font-medium">{t('bg.colBank', { defaultValue: 'Bank' })}</th>
              <th className="px-3 py-2 text-right font-medium">{t('bg.colAmount', { defaultValue: 'Amount' })}</th>
              {given && <th className="px-3 py-2 text-right font-medium">{t('bg.colMargin', { defaultValue: 'Margin' })}</th>}
              <th className="px-3 py-2 font-medium">{t('bg.colExpiry', { defaultValue: 'Expires' })}</th>
              <th className="px-3 py-2 font-medium">{t('bg.colStatus', { defaultValue: 'Status' })}</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {isLoading ? (
              <tr><td colSpan={9} className="py-10 text-center text-muted-foreground">{t('bg.loading', { defaultValue: 'Loading…' })}</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={9} className="py-10 text-center text-muted-foreground">{t('bg.empty', { defaultValue: 'No bank guarantees here.' })}</td></tr>
            ) : rows.map((b) => {
              const isActive = b.status === 'ACTIVE';
              const late = isActive && b.daysLeft < 0;
              const soon = isActive && b.daysLeft >= 0 && b.daysLeft <= 30;
              return (
                <tr key={b.id} className={late ? 'bg-red-50/60 dark:bg-red-950/20' : soon ? 'bg-amber-50/60 dark:bg-amber-950/20' : ''}>
                  <td className="px-3 py-2 font-mono text-xs">
                    {b.bgNumber}
                    <div className="mt-0.5 flex flex-wrap items-center gap-1 font-sans">
                      {(b.attachments || []).map((u, i) => (
                        <a key={u} href={fileUrl(u)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-[11px] text-primary hover:underline">
                          <Paperclip className="h-3 w-3" />{t('bg.certificate', { defaultValue: 'Certificate' })}{b.attachments.length > 1 ? ` ${i + 1}` : ''}
                        </a>
                      ))}
                      <button type="button" className="text-[11px] text-muted-foreground hover:text-foreground hover:underline"
                        onClick={() => setCert({ bg: b, files: (b.attachments || []).map((url) => ({ url, originalName: t('bg.certificate', { defaultValue: 'Certificate' }) })) })}>
                        {b.attachments?.length ? t('bg.certChange', { defaultValue: 'Change' }) : t('bg.certAttach', { defaultValue: '+ Certificate' })}
                      </button>
                    </div>
                  </td>
                  <td className="px-3 py-2 font-medium">{b.partyName}{b.purpose && <div className="text-[11px] font-normal text-muted-foreground">{b.purpose}</div>}</td>
                  <td className="px-3 py-2 text-xs">{kindLabel(b.kind)}</td>
                  <td className="px-3 py-2 text-xs">
                    {/* Ours: our bank account. Received: the vendor's bank (plus where a claim was paid into). */}
                    {b.direction === 'GIVEN' && b.bankAccount ? `${b.bankAccount.bankName} · ${b.bankAccount.accountNumber}` : b.bankName}
                    {b.direction === 'RECEIVED' && b.status === 'CLAIMED' && b.bankAccount && (
                      <div className="text-[11px] text-muted-foreground">{t('bg.paidInto', { bank: b.bankAccount.bankName, defaultValue: 'paid into {{bank}}' })}</div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right font-mono font-semibold">{npr(b.amount)}</td>
                  {given && <td className="px-3 py-2 text-right font-mono text-xs">{Number(b.marginAmount) ? npr(b.marginAmount) : '—'}</td>}
                  <td className="px-3 py-2 text-xs">
                    <div>{b.expiryDateBs || day(b.expiryDateAd)}</div>
                    <div className="text-muted-foreground">{day(b.expiryDateAd)}</div>
                    {isActive && (
                      <span className={cn('text-[10px] font-semibold', late ? 'text-red-600' : soon ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground')}>
                        {late
                          ? t('bg.expiredAgo', { count: -b.daysLeft, defaultValue: 'Expired {{count}} day(s) ago' })
                          : t('bg.daysLeft', { count: b.daysLeft, defaultValue: '{{count}} day(s) left' })}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <span className={cn('rounded px-2 py-0.5 text-[11px] font-medium', STATUS_STYLE[b.status])}>{statusLabel(b.status)}</span>
                    {b.status === 'CLAIMED' && <div className="text-[11px] text-muted-foreground">{npr(b.claimedAmount)}</div>}
                  </td>
                  <td className="px-3 py-2">
                    {isActive && (
                      <div className="flex justify-end gap-1">
                        {['extend', 'release', 'expire', 'claim'].map((type) => (
                          <Button key={type} size="sm" variant={type === 'extend' ? 'outline' : 'ghost'}
                            className={cn('h-7 px-2 text-xs', type === 'claim' && 'text-destructive')} onClick={() => startAction(b, type)}>
                            {actionTitle(type)}
                          </Button>
                        ))}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Add */}
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{given ? t('bg.addGiven', { defaultValue: 'Add guarantee given' }) : t('bg.addReceived', { defaultValue: 'Add guarantee received' })}</DialogTitle>
            <DialogDescription>
              {given
                ? t('bg.addGivenHelp', { defaultValue: 'Your bank promises the client it will pay if you do not. Only the margin the bank blocks and its commission leave your bank account.' })
                : t('bg.addReceivedHelp', { defaultValue: "A vendor's bank promises to pay you if the vendor does not deliver. Nothing is booked unless you claim it." })}
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">{t('bg.bgNumber', { defaultValue: 'BG number' })} *</Label>
              <Input className="h-8 text-sm" value={form.bgNumber} onChange={(e) => setForm({ ...form, bgNumber: e.target.value })} />
            </div>
            <div>
              <Label className="text-xs">{t('bg.kind', { defaultValue: 'Type' })}</Label>
              <Select value={form.kind} onValueChange={(v) => setForm({ ...form, kind: v })}>
                <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                <SelectContent>{KINDS.map((k) => <SelectItem key={k} value={k}>{kindLabel(k)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="col-span-2">
              <Label className="text-xs">{given ? t('bg.inFavourOf', { defaultValue: 'In favour of (client)' }) : t('bg.fromVendor', { defaultValue: 'From (vendor)' })} *</Label>
              <Input className="h-8 text-sm" value={form.partyName} onChange={(e) => setForm({ ...form, partyName: e.target.value })} />
            </div>
            {given ? (
              <BankAccountSelect className="col-span-2" banks={banks} value={form.bankAccountId} onChange={(id) => setForm((f) => ({ ...f, bankAccountId: id }))}
                label={t('bg.ourBank', { defaultValue: 'Our bank (gives the guarantee)' })} />
            ) : (
              <div className="col-span-2">
                <Label className="text-xs">{t('bg.theirBank', { defaultValue: "Vendor's bank" })} *</Label>
                <Input className="h-8 text-sm" value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} />
              </div>
            )}
            <div>
              <Label className="text-xs">{t('bg.amount', { defaultValue: 'Guarantee amount' })} *</Label>
              <SmartNumberInput className="h-8 text-sm" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} placeholder="0" />
            </div>
            {given && (
              <>
                <div>
                  <Label className="text-xs">{t('bg.margin', { defaultValue: 'Margin blocked by bank' })}</Label>
                  <SmartNumberInput className="h-8 text-sm" value={form.marginAmount} onChange={(e) => setForm({ ...form, marginAmount: e.target.value })} placeholder="0" />
                </div>
                <div>
                  <Label className="text-xs">{t('bg.commission', { defaultValue: 'Bank commission' })}</Label>
                  <SmartNumberInput className="h-8 text-sm" value={form.commission} onChange={(e) => setForm({ ...form, commission: e.target.value })} placeholder="0" />
                </div>
              </>
            )}
            <div>
              <Label className="text-xs">{t('bg.issued', { defaultValue: 'Issue date' })}</Label>
              <Input type="date" className="h-8 text-sm" value={form.issuedDateAd} onChange={(e) => setForm({ ...form, issuedDateAd: e.target.value })} />
            </div>
            <div>
              <Label className="text-xs">{t('bg.expiry', { defaultValue: 'Expiry date' })} *</Label>
              <Input type="date" className="h-8 text-sm" value={form.expiryDateAd} onChange={(e) => setForm({ ...form, expiryDateAd: e.target.value })} />
            </div>
            <div className="col-span-2">
              <Label className="text-xs">{t('bg.purpose', { defaultValue: 'For (tender / contract)' })}</Label>
              <Input className="h-8 text-sm" value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} />
            </div>
            <div className="col-span-2">
              <Label className="text-xs">{t('bg.certificateLabel', { defaultValue: 'Guarantee certificate' })}</Label>
              <FileAttachmentZone
                files={form.attachments}
                onChange={(files) => setForm((f) => ({ ...f, attachments: files }))}
                label={t('bg.certificateHint', { defaultValue: 'Photo or PDF of the certificate from the bank — also filed in Memo → Supporting Documents' })}
                className="mt-1"
              />
            </div>
          </div>
          {given && Number(form.marginAmount) + Number(form.commission) > 0 && (
            <p className="text-xs text-muted-foreground">
              {t('bg.leavesBank', { amount: npr(Number(form.marginAmount || 0) + Number(form.commission || 0)), defaultValue: '{{amount}} leaves your bank account now (margin + commission).' })}
            </p>
          )}
          {error && <p className="text-xs text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setAdding(false)}>{t('bg.cancel', { defaultValue: 'Cancel' })}</Button>
            <Button onClick={saveNew} disabled={saving}>{saving ? t('bg.saving', { defaultValue: 'Saving…' }) : t('bg.save', { defaultValue: 'Save' })}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* The certificate: add, change or remove at any time */}
      <Dialog open={!!cert} onOpenChange={(o) => { if (!o) setCert(null); }}>
        <DialogContent className="max-w-md">
          {cert && (
            <>
              <DialogHeader>
                <DialogTitle>{t('bg.certificateLabel', { defaultValue: 'Guarantee certificate' })} — {cert.bg.bgNumber}</DialogTitle>
                <DialogDescription>{t('bg.certDesc', { defaultValue: 'Photo or PDF of the certificate from the bank. It is also filed in Memo → Supporting Documents.' })}</DialogDescription>
              </DialogHeader>
              <FileAttachmentZone files={cert.files} onChange={(files) => setCert((c) => ({ ...c, files }))} label={t('bg.certificateHintShort', { defaultValue: 'Attach the certificate (photo or PDF)' })} />
              <DialogFooter>
                <Button variant="outline" onClick={() => setCert(null)}>{t('bg.cancel', { defaultValue: 'Cancel' })}</Button>
                <Button onClick={saveCertificate} disabled={saving}>{saving ? t('bg.saving', { defaultValue: 'Saving…' }) : t('bg.save', { defaultValue: 'Save' })}</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Extend / Released / Expired / Claimed */}
      <Dialog open={!!action} onOpenChange={(o) => { if (!o) setAction(null); }}>
        <DialogContent className="max-w-md">
          {action && (
            <>
              <DialogHeader>
                <DialogTitle>{actionTitle(action.type)} — {action.bg.bgNumber}</DialogTitle>
                <DialogDescription>{action.bg.partyName} · {npr(action.bg.amount)}</DialogDescription>
              </DialogHeader>
              <p className="text-sm">{explain(action.bg, action.type)}</p>
              {action.type === 'extend' && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-xs">{t('bg.newExpiry', { defaultValue: 'New expiry date' })}</Label>
                    <Input type="date" className="h-8 text-sm" value={actionForm.expiryDateAd} onChange={(e) => setActionForm({ ...actionForm, expiryDateAd: e.target.value })} />
                  </div>
                  {action.bg.direction === 'GIVEN' && (
                    <div>
                      <Label className="text-xs">{t('bg.extensionFee', { defaultValue: 'Extension fee' })}</Label>
                      <SmartNumberInput className="h-8 text-sm" value={actionForm.commission} onChange={(e) => setActionForm({ ...actionForm, commission: e.target.value })} placeholder="0" />
                    </div>
                  )}
                </div>
              )}
              {action.type === 'claim' && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-xs">{t('bg.claimedAmount', { defaultValue: 'Amount claimed' })}</Label>
                    <SmartNumberInput className="h-8 text-sm" value={actionForm.amount} onChange={(e) => setActionForm({ ...actionForm, amount: e.target.value })} />
                  </div>
                  {action.bg.direction === 'RECEIVED' && (
                    <BankAccountSelect banks={banks} value={actionForm.bankAccountId} onChange={(id) => setActionForm((f) => ({ ...f, bankAccountId: id }))}
                      label={t('bg.receivedInto', { defaultValue: 'Received into' })} />
                  )}
                </div>
              )}
              {error && <p className="text-xs text-destructive">{error}</p>}
              <DialogFooter>
                <Button variant="outline" onClick={() => setAction(null)}>{t('bg.back', { defaultValue: 'Back' })}</Button>
                <Button onClick={doAction} disabled={saving || (action.type === 'extend' && !actionForm.expiryDateAd)}
                  variant={action.type === 'claim' ? 'destructive' : 'default'}>
                  {saving ? t('bg.saving', { defaultValue: 'Saving…' }) : t('bg.confirm', { defaultValue: 'Confirm' })}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
