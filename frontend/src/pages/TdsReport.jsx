import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, Landmark, AlertTriangle } from 'lucide-react';
import { adToBs } from '@easy-books/shared';
import { tdsApi } from '@/api';
import PageHeader from '../components/shared/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SmartNumberInput } from '@/components/ui/smart-number-input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { PAYMENT_METHODS, apiErrorMessage, round2 } from '@/lib/bills';
import { paymentMethodLabel } from '../components/shared/PayNowSection';
import { BankAccountSelect, useBankAccounts } from '../components/shared/BankAccountSelect';
import { useIdempotencyKey } from '@/lib/useIdempotencyKey';

const npr = (n) => `NPR ${round2(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const localToday = () => new Date().toLocaleDateString('en-CA');
const thisMonth = () => adToBs(new Date()).slice(0, 7);
const MONTHS = ['Baishakh', 'Jestha', 'Ashadh', 'Shrawan', 'Bhadra', 'Ashwin', 'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra'];

// Rows for the IRD e-TDS entry screen, as a CSV the accountant can work from.
function downloadCsv(report) {
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [
    ['Type', 'Date (BS)', 'Bill', 'Name', 'PAN', 'Rate %', 'Taxable amount', 'TDS'],
    ...report.withheld.map((r) => ['Supplier', r.date, r.billNumber, r.partyName, r.panVat, r.rate, r.taxableAmount, r.tds]),
    ...report.salary.map((r) => ['Salary', report.month, '', r.name, r.pan, '', r.gross, r.tax]),
  ];
  const blob = new Blob([rows.map((r) => r.map(cell).join(',')).join('\n')], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `TDS-${report.month}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// TDS & Tax: what was kept back in a Nepali month (for the e-TDS return, due
