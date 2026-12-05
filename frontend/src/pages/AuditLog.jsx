import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/adapter';
import apiClient from '@/api/client';
import { getActiveCompanyId } from '@/lib/companyContext';
import { describeAuditLog } from '@/lib/describeAuditLog';
import PageHeader from '../components/shared/PageHeader';
import DataTable from '../components/shared/DataTable';
import PageLoader from '../components/PageLoader';
import EmptyState from '../components/EmptyState';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle
} from "@/components/ui/dialog";
import { Shield, Eye } from 'lucide-react';

const ACTION_DOT = {
  create: 'bg-green-500',
  update: 'bg-amber-500',
  delete: 'bg-red-500',
};

export default function AuditLog() {
  const { t } = useTranslation();
  const companyId = getActiveCompanyId();
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [moduleFilter, setModuleFilter] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [userFilter, setUserFilter] = useState('');
  const [viewingChanges, setViewingChanges] = useState(null);
  // 100 a page, newest first; a new filter starts again at page 1.
  const PAGE_SIZE = 100;
  const [page, setPage] = useState(1);
  const [modules, setModules] = useState([]);

  useEffect(() => { setPage(1); }, [dateFrom, dateTo, moduleFilter, actionFilter]);
  useEffect(() => {
    if (companyId) loadData();
  }, [companyId, dateFrom, dateTo, moduleFilter, actionFilter, page]);
  useEffect(() => {
    if (!companyId) return;
    apiClient.get('/api/v1/audit-logs/modules', { params: { companyId } })
      .then(r => setModules(Array.isArray(r.data) ? r.data : []))
      .catch(() => setModules([]));
  }, [companyId]);

  async function loadData() {
    setLoading(true);
    const data = await api.AuditLog.filter({
      company_id: companyId,
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
      module: moduleFilter || undefined,
      action: actionFilter || undefined,
      limit: PAGE_SIZE,
      page,
    });
    setLogs(data);
    setLoading(false);
  }

  const filtered = logs.filter(l =>
    !userFilter || (l.user_email || '').toLowerCase().includes(userFilter.toLowerCase())
  );

  const columns = [
    { key: 'created_at', label: t('auditLog.when', { defaultValue: 'When' }), render: (row) => (
      <span className="text-xs font-mono whitespace-nowrap">{row.created_at ? new Date(row.created_at).toLocaleString() : '-'}</span>
    )},
    { key: 'summary', label: t('auditLog.whatHappened', { defaultValue: 'What happened' }), render: (row) => (
      <div className="flex items-center gap-2">
        <span className={`inline-block w-2 h-2 rounded-full shrink-0 ${ACTION_DOT[(row.action || '').toLowerCase()] || 'bg-muted-foreground'}`} />
        <span className="text-sm">{describeAuditLog(row)}</span>
      </div>
    )},
    { key: 'changes', label: '', render: (row) => (
      row.changes ? (
        <Button variant="ghost" size="sm" className="h-7 gap-1.5" onClick={() => setViewingChanges(row)}>
          <Eye className="w-3.5 h-3.5" /> {t('auditLog.details', { defaultValue: 'Details' })}
        </Button>
      ) : null
    )},
  ];

  if (loading) return <PageLoader />;

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        title={t('auditLog.title', { defaultValue: 'Audit Log' })}
        subtitle={t('auditLog.subtitle', { defaultValue: 'Who did what, and when — every create/update/delete across the system' })}
      />

      <div className="rounded-xl border bg-card p-4 shadow-sm">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:flex-wrap">
          <div className="flex-1 min-w-[140px]">
            <Label className="text-xs font-medium">{t('auditLog.fromDate', { defaultValue: 'From Date' })}</Label>
            <Input type="date" className="h-9 text-sm mt-1" value={dateFrom} onChange={e => setDateFrom(e.target.value)} />
          </div>
          <div className="flex-1 min-w-[140px]">
            <Label className="text-xs font-medium">{t('auditLog.toDate', { defaultValue: 'To Date' })}</Label>
            <Input type="date" className="h-9 text-sm mt-1" value={dateTo} onChange={e => setDateTo(e.target.value)} />
          </div>
          <div className="flex-1 min-w-[140px]">
            <Label className="text-xs font-medium">{t('auditLog.userEmail', { defaultValue: 'User Email' })}</Label>
            <Input className="h-9 text-sm mt-1" placeholder={t('auditLog.searchByUser', { defaultValue: 'Search by user...' })} value={userFilter} onChange={e => setUserFilter(e.target.value)} />
          </div>
          <div className="flex-1 min-w-[140px]">
            <Label className="text-xs font-medium">{t('auditLog.module', { defaultValue: 'Module' })}</Label>
            <select
              className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={moduleFilter}
              onChange={e => setModuleFilter(e.target.value)}
            >
              <option value="">{t('auditLog.allModules', { defaultValue: 'All modules' })}</option>
              {modules.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
          <div className="flex-1 min-w-[140px]">
            <Label className="text-xs font-medium">{t('auditLog.action', { defaultValue: 'Action' })}</Label>
            <select
              className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={actionFilter}
              onChange={e => setActionFilter(e.target.value)}
            >
              <option value="">{t('auditLog.allActions', { defaultValue: 'All' })}</option>
              <option value="CREATE">{t('auditLog.create', { defaultValue: 'Create' })}</option>
              <option value="UPDATE">{t('auditLog.update', { defaultValue: 'Update' })}</option>
              <option value="DELETE">{t('auditLog.delete', { defaultValue: 'Delete' })}</option>
            </select>
          </div>
          <Button
            variant="outline"
            onClick={() => { setDateFrom(''); setDateTo(''); setModuleFilter(''); setActionFilter(''); setUserFilter(''); }}
          >
            {t('auditLog.clearFilters', { defaultValue: 'Clear Filters' })}
          </Button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={Shield}
          title={t('auditLog.noActivityTitle', { defaultValue: 'No activity recorded yet' })}
          description={t('auditLog.noActivityDescription', { defaultValue: 'Every create, update, or delete anyone makes will show up here.' })}
        />
      ) : (
        <DataTable columns={columns} data={filtered} emptyMessage={t('auditLog.noMatchingActivity', { defaultValue: 'No matching activity' })} />
      )}
      {(page > 1 || logs.length === PAGE_SIZE) && (
        <div className="flex items-center justify-end gap-2">
          <Button variant="outline" size="sm" disabled={page === 1 || loading} onClick={() => setPage(p => p - 1)}>
            {t('auditLog.newer', { defaultValue: 'Newer' })}
          </Button>
          <span className="text-xs text-muted-foreground">{t('auditLog.pageN', { defaultValue: 'Page {{n}}', n: page })}</span>
          <Button variant="outline" size="sm" disabled={logs.length < PAGE_SIZE || loading} onClick={() => setPage(p => p + 1)}>
            {t('auditLog.older', { defaultValue: 'Older' })}
          </Button>
        </div>
      )}

      <Dialog open={!!viewingChanges} onOpenChange={open => !open && setViewingChanges(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{viewingChanges ? describeAuditLog(viewingChanges) : ''}</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground -mt-2">
            {viewingChanges?.action} · {viewingChanges?.module} · {viewingChanges?.created_at ? new Date(viewingChanges.created_at).toLocaleString() : ''}
          </p>
          <pre className="text-xs bg-muted rounded-lg p-4 overflow-auto max-h-[60vh]">
            {viewingChanges ? JSON.stringify(viewingChanges.changes, null, 2) : ''}
          </pre>
        </DialogContent>
      </Dialog>
    </div>
  );
}
