import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { leaveApi } from '@/api';
import { useRole } from '@/lib/useRole';
import { confirm } from '@/lib/confirm';
import PageHeader from '../components/shared/PageHeader';
import LeaveBalancesPanel from '@/components/leave/LeaveBalancesPanel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Plus, CalendarDays, Check, X, Trash2, AlertTriangle, PartyPopper } from 'lucide-react';
import { adToBs } from '@/lib/nepaliDate';
import { FileAttachmentZone } from '@/components/ui/file-attachment-zone';
import { PaymentProofLinks } from '@/components/shared/PaymentProof';
import { attachmentUrls } from '@/lib/attachments';

const STATUS_COLORS = {
  PENDING: 'bg-amber-100 text-amber-700',
  APPROVED: 'bg-emerald-100 text-emerald-700',
  REJECTED: 'bg-red-100 text-red-700',
  CANCELLED: 'bg-slate-100 text-slate-600',
};

// attachments: medical certificate or other proof — kept on the request only (private).
const EMPTY_APPLY = { leaveTypeId: '', startDate: '', endDate: '', reason: '', halfDay: false, attachments: [] };
const EMPTY_HOLIDAY = { date: '', name: '' };
const nepalToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(new Date());

// "3" / "½" / "2½" — leave can be in half days.
function days(n) {
  const v = Number(n || 0);
  const whole = Math.floor(v);
  return v - whole === 0.5 ? `${whole || ''}½` : String(v);
}
const EMPTY_TYPE = { name: '', daysPerYear: '', isPaid: true };