// by the 25th of the next month), salary tax, TDS customers kept back from us,
// and deposits made to IRD.
export default function TdsReport({ embedded = false }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [month, setMonth] = useState(thisMonth());
  const [depositKind, setDepositKind] = useState(null); // 'TDS' | 'SALARY_TAX'
  const { data: r, isLoading, isError, refetch } = useQuery({
    queryKey: ['tds-report', month],
    queryFn: () => tdsApi.report(month).then((res) => res.data),
  });
  const [year, mon] = month.split('-');
  const years = Array.from({ length: 4 }, (_, i) => String(Number(thisMonth().slice(0, 4)) - 2 + i));
  const missingPan = r ? [...r.withheld.filter((w) => !w.panVat).map((w) => w.partyName), ...r.salary.filter((s) => !s.pan).map((s) => s.name)] : [];

  const controls = (
        <div className="flex items-center gap-2">
          <Select value={year} onValueChange={(y) => setMonth(`${y}-${mon}`)}>
            <SelectTrigger className="h-9 w-24 text-sm"><SelectValue /></SelectTrigger>
            <SelectContent>{years.map((y) => <SelectItem key={y} value={y}>{y}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={mon} onValueChange={(m) => setMonth(`${year}-${m}`)}>
            <SelectTrigger className="h-9 w-32 text-sm"><SelectValue /></SelectTrigger>
            <SelectContent>
              {MONTHS.map((name, i) => {
                const v = String(i + 1).padStart(2, '0');
                return <SelectItem key={v} value={v}>{t(`tds.month${v}`, { defaultValue: name })}</SelectItem>;
              })}
            </SelectContent>
          </Select>
          {r && (r.withheld.length > 0 || r.salary.length > 0) && (
            <Button variant="outline" size="sm" onClick={() => downloadCsv(r)}><Download className="w-4 h-4 mr-1.5" />{t('tds.csv', { defaultValue: 'CSV for e-TDS' })}</Button>
          )}
        </div>
  );

  return (
    <div className="space-y-5">
      {embedded ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">{t('tds.subtitle', { defaultValue: 'Tax kept back at source — for your monthly e-TDS return to IRD' })}</p>
          {controls}
        </div>
      ) : (
        <PageHeader
          title={t('tds.title', { defaultValue: 'TDS & Tax' })}
          subtitle={t('tds.subtitle', { defaultValue: 'Tax kept back at source — for your monthly e-TDS return to IRD' })}
        >
          {controls}
        </PageHeader>
      )}

      {isLoading ? (
        <p className="py-10 text-center text-sm text-muted-foreground">{t('tds.loading', { defaultValue: 'Loading…' })}</p>
      ) : isError || !r ? (
        <div className="py-10 text-center space-y-2">
          <p className="text-sm text-destructive">{t('tds.loadFailed', { defaultValue: 'Could not load the TDS report.' })}</p>
          <Button size="sm" variant="outline" onClick={() => refetch()}>{t('tds.tryAgain', { defaultValue: 'Try again' })}</Button>
        </div>
      ) : (
        <>
          <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-100">
            {t('tds.dueNote', { date: r.dueDateBs, defaultValue: 'Deposit the tax kept back this month and file it on the IRD taxpayer portal (e-TDS) by {{date}}. Late deposit costs interest.' })}
          </div>

          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            <Stat label={t('tds.statTds', { defaultValue: 'TDS kept back this month' })} value={npr(r.totals.tds)} />
            <Stat label={t('tds.statSalary', { defaultValue: 'Salary tax this month' })} value={npr(r.totals.salaryTax)} />
            <Stat
              label={t('tds.statOwedTds', { defaultValue: 'TDS owed to IRD now' })} value={npr(r.payable.tds)} warn={r.payable.tds > 0}
              action={r.payable.tds > 0 && <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setDepositKind('TDS')}>{t('tds.deposit', { defaultValue: 'Record deposit' })}</Button>}
            />
            <Stat
              label={t('tds.statOwedSalary', { defaultValue: 'Salary tax owed to IRD now' })} value={npr(r.payable.salaryTax)} warn={r.payable.salaryTax > 0}
              action={r.payable.salaryTax > 0 && <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setDepositKind('SALARY_TAX')}>{t('tds.deposit', { defaultValue: 'Record deposit' })}</Button>}
            />
          </div>

          {missingPan.length > 0 && (
            <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              {t('tds.missingPan', { names: [...new Set(missingPan)].join(', '), defaultValue: 'e-TDS needs a PAN for everyone — missing for: {{names}}. Add it to the vendor / employee.' })}
            </p>
          )}

          <Section title={t('tds.secSuppliers', { defaultValue: 'TDS kept back from suppliers' })} empty={!r.withheld.length} emptyText={t('tds.none', { defaultValue: 'Nothing this month.' })}>
            <Table
              head={[t('tds.colDate', { defaultValue: 'Date' }), t('tds.colBill', { defaultValue: 'Bill' }), t('tds.colSupplier', { defaultValue: 'Supplier' }), t('tds.colPan', { defaultValue: 'PAN' }), t('tds.colRate', { defaultValue: 'Rate' }), t('tds.colTaxable', { defaultValue: 'Taxable amount' }), t('tds.colTds', { defaultValue: 'TDS' })]}
              rows={r.withheld.map((w) => [w.date, w.billNumber, w.partyName, w.panVat || '—', `${w.rate}%`, npr(w.taxableAmount), npr(w.tds)])}
              total={npr(r.totals.tds)}
            />
          </Section>

          <Section title={t('tds.secSalary', { defaultValue: 'Salary tax (from payroll)' })} empty={!r.salary.length} emptyText={t('tds.noneSalary', { defaultValue: 'No salary tax this month.' })}>
            <Table
              head={[t('tds.colEmployee', { defaultValue: 'Employee' }), t('tds.colPan', { defaultValue: 'PAN' }), t('tds.colGross', { defaultValue: 'Gross salary' }), t('tds.colTax', { defaultValue: 'Tax' })]}
              rows={r.salary.map((s) => [s.name, s.pan || '—', npr(s.gross), npr(s.tax)])}
              total={npr(r.totals.salaryTax)}
            />
          </Section>

          <Section title={t('tds.secCustomers', { defaultValue: 'TDS customers kept back from you' })} hint={t('tds.secCustomersHint', { defaultValue: 'Tax already paid on your behalf — claim it in your income tax return (it sits in TDS Receivable).' })} empty={!r.withheldFromUs.length} emptyText={t('tds.none', { defaultValue: 'Nothing this month.' })}>
            <Table
              head={[t('tds.colDate', { defaultValue: 'Date' }), t('tds.colInvoice', { defaultValue: 'Invoice' }), t('tds.colCustomer', { defaultValue: 'Customer' }), t('tds.colPan', { defaultValue: 'PAN' }), t('tds.colRate', { defaultValue: 'Rate' }), t('tds.colTds', { defaultValue: 'TDS' })]}
              rows={r.withheldFromUs.map((w) => [w.date, w.billNumber, w.partyName, w.panVat || '—', `${w.rate}%`, npr(w.tds)])}
              total={npr(r.totals.withheldFromUs)}
            />
          </Section>

          <Section title={t('tds.secDeposits', { defaultValue: 'Deposited with IRD this month' })} empty={!r.deposits.length} emptyText={t('tds.noDeposits', { defaultValue: 'No deposits recorded this month.' })}>
            <Table
              head={[t('tds.colDate', { defaultValue: 'Date' }), t('tds.colKind', { defaultValue: 'For' }), t('tds.colPaidBy', { defaultValue: 'Paid by' }), t('tds.colReference', { defaultValue: 'Voucher / reference' }), t('tds.colAmount', { defaultValue: 'Amount' })]}
              rows={r.deposits.map((d) => [d.dateBs, d.kind === 'TDS' ? t('tds.kindTds', { defaultValue: 'TDS' }) : t('tds.kindSalary', { defaultValue: 'Salary tax' }), paymentMethodLabel(t, d.paymentMethod), d.reference || '—', npr(d.amount)])}
            />
          </Section>
        </>
      )}

      {r && depositKind && (
        <DepositDialog
          kind={depositKind}
          owed={depositKind === 'TDS' ? r.payable.tds : r.payable.salaryTax}
          onClose={() => setDepositKind(null)}
          onSaved={() => { setDepositKind(null); qc.invalidateQueries({ queryKey: ['tds-report'] }); }}
        />
      )}
    </div>
  );
}

