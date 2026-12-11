import { useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { printSection, useCompanyInfo } from '@/lib/printSection';
import { useTranslation } from 'react-i18next';
import { reportsApi } from '@/api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatDate } from '@/lib/utils';

const money = (v) => (v ? Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');

// One ledger account's entries for a period (e.g. Rent for this fiscal year),
// with a running total. For an expense account the total is what was spent.
export default function AccountStatementDialog({ account, period, open, onOpenChange }) {
  const { t } = useTranslation();
  const tableRef = useRef(null);
  const company = useCompanyInfo();
  const { data, isLoading } = useQuery({
    queryKey: ['account-statement', account?.accountId, period?.from, period?.to],
    queryFn: () => reportsApi.accountStatement(account.accountId, period.from, period.to).then((r) => r.data),
    enabled: open && !!account?.accountId,
  });

  // Expense / asset accounts grow with debits; the others with credits.
  const debitNormal = !data || ['EXPENSE', 'ASSET'].includes(data.account.type);
  let running = 0;
  const lines = (data?.entries || []).map((e) => {
    running += debitNormal ? e.debit - e.credit : e.credit - e.debit;
    return { ...e, running };
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[90vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>{t('statement.title', { name: account?.name, defaultValue: '{{name}} — Statement' })}</DialogTitle>
          <p className="text-sm text-muted-foreground">{period?.label}</p>
        </DialogHeader>

        {isLoading ? (
          <div className="py-10 text-center text-sm text-muted-foreground">{t('statement.loading', { defaultValue: 'Loading…' })}</div>
        ) : lines.length === 0 ? (
          <div className="py-10 text-center text-sm text-muted-foreground">{t('statement.emptyYear', { defaultValue: 'Nothing in this fiscal year.' })}</div>
        ) : (
          <div ref={tableRef} className="overflow-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-xs text-muted-foreground sticky top-0">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">{t('statement.colDate', { defaultValue: 'Date' })}</th>
                  <th className="px-3 py-2 text-left font-medium">{t('statement.colDescription', { defaultValue: 'Description' })}</th>
                  <th className="px-3 py-2 text-right font-medium">{t('statement.colDr', { defaultValue: 'Dr' })}</th>
                  <th className="px-3 py-2 text-right font-medium">{t('statement.colCr', { defaultValue: 'Cr' })}</th>
                  <th className="px-3 py-2 text-right font-medium">{t('statement.colBalance', { defaultValue: 'Balance' })}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {lines.map((l) => (
                  <tr key={l.id}>
                    <td className="px-3 py-1.5 whitespace-nowrap text-xs">
                      <div>{formatDate(l.dateAd)}</div>
                      {l.dateBs && <div className="text-muted-foreground">{l.dateBs}</div>}
                    </td>
                    <td className="px-3 py-1.5">{l.description}</td>
                    <td className="px-3 py-1.5 text-right font-mono">{money(l.debit)}</td>
                    <td className="px-3 py-1.5 text-right font-mono">{money(l.credit)}</td>
                    <td className="px-3 py-1.5 text-right font-mono font-medium">{money(l.running) || '0.00'}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-muted/40 font-semibold">
                <tr>
                  <td className="px-3 py-2" colSpan={2}>{t('statement.totals', { defaultValue: 'Totals' })}</td>
                  <td className="px-3 py-2 text-right font-mono">{money(data.totalDebit) || '0.00'}</td>
                  <td className="px-3 py-2 text-right font-mono">{money(data.totalCredit) || '0.00'}</td>
                  <td className="px-3 py-2 text-right font-mono">{money(running) || '0.00'}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        <DialogFooter>
          <Button
            variant="outline"
            className="gap-1.5"
            disabled={!lines.length}
            onClick={() => printSection({ company, element: tableRef.current, title: t('statement.title', { name: account?.name, defaultValue: '{{name}} — Statement' }), subtitle: period?.label })}
          >
            <Printer className="h-4 w-4" /> {t('statement.print', { defaultValue: 'Print / PDF' })}
          </Button>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('statement.close', { defaultValue: 'Close' })}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
