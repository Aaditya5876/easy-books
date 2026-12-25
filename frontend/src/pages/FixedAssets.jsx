import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { fixedAssetApi, vendorApi } from '@/api';
import PageHeader from '../components/shared/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SmartNumberInput } from '@/components/ui/smart-number-input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import PayNowSection, { EMPTY_PAY_NOW, payErrorText } from '../components/shared/PayNowSection';
import { BankAccountSelect, useBankAccounts } from '../components/shared/BankAccountSelect';
import { apiErrorMessage, buildPayNow, round2, validatePayNow } from '@/lib/bills';
import InfoTip from '@/components/shared/InfoTip';
import { useIdempotencyKey } from '@/lib/useIdempotencyKey';
import { cn } from '@/lib/utils';
import { FileAttachmentZone } from '@/components/ui/file-attachment-zone';

const npr = (n) => `NPR ${round2(n).toLocaleString('en-IN')}`;
const localToday = () => new Date().toLocaleDateString('en-CA');
const day = (d) => (d ? String(d).slice(0, 10) : '');
const VAT = 0.13;
const CATEGORIES = ['Computers', 'Furniture', 'Vehicles', 'Machinery', 'Building', 'Other'];
const EMPTY = { assetName: '', category: 'Computers', assetCode: '', purchaseDateAd: localToday(), vendorName: '', vendorBillNumber: '', cost: '', isVat: true, usefulLifeYears: '5', salvageValue: '', notes: '', attachments: [], pay: EMPTY_PAY_NOW };