function Stat({ label, value, warn, action }) {
  return (
    <div className="rounded-xl border bg-card p-3 space-y-1">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`font-mono text-base font-semibold ${warn ? 'text-amber-600 dark:text-amber-400' : ''}`}>{value}</p>
      {action}
    </div>
  );
}

function Section({ title, hint, empty, emptyText, children }) {
  return (
    <div className="rounded-xl border bg-card p-4 space-y-2">
      <h3 className="font-semibold">{title}</h3>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {empty ? <p className="text-sm text-muted-foreground">{emptyText}</p> : children}
    </div>
  );
}

function Table({ head, rows, total }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground">
            {head.map((h, i) => <th key={i} className={`py-2 pr-3 font-medium ${i === head.length - 1 ? 'text-right' : ''}`}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b last:border-0">
              {row.map((c, j) => <td key={j} className={`py-2 pr-3 ${j === row.length - 1 ? 'text-right font-mono' : ''}`}>{c}</td>)}
            </tr>
          ))}
          {total && (
            <tr className="font-semibold">
              <td colSpan={head.length - 1} className="py-2 pr-3 text-right">Total</td>
              <td className="py-2 pr-3 text-right font-mono">{total}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function DepositDialog({ kind, owed, onClose, onSaved }) {
  const { t } = useTranslation();
  const saveKey = useIdempotencyKey();
  const [form, setForm] = useState({ amount: String(owed), method: 'BANK_TRANSFER', date: localToday(), reference: '', bank_account_id: '' });
  const banks = useBankAccounts();
  const [saving, setSaving] = useState(false);
  const amount = Number(form.amount);
  const invalid = form.amount === '' || !Number.isFinite(amount) || amount <= 0 || amount > owed + 0.005 || !form.date;

  async function save() {
    if (invalid) return;
    setSaving(true);
    try {
      await tdsApi.deposit({
        kind, amount: round2(amount), paymentMethod: form.method, dateAd: form.date,
        // The bank it was paid from (its balance goes down, not a shared "Bank").
        ...(form.method !== 'CASH' && form.bank_account_id ? { bankAccountId: form.bank_account_id } : {}),
        ...(form.reference.trim() ? { reference: form.reference.trim() } : {}),
      }, { idempotencyKey: saveKey.key });
      saveKey.renew();
      toast.success(t('tds.depositSaved', { defaultValue: 'Deposit recorded' }));
      onSaved();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('tds.depositFailed', { defaultValue: 'Could not record the deposit' })));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Landmark className="w-5 h-5 text-primary" />
            {kind === 'TDS' ? t('tds.depositTdsTitle', { defaultValue: 'TDS deposited with IRD' }) : t('tds.depositSalaryTitle', { defaultValue: 'Salary tax deposited with IRD' })}
          </DialogTitle>
          <DialogDescription>{t('tds.depositHint', { owed: npr(owed), defaultValue: 'Owed now: {{owed}}. Record what you paid at the bank / IRD.' })}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3 py-2">
          <div className="space-y-1">
            <Label className="text-xs">{t('tds.amount', { defaultValue: 'Amount' })}</Label>
            <SmartNumberInput className="h-9 text-sm" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">{t('tds.date', { defaultValue: 'Date' })}</Label>
            <Input type="date" className="h-9 text-sm" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">{t('tds.paidBy', { defaultValue: 'Paid by' })}</Label>
            <Select value={form.method} onValueChange={(method) => setForm({ ...form, method })}>
              <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
              <SelectContent>{PAYMENT_METHODS.map((m) => <SelectItem key={m} value={m}>{paymentMethodLabel(t, m)}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {form.method !== 'CASH' && (
            <BankAccountSelect
              banks={banks}
              value={form.bank_account_id}
              onChange={(id) => setForm((f) => ({ ...f, bank_account_id: id }))}
              label={t('banks.paidFrom', { defaultValue: 'Paid from' })}
            />
          )}
          <div className="space-y-1">
            <Label className="text-xs">{t('tds.reference', { defaultValue: 'Voucher / reference' })}</Label>
            <Input className="h-9 text-sm" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
          </div>
        </div>
        {form.amount !== '' && amount > owed + 0.005 && (
          <p className="text-xs text-destructive">{t('tds.depositTooMuch', { owed: npr(owed), defaultValue: 'That is more than is owed ({{owed}}).' })}</p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t('tds.cancel', { defaultValue: 'Cancel' })}</Button>
          <Button onClick={save} disabled={invalid || saving}>{saving ? t('tds.saving', { defaultValue: 'Saving…' }) : t('tds.save', { defaultValue: 'Save deposit' })}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