function fmtDate(d) {
  return d ? new Date(d).toLocaleDateString('en-NP', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
}

export default function MyLeave() {
  const { t } = useTranslation();
  const { isAdmin, isAccountant, hasStaffTag } = useRole();
  const canApprove = isAdmin || isAccountant;
  const canManageHolidays = canApprove || hasStaffTag('HR');
  const qc = useQueryClient();
  const [applyOpen, setApplyOpen] = useState(false);
  const [applyForm, setApplyForm] = useState(EMPTY_APPLY);
  const [typeDialogOpen, setTypeDialogOpen] = useState(false);
  const [typeForm, setTypeForm] = useState(EMPTY_TYPE);
  const [holidayOpen, setHolidayOpen] = useState(false);
  const [holidayForm, setHolidayForm] = useState(EMPTY_HOLIDAY);

  // A half day is one day: the end follows the start.
  useEffect(() => {
    if (applyForm.halfDay && applyForm.startDate && applyForm.endDate !== applyForm.startDate) {
      setApplyForm(f => ({ ...f, endDate: f.startDate }));
    }
  }, [applyForm.halfDay, applyForm.startDate, applyForm.endDate]);

  // "4 working days: 3 paid, 1 unpaid" — worked out by the server, as it will save it.
  const previewReady = applyOpen && applyForm.leaveTypeId && applyForm.startDate && applyForm.endDate;
  const { data: preview, error: previewError } = useQuery({
    queryKey: ['leave-preview', applyForm.leaveTypeId, applyForm.startDate, applyForm.endDate, applyForm.halfDay],
    queryFn: () => leaveApi.previewSelf({
      leaveTypeId: applyForm.leaveTypeId, startDate: applyForm.startDate, endDate: applyForm.endDate, halfDay: applyForm.halfDay,
    }).then(r => r.data),
    enabled: !!previewReady,
    retry: false,
  });

  const { data: holidays = [] } = useQuery({
    queryKey: ['leave-holidays'],
    queryFn: () => leaveApi.listHolidays().then(r => r.data),
  });
  const upcomingHolidays = holidays.filter(h => String(h.date).slice(0, 10) >= nepalToday());

  const addHoliday = useMutation({
    mutationFn: () => leaveApi.createHoliday(holidayForm),
    onSuccess: () => {
      toast.success(t('myLeave.holidayAdded', { defaultValue: 'Holiday added' }));
      setHolidayOpen(false);
      setHolidayForm(EMPTY_HOLIDAY);
      qc.invalidateQueries({ queryKey: ['leave-holidays'] });
    },
    onError: (err) => toast.error(err?.response?.data?.message || t('myLeave.holidayFailed', { defaultValue: 'Could not add the holiday' })),
  });
  const removeHoliday = useMutation({
    mutationFn: (id) => leaveApi.removeHoliday(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['leave-holidays'] }),
    onError: (err) => toast.error(err?.response?.data?.message || t('myLeave.holidayRemoveFailed', { defaultValue: 'Could not remove the holiday' })),
  });

  const { data: context, isLoading: contextLoading } = useQuery({
    queryKey: ['leave-self-context'],
    queryFn: () => leaveApi.selfContext().then(r => r.data),
  });

  const { data: myRequests = [], isLoading: requestsLoading } = useQuery({
    queryKey: ['leave-self-requests'],
    queryFn: () => leaveApi.selfRequests().then(r => r.data),
  });

  const { data: types = [] } = useQuery({
    queryKey: ['leave-types'],
    queryFn: () => leaveApi.listTypes().then(r => r.data),
  });

  const { data: pendingApprovals = [], isLoading: approvalsLoading } = useQuery({
    queryKey: ['leave-pending-approvals'],
    queryFn: () => leaveApi.listRequests({ status: 'PENDING' }).then(r => r.data),
    enabled: canApprove,
  });

  const apply = useMutation({
    mutationFn: () => leaveApi.applySelf({
      leaveTypeId: applyForm.leaveTypeId,
      startDate: applyForm.startDate,
      endDate: applyForm.endDate,
      reason: applyForm.reason || undefined,
      halfDay: applyForm.halfDay || undefined,
      ...(applyForm.attachments.length ? { attachments: attachmentUrls(applyForm.attachments) } : {}),
    }),
    onSuccess: () => {
      toast.success(t('myLeave.requestSubmitted', { defaultValue: 'Leave request submitted' }));
      setApplyOpen(false);
      setApplyForm(EMPTY_APPLY);
      qc.invalidateQueries({ queryKey: ['leave-self-requests'] });
      qc.invalidateQueries({ queryKey: ['leave-pending-approvals'] });
    },
    onError: (err) => toast.error(err?.response?.data?.message || t('myLeave.requestFailed', { defaultValue: 'Failed to submit request' })),
  });

  const cancelMine = useMutation({
    mutationFn: (id) => leaveApi.cancelSelf(id),
    onSuccess: () => {
      toast.success(t('myLeave.requestCancelled', { defaultValue: 'Leave request cancelled' }));
      qc.invalidateQueries({ queryKey: ['leave-self-requests'] });
      qc.invalidateQueries({ queryKey: ['leave-self-context'] });
    },
    onError: (err) => toast.error(err?.response?.data?.message || t('myLeave.cancelFailed', { defaultValue: 'Failed to cancel request' })),
  });

  const approveMutation = useMutation({
    mutationFn: (id) => leaveApi.approve(id),
    onSuccess: () => {
      toast.success(t('myLeave.approved', { defaultValue: 'Leave request approved' }));
      qc.invalidateQueries({ queryKey: ['leave-pending-approvals'] });
    },
    onError: (err) => toast.error(err?.response?.data?.message || t('myLeave.approveFailed', { defaultValue: 'Failed to approve' })),
  });

  const rejectMutation = useMutation({
    mutationFn: (id) => leaveApi.reject(id),
    onSuccess: () => {
      toast.success(t('myLeave.rejected', { defaultValue: 'Leave request rejected' }));
      qc.invalidateQueries({ queryKey: ['leave-pending-approvals'] });
    },
    onError: (err) => toast.error(err?.response?.data?.message || t('myLeave.rejectFailed', { defaultValue: 'Failed to reject' })),
  });

  const createType = useMutation({
    mutationFn: () => leaveApi.createType({
      name: typeForm.name,
      daysPerYear: parseFloat(typeForm.daysPerYear) || 0,
      isPaid: typeForm.isPaid,
    }),
    onSuccess: () => {
      toast.success(t('myLeave.typeCreated', { defaultValue: 'Leave type added' }));
      setTypeDialogOpen(false);
      setTypeForm(EMPTY_TYPE);
      qc.invalidateQueries({ queryKey: ['leave-types'] });
    },
    onError: (err) => toast.error(err?.response?.data?.message || t('myLeave.typeCreateFailed', { defaultValue: 'Failed to add leave type' })),
  });

  const removeType = useMutation({
    mutationFn: (id) => leaveApi.removeType(id),
    onSuccess: () => {
      toast.success(t('myLeave.typeDeleted', { defaultValue: 'Leave type removed' }));
      qc.invalidateQueries({ queryKey: ['leave-types'] });
    },
    onError: (err) => toast.error(err?.response?.data?.message || t('myLeave.typeDeleteFailed', { defaultValue: 'Cannot remove — in use by existing requests/balances' })),
  });

  async function handleCancel(id) {
    const ok = await confirm({ description: t('myLeave.confirmCancel', { defaultValue: 'Cancel this leave request?' }), variant: 'destructive' });
    if (ok) cancelMine.mutate(id);
  }

  async function handleRemoveType(type) {
    const ok = await confirm({ description: t('myLeave.confirmRemoveType', { defaultValue: 'Remove leave type "{{name}}"?', name: type.name }), variant: 'destructive' });
    if (ok) removeType.mutate(type.id);
  }

  // Your own: a waiting request, or approved leave that hasn't started. After
  // that, HR / an admin cancels it.
  const canCancel = (r) => r.status === 'PENDING' || (r.status === 'APPROVED' && String(r.startDate).slice(0, 10) > nepalToday());
  const daysCell = (r) => (
    <>
      {days(r.totalDays)}
      {Number(r.unpaidDays) > 0 && (
        <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
          {t('myLeave.unpaidCount', { defaultValue: '{{n}} unpaid', n: days(r.unpaidDays) })}
        </span>
      )}
      {r.leaveType && !r.leaveType.isPaid && (
        <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">{t('myLeave.unpaid', { defaultValue: 'Unpaid' })}</span>
      )}
    </>
  );

  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title={t('myLeave.title', { defaultValue: 'Leave' })}
        subtitle={t('myLeave.subtitle', { defaultValue: 'Apply for leave and track your requests' })}
      >
        <Button className="gap-2" disabled={!types.length} onClick={() => setApplyOpen(true)} title={!types.length ? t('myLeave.noTypesYet', { defaultValue: 'No leave types set up yet' }) : undefined}>
          <Plus className="w-4 h-4" /> {t('myLeave.applyForLeave', { defaultValue: 'Apply for Leave' })}
        </Button>
      </PageHeader>

      {/* Not linked warning */}
      {!contextLoading && context && !context.linked && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex gap-3 text-sm">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <p className="text-muted-foreground">
            {t('myLeave.notLinked', { defaultValue: 'No employee record is linked to your account yet. Ask an admin to set your employee email to match your login email.' })}
          </p>
        </div>
      )}

      {/* Balance cards */}
      {context?.linked && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {context.balances.length === 0 ? (
            <p className="text-sm text-muted-foreground col-span-full">{t('myLeave.noBalanceYet', { defaultValue: 'No leave balance allocated yet for this fiscal year.' })}</p>
          ) : context.balances.map(b => (
            <div key={b.id} className="bg-white rounded-xl border border-border p-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wide font-medium">{b.leaveType.name}</p>
              <p className="text-2xl font-bold mt-1 tabular-nums">{Number(b.remainingDays)}</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {t('myLeave.ofDays', { defaultValue: 'of {{total}} days left', total: Number(b.totalDays) })}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* My requests */}
      <div className="bg-white rounded-xl border border-border">
        <div className="px-5 py-4 border-b border-border">
          <h2 className="font-semibold text-sm flex items-center gap-1.5"><CalendarDays className="w-4 h-4" />{t('myLeave.myRequests', { defaultValue: 'My Requests' })}</h2>
        </div>
        {requestsLoading ? (
          <div className="p-8 text-center text-muted-foreground text-sm">{t('common.loading', { defaultValue: 'Loading…' })}</div>
        ) : myRequests.length === 0 ? (
          <div className="p-8 text-center text-muted-foreground text-sm">{t('myLeave.noRequestsYet', { defaultValue: 'No leave requests yet' })}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40">
                <tr>
                  <th className="text-left px-5 py-3 text-xs font-medium text-muted-foreground uppercase tracking-wide">{t('myLeave.type', { defaultValue: 'Type' })}</th>
                  <th className="text-left px-5 py-3 text-xs font-medium text-muted-foreground uppercase tracking-wide">{t('myLeave.dates', { defaultValue: 'Dates' })}</th>
                  <th className="text-right px-5 py-3 text-xs font-medium text-muted-foreground uppercase tracking-wide">{t('myLeave.days', { defaultValue: 'Days' })}</th>
                  <th className="text-left px-5 py-3 text-xs font-medium text-muted-foreground uppercase tracking-wide">{t('myLeave.status', { defaultValue: 'Status' })}</th>
                  <th className="px-5 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {myRequests.map(r => (
                  <tr key={r.id} className="hover:bg-muted/20">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-1.5">{r.leaveType?.name}<PaymentProofLinks files={r.attachments} title={t('myLeave.viewProof', { defaultValue: 'Medical certificate / proof' })} /></div>
                      {r.reason && <div className="text-xs text-muted-foreground max-w-[220px] truncate" title={r.reason}>{r.reason}</div>}
                    </td>
                    <td className="px-5 py-3 text-muted-foreground">{fmtDate(r.startDate)}{r.halfDay ? ` (${t('myLeave.halfDay', { defaultValue: 'half day' })})` : ` – ${fmtDate(r.endDate)}`}</td>
                    <td className="px-5 py-3 text-right tabular-nums whitespace-nowrap">{daysCell(r)}</td>
                    <td className="px-5 py-3">
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${STATUS_COLORS[r.status] || ''}`}>{r.status}</span>
                    </td>
                    <td className="px-5 py-3 text-right">
                      {canCancel(r) && (
                        <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-red-600" onClick={() => handleCancel(r.id)}>
                          {t('myLeave.cancel', { defaultValue: 'Cancel' })}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Pending approvals — ADMIN/ACCOUNTANT only */}
      {canApprove && (
        <div className="bg-white rounded-xl border border-border">
          <div className="px-5 py-4 border-b border-border">
            <h2 className="font-semibold text-sm">{t('myLeave.pendingApprovals', { defaultValue: 'Pending Approvals' })}</h2>
          </div>
          {approvalsLoading ? (
            <div className="p-8 text-center text-muted-foreground text-sm">{t('common.loading', { defaultValue: 'Loading…' })}</div>
          ) : pendingApprovals.length === 0 ? (
            <div className="p-8 text-center text-muted-foreground text-sm">{t('myLeave.nothingPending', { defaultValue: 'Nothing awaiting approval' })}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/40">
                  <tr>
                    <th className="text-left px-5 py-3 text-xs font-medium text-muted-foreground uppercase tracking-wide">{t('myLeave.employee', { defaultValue: 'Employee' })}</th>
                    <th className="text-left px-5 py-3 text-xs font-medium text-muted-foreground uppercase tracking-wide">{t('myLeave.type', { defaultValue: 'Type' })}</th>
                    <th className="text-left px-5 py-3 text-xs font-medium text-muted-foreground uppercase tracking-wide">{t('myLeave.dates', { defaultValue: 'Dates' })}</th>
                    <th className="text-right px-5 py-3 text-xs font-medium text-muted-foreground uppercase tracking-wide">{t('myLeave.days', { defaultValue: 'Days' })}</th>
                    <th className="px-5 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {pendingApprovals.map(r => (
                    <tr key={r.id} className="hover:bg-muted/20">
                      <td className="px-5 py-3 font-medium">{r.employee?.name}</td>
                      <td className="px-5 py-3">
                      <div className="flex items-center gap-1.5">{r.leaveType?.name}<PaymentProofLinks files={r.attachments} title={t('myLeave.viewProof', { defaultValue: 'Medical certificate / proof' })} /></div>
                      {r.reason && <div className="text-xs text-muted-foreground max-w-[220px] truncate" title={r.reason}>{r.reason}</div>}
                    </td>
                      <td className="px-5 py-3 text-muted-foreground">{fmtDate(r.startDate)}{r.halfDay ? ` (${t('myLeave.halfDay', { defaultValue: 'half day' })})` : ` – ${fmtDate(r.endDate)}`}</td>
                      <td className="px-5 py-3 text-right tabular-nums whitespace-nowrap">{daysCell(r)}</td>
                      <td className="px-5 py-3">
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="outline" className="gap-1 text-emerald-700 hover:bg-emerald-50" onClick={() => approveMutation.mutate(r.id)}>
                            <Check className="w-3.5 h-3.5" /> {t('myLeave.approve', { defaultValue: 'Approve' })}
                          </Button>
                          <Button size="sm" variant="outline" className="gap-1 text-red-600 hover:bg-red-50" onClick={() => rejectMutation.mutate(r.id)}>
                            <X className="w-3.5 h-3.5" /> {t('myLeave.reject', { defaultValue: 'Reject' })}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {canApprove && <LeaveBalancesPanel />}

      {/* Holidays — leave days and payroll skip them */}
      <div className="bg-white rounded-xl border border-border">
        <div className="px-5 py-4 border-b border-border flex items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold text-sm flex items-center gap-1.5"><PartyPopper className="w-4 h-4" />{t('myLeave.holidays', { defaultValue: 'Holidays' })}</h2>
            <p className="text-xs text-muted-foreground mt-0.5">{t('myLeave.holidaysHint', { defaultValue: 'Saturdays and these days are not counted as leave days.' })}</p>
          </div>
          {canManageHolidays && (
            <Button size="sm" variant="outline" className="gap-1.5 shrink-0" onClick={() => setHolidayOpen(true)}>
              <Plus className="w-3.5 h-3.5" /> {t('myLeave.addHoliday', { defaultValue: 'Add Holiday' })}
            </Button>
          )}
        </div>
        {upcomingHolidays.length === 0 ? (
          <div className="p-6 text-center text-muted-foreground text-sm">{t('myLeave.noHolidays', { defaultValue: 'No upcoming holidays added.' })}</div>
        ) : (
          <div className="divide-y divide-border">
            {upcomingHolidays.map(h => (
              <div key={h.id} className="px-5 py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate">{h.name}</p>
                  <p className="text-xs text-muted-foreground">{fmtDate(h.date)} · {h.dateBs} BS</p>
                </div>
                {canManageHolidays && (
                  <button
                    onClick={() => removeHoliday.mutate(h.id)}
                    aria-label={t('myLeave.removeHoliday', { defaultValue: 'Remove holiday' })}
                    className="p-1.5 rounded hover:bg-red-50 text-muted-foreground hover:text-red-600 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Leave Types — ADMIN only */}
      {isAdmin && (
        <div className="bg-white rounded-xl border border-border">
          <div className="px-5 py-4 border-b border-border flex items-center justify-between">
            <h2 className="font-semibold text-sm">{t('myLeave.leaveTypes', { defaultValue: 'Leave Types' })}</h2>
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setTypeDialogOpen(true)}>
              <Plus className="w-3.5 h-3.5" /> {t('myLeave.addType', { defaultValue: 'Add Type' })}
            </Button>
          </div>
          {types.length === 0 ? (
            <div className="p-8 text-center text-muted-foreground text-sm">{t('myLeave.noTypesYetHint', { defaultValue: 'No leave types yet — add one (e.g. "Annual Leave") so staff can apply.' })}</div>
          ) : (
            <div className="divide-y divide-border">
              {types.map(ty => (
                <div key={ty.id} className="px-5 py-3 flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium">{ty.name}</p>
                    <p className="text-xs text-muted-foreground">{Number(ty.daysPerYear)} {t('myLeave.daysPerYear', { defaultValue: 'days/year' })} · {ty.isPaid ? t('myLeave.paid', { defaultValue: 'Paid' }) : t('myLeave.unpaid', { defaultValue: 'Unpaid' })}</p>
                  </div>
                  <button onClick={() => handleRemoveType(ty)} className="p-1.5 rounded hover:bg-red-50 text-muted-foreground hover:text-red-600 transition-colors">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Apply dialog */}
      <Dialog open={applyOpen} onOpenChange={setApplyOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>{t('myLeave.applyForLeave', { defaultValue: 'Apply for Leave' })}</DialogTitle></DialogHeader>
          <div className="space-y-3 pt-2">
            <div className="space-y-1.5">
              <Label>{t('myLeave.leaveType', { defaultValue: 'Leave Type' })}</Label>
              <Select value={applyForm.leaveTypeId} onValueChange={v => setApplyForm(f => ({ ...f, leaveTypeId: v }))}>
                <SelectTrigger><SelectValue placeholder={t('myLeave.selectType', { defaultValue: 'Select type…' })} /></SelectTrigger>
                <SelectContent>
                  {types.map(ty => <SelectItem key={ty.id} value={ty.id}>{ty.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>{t('myLeave.startDate', { defaultValue: 'Start Date' })}</Label>
                <Input type="date" value={applyForm.startDate} onChange={e => setApplyForm(f => ({ ...f, startDate: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label>{t('myLeave.endDate', { defaultValue: 'End Date' })}</Label>
                <Input type="date" value={applyForm.endDate} disabled={applyForm.halfDay} onChange={e => setApplyForm(f => ({ ...f, endDate: e.target.value }))} />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Checkbox id="halfDay" checked={applyForm.halfDay} onCheckedChange={v => setApplyForm(f => ({ ...f, halfDay: v === true, endDate: v === true ? f.startDate : f.endDate }))} />
              <Label htmlFor="halfDay" className="cursor-pointer font-normal">{t('myLeave.halfDayLeave', { defaultValue: 'Half day (work the other half)' })}</Label>
            </div>
            {previewReady && (previewError ? (
              <p className="rounded-md bg-red-50 px-2.5 py-2 text-xs text-red-700">{previewError?.response?.data?.message || t('myLeave.previewFailed', { defaultValue: 'These dates can\'t be used.' })}</p>
            ) : preview ? (
              <div className={`rounded-md px-2.5 py-2 text-xs ${preview.unpaidDays > 0 ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-900'}`}>
                <p className="font-medium">
                  {t('myLeave.previewDays', { defaultValue: '{{n}} working day(s) of leave', n: days(preview.totalDays) })}
                  {' — '}
                  {!preview.isPaidType
                    ? t('myLeave.previewUnpaidType', { defaultValue: 'unpaid: deducted from salary' })
                    : preview.unpaidDays > 0
                      ? t('myLeave.previewSplit', { defaultValue: '{{paid}} paid, {{unpaid}} unpaid', paid: days(preview.paidDays), unpaid: days(preview.unpaidDays) })
                      : t('myLeave.previewAllPaid', { defaultValue: 'all paid' })}
                </p>
                {preview.isPaidType && preview.unpaidDays > 0 && (
                  <p className="mt-0.5">{t('myLeave.previewUnpaidHint', { defaultValue: 'Only {{available}} day(s) left in the balance (after requests still waiting). The rest is deducted from salary.', available: days(preview.available) })}</p>
                )}
              </div>
            ) : null)}
            <div className="space-y-1.5">
              <Label>{t('myLeave.reason', { defaultValue: 'Reason' })} <span className="text-muted-foreground">{t('myLeave.optional', { defaultValue: '(optional)' })}</span></Label>
              <Textarea rows={3} value={applyForm.reason} onChange={e => setApplyForm(f => ({ ...f, reason: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label>{t('myLeave.proof', { defaultValue: 'Medical certificate / proof' })} <span className="text-muted-foreground">{t('myLeave.optional', { defaultValue: '(optional)' })}</span></Label>
              <FileAttachmentZone
                files={applyForm.attachments}
                onChange={(files) => setApplyForm(f => ({ ...f, attachments: files }))}
                maxFiles={5}
                label={t('myLeave.proofHint', { defaultValue: "Doctor's note, prescription…" })}
              />
              <p className="text-[11px] text-muted-foreground">{t('myLeave.proofPrivate', { defaultValue: 'Only the person approving your leave sees this.' })}</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setApplyOpen(false)}>{t('myLeave.cancelAction', { defaultValue: 'Cancel' })}</Button>
            <Button
              disabled={apply.isPending || !applyForm.leaveTypeId || !applyForm.startDate || !applyForm.endDate}
              onClick={() => apply.mutate()}
            >
              {apply.isPending ? t('myLeave.submitting', { defaultValue: 'Submitting…' }) : t('myLeave.submitRequest', { defaultValue: 'Submit Request' })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add holiday dialog */}
      <Dialog open={holidayOpen} onOpenChange={setHolidayOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>{t('myLeave.addHoliday', { defaultValue: 'Add Holiday' })}</DialogTitle></DialogHeader>
          <div className="space-y-3 pt-2">
            <div className="space-y-1.5">
              <Label>{t('myLeave.holidayDate', { defaultValue: 'Date' })}</Label>
              <Input type="date" value={holidayForm.date} onChange={e => setHolidayForm(f => ({ ...f, date: e.target.value }))} />
              {holidayForm.date && <p className="text-xs text-muted-foreground">{adToBs(holidayForm.date).formatted} BS</p>}
            </div>
            <div className="space-y-1.5">
              <Label>{t('myLeave.holidayName', { defaultValue: 'Name' })}</Label>
              <Input placeholder={t('myLeave.holidayNamePlaceholder', { defaultValue: 'e.g. Dashain (Fulpati)' })} value={holidayForm.name} onChange={e => setHolidayForm(f => ({ ...f, name: e.target.value }))} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setHolidayOpen(false)}>{t('myLeave.cancelAction', { defaultValue: 'Cancel' })}</Button>
            <Button disabled={addHoliday.isPending || !holidayForm.date || !holidayForm.name.trim()} onClick={() => addHoliday.mutate()}>
              {addHoliday.isPending ? t('myLeave.saving', { defaultValue: 'Saving…' }) : t('myLeave.save', { defaultValue: 'Save' })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add leave type dialog */}
      <Dialog open={typeDialogOpen} onOpenChange={setTypeDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>{t('myLeave.addType', { defaultValue: 'Add Type' })}</DialogTitle></DialogHeader>
          <div className="space-y-3 pt-2">
            <div className="space-y-1.5">
              <Label>{t('myLeave.typeName', { defaultValue: 'Name' })}</Label>
              <Input placeholder={t('myLeave.typeNamePlaceholder', { defaultValue: 'e.g. Annual Leave, Sick Leave' })} value={typeForm.name} onChange={e => setTypeForm(f => ({ ...f, name: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label>{t('myLeave.daysPerYear', { defaultValue: 'Days / Year' })}</Label>
              <Input type="number" min="0" step="0.5" value={typeForm.daysPerYear} onChange={e => setTypeForm(f => ({ ...f, daysPerYear: e.target.value }))} />
            </div>
            <div className="flex items-center gap-2">
              <Checkbox id="isPaid" checked={typeForm.isPaid} onCheckedChange={v => setTypeForm(f => ({ ...f, isPaid: v === true }))} />
              <Label htmlFor="isPaid" className="cursor-pointer font-normal">{t('myLeave.paidLeave', { defaultValue: 'Paid leave' })}</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTypeDialogOpen(false)}>{t('myLeave.cancelAction', { defaultValue: 'Cancel' })}</Button>
            <Button disabled={createType.isPending || !typeForm.name.trim()} onClick={() => createType.mutate()}>
              {createType.isPending ? t('myLeave.saving', { defaultValue: 'Saving…' }) : t('myLeave.save', { defaultValue: 'Save' })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