// Things JBL owns and uses for years (computers, shelves, a bike…). Bought
// through a purchase bill (vendor, VAT, udharo / paid), their cost is spread
// over their useful life by "Run depreciation" (straight-line), and they are
// sold or scrapped with Dispose.
export default function FixedAssets() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const banks = useBankAccounts();
  const saveKey = useIdempotencyKey();
  const [show, setShow] = useState('ACTIVE');
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [vendors, setVendors] = useState([]);
  const [running, setRunning] = useState(false);
  const [runDate, setRunDate] = useState(localToday());
  const [preview, setPreview] = useState(null);
  const [editing, setEditing] = useState(null);
  const [disposing, setDisposing] = useState(null);
  const [disposeForm, setDisposeForm] = useState({ date: localToday(), amount: '', isVat: false, method: 'CASH', bankAccountId: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const { data: assets = [], isLoading } = useQuery({
    queryKey: ['fixed-assets'],
    queryFn: () => fixedAssetApi.list().then((r) => (Array.isArray(r.data) ? r.data : [])),
  });
  const { data: runs = [] } = useQuery({
    queryKey: ['depreciation-runs'],
    queryFn: () => fixedAssetApi.runs().then((r) => (Array.isArray(r.data) ? r.data : [])),
  });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['fixed-assets'] }); qc.invalidateQueries({ queryKey: ['depreciation-runs'] }); };

  const active = assets.filter((a) => a.status === 'ACTIVE');
  const rows = show === 'ACTIVE' ? active : assets.filter((a) => a.status !== 'ACTIVE');
  const sum = (list, f) => round2(list.reduce((s, a) => s + Number(f(a) || 0), 0));
  const lastRun = runs.find((r) => !r.undoneAt);
  const catLabel = (c) => t(`assets.cat${c}`, { defaultValue: c });

  // Preview of a depreciation run when the dialog / date changes.
  useEffect(() => {
    if (!running || !runDate) return;
    setPreview(null);
    fixedAssetApi.previewDepreciation(runDate).then((r) => setPreview(r.data)).catch((err) => setPreview({ error: apiErrorMessage(err, '') }));
  }, [running, runDate]);

  function openAdd() {
    setForm({ ...EMPTY, purchaseDateAd: localToday() });
    setError('');
    setAdding(true);
    vendorApi.list().then((r) => setVendors(Array.isArray(r.data) ? r.data : [])).catch(() => setVendors([]));
  }

  const cost = Number(form.cost) || 0;
  const billTotal = round2(cost + (form.isVat ? cost * VAT : 0));
  const yearly = Number(form.usefulLifeYears) > 0 ? round2((cost - (Number(form.salvageValue) || 0)) / Number(form.usefulLifeYears)) : 0;

  async function saveNew() {
    if (!form.assetName.trim() || !form.vendorName.trim()) return setError(t('assets.errRequired', { defaultValue: 'Asset name and who you bought it from are required.' }));
    if (!(cost > 0)) return setError(t('assets.errCost', { defaultValue: 'Enter the cost before VAT.' }));
    if (!(Number(form.usefulLifeYears) > 0)) return setError(t('assets.errLife', { defaultValue: 'Enter how many years it will be used.' }));
    if ((Number(form.salvageValue) || 0) >= cost) return setError(t('assets.errSalvage', { defaultValue: 'Value at the end must be less than the cost.' }));
    const payErr = validatePayNow(form.pay, billTotal);
    if (payErr) return setError(payErrorText(t, payErr));
    setSaving(true);
    try {
      await fixedAssetApi.create({
        assetName: form.assetName.trim(), category: form.category, ...(form.assetCode.trim() ? { assetCode: form.assetCode.trim() } : {}),
        purchaseDateAd: form.purchaseDateAd, vendorName: form.vendorName.trim(),
        ...(form.vendorBillNumber.trim() ? { vendorBillNumber: form.vendorBillNumber.trim() } : {}),
        cost, isVat: form.isVat, usefulLifeYears: Number(form.usefulLifeYears), salvageValue: Number(form.salvageValue) || 0,
        ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
        payment: buildPayNow(form.pay),
        ...(form.attachments.length ? { attachments: form.attachments } : {}),
      }, { idempotencyKey: saveKey.key });
      saveKey.renew();
      toast.success(t('assets.saved', { defaultValue: 'Fixed asset saved — its purchase bill is in Purchases' }));
      setAdding(false);
      refresh();
    } catch (err) {
      setError(apiErrorMessage(err, t('assets.saveFailed', { defaultValue: 'Could not save the asset' })));
    } finally {
      setSaving(false);
    }
  }

  async function run() {
    setSaving(true);
    try {
      const res = await fixedAssetApi.runDepreciation(runDate);
      toast.success(t('assets.runDone', { amount: npr(res.data.totalDepreciation), count: res.data.assetsDepreciated, defaultValue: 'Depreciation {{amount}} booked for {{count}} asset(s)' }));
      setRunning(false);
      refresh();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('assets.runFailed', { defaultValue: 'Could not run depreciation' })));
    } finally {
      setSaving(false);
    }
  }

  async function undo() {
    if (!window.confirm(t('assets.undoConfirm', { date: day(lastRun.asOfDate), amount: npr(lastRun.total), defaultValue: 'Undo the depreciation run up to {{date}} ({{amount}})?' }))) return;
    try {
      await fixedAssetApi.undoLastRun();
      toast.success(t('assets.undone', { defaultValue: 'Depreciation run undone' }));
      refresh();
      setRunning(false);
    } catch (err) {
      toast.error(apiErrorMessage(err, t('assets.undoFailed', { defaultValue: 'Could not undo it' })));
    }
  }

  async function saveEdit() {
    setSaving(true);
    try {
      await fixedAssetApi.update(editing.id, {
        assetName: editing.assetName, assetCode: editing.assetCode || null, category: editing.category || null, notes: editing.notes || null,
        ...(editing.status === 'ACTIVE' ? { usefulLifeYears: Number(editing.usefulLifeYears), salvageValue: Number(editing.salvageValue) || 0 } : {}),
      });
      toast.success(t('assets.updated', { defaultValue: 'Asset updated' }));
      setEditing(null);
      refresh();
    } catch (err) {
      setError(apiErrorMessage(err, t('assets.saveFailed', { defaultValue: 'Could not save the asset' })));
    } finally {
      setSaving(false);
    }
  }

  async function remove(a) {
    if (!window.confirm(t('assets.deleteConfirm', { name: a.assetName, defaultValue: 'Delete "{{name}}"? Its purchase bill and payments are removed too.' }))) return;
    try {
      await fixedAssetApi.remove(a.id);
      toast.success(t('assets.deleted', { defaultValue: 'Asset deleted' }));
      refresh();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('assets.deleteFailed', { defaultValue: 'Could not delete it' })));
    }
  }

  function openDispose(a) {
    setDisposing(a);
    setDisposeForm({ date: localToday(), amount: '', isVat: false, method: 'CASH', bankAccountId: '' });
    setError('');
  }

  async function dispose() {
    setSaving(true);
    try {
      await fixedAssetApi.dispose(disposing.id, {
        disposalDateAd: disposeForm.date, disposalAmount: Number(disposeForm.amount) || 0, isVat: disposeForm.isVat,
        paymentMethod: disposeForm.method, ...(disposeForm.method !== 'CASH' && disposeForm.bankAccountId ? { bankAccountId: disposeForm.bankAccountId } : {}),
      });
      toast.success(t('assets.disposed', { name: disposing.assetName, defaultValue: '{{name}} disposed' }));
      setDisposing(null);
      refresh();
    } catch (err) {
      setError(apiErrorMessage(err, t('assets.disposeFailed', { defaultValue: 'Could not dispose it' })));
    } finally {
      setSaving(false);
    }
  }

  // Book value on the disposal day (if that is today: after today's depreciation).
  const disposeBook = disposing ? round2(disposing.bookValue - (disposeForm.date === localToday() ? disposing.dueNow : 0)) : 0;
  const disposeGain = round2((Number(disposeForm.amount) || 0) - disposeBook);

  return (
    <div className="space-y-5 animate-fade-in">
      <PageHeader
        title={t('assets.title', { defaultValue: 'Fixed Assets' })}
        subtitle={t('assets.subtitle', { defaultValue: 'Things the business owns and uses for years — computers, furniture, vehicles' })}
        onAdd={openAdd}
        canAdd
        addLabel={t('assets.add', { defaultValue: 'Add asset' })}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          [t('assets.totalCost', { defaultValue: 'Cost (active)' }), sum(active, (a) => a.cost)],
          [t('assets.totalDep', { defaultValue: 'Depreciated so far' }), sum(active, (a) => a.accumulatedDepreciation)],
          [t('assets.totalBook', { defaultValue: 'Book value' }), sum(active, (a) => a.bookValue)],
          [t('assets.dueNow', { defaultValue: 'Depreciation not booked yet' }), sum(active, (a) => a.dueNow)],
        ].map(([label, v], i) => (
          <div key={label} className={cn('rounded-lg border p-3', i === 3 && v > 0 && 'border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30')}>
            <div className="text-xs text-muted-foreground">{label}</div>
            <div className="font-mono text-lg font-semibold">{npr(v)}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Select value={show} onValueChange={setShow}>
          <SelectTrigger className="h-8 w-36 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ACTIVE">{t('assets.showActive', { defaultValue: 'In use' })}</SelectItem>
            <SelectItem value="DISPOSED">{t('assets.showDisposed', { defaultValue: 'Disposed' })}</SelectItem>
          </SelectContent>
        </Select>
        <span className="inline-flex items-center gap-1.5">
          <Button size="sm" variant="outline" className="h-8" onClick={() => { setRunDate(localToday()); setRunning(true); }} disabled={!active.length}>
            {t('assets.runDepreciation', { defaultValue: 'Run depreciation' })}
          </Button>
          <InfoTip tip="runDepreciation" />
        </span>
        {lastRun && (
          <span className="text-xs text-muted-foreground">
            {t('assets.lastRun', { date: day(lastRun.asOfDate), amount: npr(lastRun.total), defaultValue: 'Last run: up to {{date}} · {{amount}}' })}
          </span>
        )}
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[960px] text-sm">
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">{t('assets.colAsset', { defaultValue: 'Asset' })}</th>
              <th className="px-3 py-2 font-medium">{t('assets.colBought', { defaultValue: 'Bought' })}</th>
              <th className="px-3 py-2 text-right font-medium">{t('assets.colCost', { defaultValue: 'Cost' })}</th>
              <th className="px-3 py-2 font-medium">{t('assets.colLife', { defaultValue: 'Life' })}</th>
              <th className="px-3 py-2 text-right font-medium">{t('assets.colDep', { defaultValue: 'Depreciated' })}</th>
              <th className="px-3 py-2 text-right font-medium">{t('assets.colBook', { defaultValue: 'Book value' })}</th>
              <th className="px-3 py-2 font-medium">{t('assets.colStatus', { defaultValue: 'Status' })}</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {isLoading ? (
              <tr><td colSpan={8} className="py-10 text-center text-muted-foreground">{t('assets.loading', { defaultValue: 'Loading…' })}</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={8} className="py-10 text-center text-muted-foreground">{t('assets.empty', { defaultValue: 'No fixed assets here.' })}</td></tr>
            ) : rows.map((a) => (
              <tr key={a.id}>
                <td className="px-3 py-2">
                  <div className="font-medium">{a.assetName}</div>
                  <div className="text-[11px] text-muted-foreground">{[a.category && catLabel(a.category), a.assetCode].filter(Boolean).join(' · ')}</div>
                </td>
                <td className="px-3 py-2 text-xs">
                  <div>{a.purchaseDateBs || day(a.purchaseDateAd)}</div>
                  {a.purchaseOrder && <div className="text-muted-foreground">{a.purchaseOrder.vendorName} · {a.purchaseOrder.orderNumber}</div>}
                </td>
                <td className="px-3 py-2 text-right font-mono">{npr(a.cost)}</td>
                <td className="px-3 py-2 text-xs">{t('assets.years', { count: a.usefulLifeYears, defaultValue: '{{count}} yr' })}</td>
                <td className="px-3 py-2 text-right font-mono text-xs">
                  {npr(a.accumulatedDepreciation)}
                  {a.dueNow > 0 && <div className="text-[10px] text-amber-700 dark:text-amber-400">+{npr(a.dueNow)} {t('assets.notBooked', { defaultValue: 'not booked' })}</div>}
                </td>
                <td className="px-3 py-2 text-right font-mono font-semibold">{npr(a.bookValue)}</td>
                <td className="px-3 py-2 text-xs">
                  {a.status === 'ACTIVE'
                    ? <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">{t('assets.inUse', { defaultValue: 'In use' })}</span>
                    : (
                      <>
                        <span className="rounded bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{t('assets.disposedTag', { defaultValue: 'Disposed' })}</span>
                        <div className="mt-0.5 text-muted-foreground">{day(a.disposalDateAd)} · {npr(a.disposalAmount)}</div>
                      </>
                    )}
                </td>
                <td className="px-3 py-2">
                  <div className="flex justify-end gap-1">
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => { setError(''); setEditing({ ...a, salvageValue: String(Number(a.salvageValue)) }); }}>{t('assets.edit', { defaultValue: 'Edit' })}</Button>
                    {a.status === 'ACTIVE' && (
                      <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => openDispose(a)}>{t('assets.dispose', { defaultValue: 'Sell / scrap' })}</Button>
                    )}
                    {a.status === 'ACTIVE' && Number(a.accumulatedDepreciation) === 0 && (
                      <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-destructive" onClick={() => remove(a)}>{t('assets.delete', { defaultValue: 'Delete' })}</Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Add */}
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t('assets.add', { defaultValue: 'Add asset' })}</DialogTitle>
            <DialogDescription>{t('assets.addHelp', { defaultValue: 'Its purchase bill is made for you (VAT, udharo / paid). The cost is not an expense now; it is spread over its useful life by depreciation.' })}</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <Label className="text-xs">{t('assets.name', { defaultValue: 'Asset' })} *</Label>
              <Input className="h-8 text-sm" value={form.assetName} onChange={(e) => setForm({ ...form, assetName: e.target.value })} placeholder={t('assets.namePlaceholder', { defaultValue: 'e.g. Dell laptop, display fridge' })} />
            </div>
            <div>
              <Label className="text-xs">{t('assets.category', { defaultValue: 'Category' })}</Label>
              <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                <SelectContent>{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{catLabel(c)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">{t('assets.code', { defaultValue: 'Asset code' })}</Label>
              <Input className="h-8 text-sm" value={form.assetCode} onChange={(e) => setForm({ ...form, assetCode: e.target.value })} />
            </div>
            <div>
              <Label className="text-xs">{t('assets.boughtFrom', { defaultValue: 'Bought from' })} *</Label>
              <Input className="h-8 text-sm" list="fa-vendors" value={form.vendorName} onChange={(e) => setForm({ ...form, vendorName: e.target.value })} />
              <datalist id="fa-vendors">{vendors.map((v) => <option key={v.id} value={v.name} />)}</datalist>
            </div>
            <div>
              <Label className="text-xs">{t('assets.vendorBill', { defaultValue: "Vendor's bill no." })}</Label>
              <Input className="h-8 text-sm" value={form.vendorBillNumber} onChange={(e) => setForm({ ...form, vendorBillNumber: e.target.value })} />
            </div>
            <div>
              <Label className="text-xs">{t('assets.purchaseDate', { defaultValue: 'Purchase date' })}</Label>
              <Input type="date" className="h-8 text-sm" value={form.purchaseDateAd} onChange={(e) => setForm({ ...form, purchaseDateAd: e.target.value })} />
            </div>
            <div>
              <Label className="text-xs">{t('assets.cost', { defaultValue: 'Cost before VAT' })} *</Label>
              <SmartNumberInput className="h-8 text-sm" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} placeholder="0" />
            </div>
            <label className="col-span-2 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.isVat} onChange={(e) => setForm({ ...form, isVat: e.target.checked })} />
              {t('assets.vatBill', { defaultValue: 'VAT bill (13% VAT can be claimed)' })}
            </label>
            <div>
              <Label className="text-xs">{t('assets.life', { defaultValue: 'Used for (years)' })} *</Label>
              <SmartNumberInput className="h-8 text-sm" value={form.usefulLifeYears} onChange={(e) => setForm({ ...form, usefulLifeYears: e.target.value })} />
            </div>
            <div>
              <Label className="text-xs">{t('assets.salvage', { defaultValue: 'Worth at the end (salvage)' })}</Label>
              <SmartNumberInput className="h-8 text-sm" value={form.salvageValue} onChange={(e) => setForm({ ...form, salvageValue: e.target.value })} placeholder="0" />
            </div>
            {yearly > 0 && (
              <p className="col-span-2 text-xs text-muted-foreground">
                {t('assets.yearlyHint', { amount: npr(yearly), defaultValue: 'Depreciation: about {{amount}} a year (straight-line).' })}
              </p>
            )}
          </div>
          <div>
            <Label className="text-xs">{t('purchase.vendorBill', { defaultValue: "Vendor's bill / invoice" })}</Label>
            <FileAttachmentZone
              files={form.attachments}
              onChange={(files) => setForm((f) => ({ ...f, attachments: files }))}
              label={t('assets.vendorBillLabel', { defaultValue: "Attach the vendor's bill (photo or PDF) — also filed in Memo → Purchase Bills" })}
              className="mt-1"
            />
          </div>
          {cost > 0 && (
            <>
              <div className="flex justify-between rounded-md border px-3 py-2 text-sm">
                <span>{t('assets.billTotal', { defaultValue: 'Bill total' })}{form.isVat && <span className="text-muted-foreground"> ({npr(cost)} + VAT {npr(cost * VAT)})</span>}</span>
                <span className="font-mono font-semibold">{npr(billTotal)}</span>
              </div>
              <PayNowSection kind="purchase" value={form.pay} total={billTotal} onChange={(pay) => setForm((f) => ({ ...f, pay }))} />
            </>
          )}
          {error && <p className="text-xs text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setAdding(false)}>{t('assets.cancel', { defaultValue: 'Cancel' })}</Button>
            <Button onClick={saveNew} disabled={saving}>{saving ? t('assets.saving', { defaultValue: 'Saving…' }) : t('assets.save', { defaultValue: 'Save' })}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Run depreciation */}
      <Dialog open={running} onOpenChange={setRunning}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('assets.runDepreciation', { defaultValue: 'Run depreciation' })}</DialogTitle>
            <DialogDescription>{t('assets.runHelp', { defaultValue: 'Books the part of each asset’s cost used up to this date (usually at the month or year end). Straight-line, counted by the day.' })}</DialogDescription>
          </DialogHeader>
          <div className="max-w-[12rem]">
            <Label className="text-xs">{t('assets.upTo', { defaultValue: 'Up to' })}</Label>
            <Input type="date" className="h-8 text-sm" max={localToday()} value={runDate} onChange={(e) => setRunDate(e.target.value)} />
          </div>
          {!preview ? (
            <p className="text-sm text-muted-foreground">{t('assets.loading', { defaultValue: 'Loading…' })}</p>
          ) : preview.error ? (
            <p className="text-sm text-destructive">{preview.error}</p>
          ) : preview.lines.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('assets.nothingToBook', { defaultValue: 'Nothing to book up to this date.' })}</p>
          ) : (
            <div className="rounded-md border divide-y text-sm">
              {preview.lines.map((l) => (
                <div key={l.assetId} className="flex justify-between px-3 py-1.5"><span>{l.assetName}</span><span className="font-mono">{npr(l.amount)}</span></div>
              ))}
              <div className="flex justify-between px-3 py-1.5 font-semibold"><span>{t('assets.total', { defaultValue: 'Total' })}</span><span className="font-mono">{npr(preview.total)}</span></div>
            </div>
          )}
          <DialogFooter className="sm:justify-between">
            {lastRun ? (
              <Button variant="ghost" className="text-destructive" onClick={undo}>
                {t('assets.undoLast', { date: day(lastRun.asOfDate), defaultValue: 'Undo last run ({{date}})' })}
              </Button>
            ) : <span />}
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setRunning(false)}>{t('assets.cancel', { defaultValue: 'Cancel' })}</Button>
              <Button onClick={run} disabled={saving || !preview || preview.error || !preview.lines?.length}>{t('assets.book', { defaultValue: 'Book depreciation' })}</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit */}
      <Dialog open={!!editing} onOpenChange={(o) => { if (!o) setEditing(null); }}>
        <DialogContent className="max-w-md">
          {editing && (
            <>
              <DialogHeader>
                <DialogTitle>{t('assets.editTitle', { defaultValue: 'Edit asset' })}</DialogTitle>
                <DialogDescription>{t('assets.editHelp', { defaultValue: 'The cost and purchase date come from its bill and do not change here.' })}</DialogDescription>
              </DialogHeader>
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <Label className="text-xs">{t('assets.name', { defaultValue: 'Asset' })}</Label>
                  <Input className="h-8 text-sm" value={editing.assetName} onChange={(e) => setEditing({ ...editing, assetName: e.target.value })} />
                </div>
                <div>
                  <Label className="text-xs">{t('assets.category', { defaultValue: 'Category' })}</Label>
                  <Select value={editing.category || 'Other'} onValueChange={(v) => setEditing({ ...editing, category: v })}>
                    <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                    <SelectContent>{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{catLabel(c)}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-xs">{t('assets.code', { defaultValue: 'Asset code' })}</Label>
                  <Input className="h-8 text-sm" value={editing.assetCode || ''} onChange={(e) => setEditing({ ...editing, assetCode: e.target.value })} />
                </div>
                {editing.status === 'ACTIVE' && (
                  <>
                    <div>
                      <Label className="text-xs">{t('assets.life', { defaultValue: 'Used for (years)' })}</Label>
                      <SmartNumberInput className="h-8 text-sm" value={editing.usefulLifeYears} onChange={(e) => setEditing({ ...editing, usefulLifeYears: e.target.value })} />
                    </div>
                    <div>
                      <Label className="text-xs">{t('assets.salvage', { defaultValue: 'Worth at the end (salvage)' })}</Label>
                      <SmartNumberInput className="h-8 text-sm" value={editing.salvageValue} onChange={(e) => setEditing({ ...editing, salvageValue: e.target.value })} />
                    </div>
                  </>
                )}
                <div className="col-span-2">
                  <Label className="text-xs">{t('assets.notes', { defaultValue: 'Notes' })}</Label>
                  <Input className="h-8 text-sm" value={editing.notes || ''} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} />
                </div>
              </div>
              {error && <p className="text-xs text-destructive">{error}</p>}
              <DialogFooter>
                <Button variant="outline" onClick={() => setEditing(null)}>{t('assets.cancel', { defaultValue: 'Cancel' })}</Button>
                <Button onClick={saveEdit} disabled={saving}>{t('assets.save', { defaultValue: 'Save' })}</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Dispose */}
      <Dialog open={!!disposing} onOpenChange={(o) => { if (!o) setDisposing(null); }}>
        <DialogContent className="max-w-md">
          {disposing && (
            <>
              <DialogHeader>
                <DialogTitle>{t('assets.disposeTitle', { name: disposing.assetName, defaultValue: 'Sell / scrap — {{name}}' })}</DialogTitle>
                <DialogDescription>{t('assets.disposeHelp', { defaultValue: 'Depreciation up to this day is booked first; the difference between what you get and its book value is a gain or a loss.' })}</DialogDescription>
              </DialogHeader>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs">{t('assets.disposeDate', { defaultValue: 'Date' })}</Label>
                  <Input type="date" className="h-8 text-sm" max={localToday()} value={disposeForm.date} onChange={(e) => setDisposeForm({ ...disposeForm, date: e.target.value })} />
                </div>
                <div>
                  <Label className="text-xs">{t('assets.received', { defaultValue: 'Amount received (0 = scrapped)' })}</Label>
                  <SmartNumberInput className="h-8 text-sm" value={disposeForm.amount} onChange={(e) => setDisposeForm({ ...disposeForm, amount: e.target.value })} placeholder="0" />
                </div>
                {Number(disposeForm.amount) > 0 && (
                  <>
                    <label className="col-span-2 flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={disposeForm.isVat} onChange={(e) => setDisposeForm({ ...disposeForm, isVat: e.target.checked })} />
                      {t('assets.soldWithVat', { amount: npr((Number(disposeForm.amount) || 0) * VAT), defaultValue: 'Sold with VAT (+{{amount}})' })}
                    </label>
                    <div>
                      <Label className="text-xs">{t('assets.receivedBy', { defaultValue: 'Received by' })}</Label>
                      <Select value={disposeForm.method} onValueChange={(v) => setDisposeForm({ ...disposeForm, method: v })}>
                        <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="CASH">{t('bills.methodCASH', { defaultValue: 'Cash' })}</SelectItem>
                          <SelectItem value="BANK_TRANSFER">{t('bills.methodBANK_TRANSFER', { defaultValue: 'Bank transfer' })}</SelectItem>
                          <SelectItem value="QR">{t('bills.methodQR', { defaultValue: 'QR / Wallet' })}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    {disposeForm.method !== 'CASH' && (
                      <BankAccountSelect banks={banks} value={disposeForm.bankAccountId} onChange={(id) => setDisposeForm((f) => ({ ...f, bankAccountId: id }))} />
                    )}
                  </>
                )}
              </div>
              {disposeForm.date === localToday() && (
                <div className="rounded-md border px-3 py-2 text-xs space-y-0.5">
                  <div className="flex justify-between"><span>{t('assets.bookToday', { defaultValue: 'Book value today' })}</span><span className="font-mono">{npr(disposeBook)}</span></div>
                  <div className={cn('flex justify-between font-semibold', disposeGain < 0 ? 'text-red-600' : 'text-emerald-700 dark:text-emerald-400')}>
                    <span>{disposeGain < 0 ? t('assets.loss', { defaultValue: 'Loss' }) : t('assets.gain', { defaultValue: 'Gain' })}</span>
                    <span className="font-mono">{npr(Math.abs(disposeGain))}</span>
                  </div>
                </div>
              )}
              {error && <p className="text-xs text-destructive">{error}</p>}
              <DialogFooter>
                <Button variant="outline" onClick={() => setDisposing(null)}>{t('assets.cancel', { defaultValue: 'Cancel' })}</Button>
                <Button onClick={dispose} disabled={saving}>{t('assets.confirmDispose', { defaultValue: 'Confirm' })}</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
