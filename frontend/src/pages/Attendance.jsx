import { toast } from 'sonner';
import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/adapter';
import { getActiveCompanyId } from '@/lib/companyContext';
import { formatDate } from '@/lib/utils';
import PageHeader from '../components/shared/PageHeader';
import DataTable from '../components/shared/DataTable';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import PageLoader from '../components/PageLoader';
import { CalendarDays, Calendar, Clock, Users, MessageSquare } from 'lucide-react';
import { nepalToday } from '@/lib/nepalToday';

const statusColors = {
  PRESENT: 'bg-green-100 text-green-700',
  ABSENT: 'bg-red-100 text-red-700',
  HALF_DAY: 'bg-amber-100 text-amber-700',
  LEAVE: 'bg-blue-100 text-blue-700',
  HOLIDAY: 'bg-slate-100 text-slate-700',
};

export default function Attendance() {
  const { t } = useTranslation();
  const companyId = getActiveCompanyId();
  const [records, setRecords] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [colFilters, setColFilters] = useState({ employee_name: '', date: '', status: '' });
  const setCol = (key, val) => setColFilters(f => ({ ...f, [key]: val }));
  const [form, setForm] = useState({
    employee_id: '',
    employee_name: '',
    date: nepalToday(),
    check_in_time: '',
    check_out_time: '',
    status: 'PRESENT',
    notes: '',
  });

  useEffect(() => { if (companyId) load(); }, [companyId]);

  useEffect(() => {
    if (showForm && companyId) {
      api.Employee.filter({ company_id: companyId }, 'name', 100).then(setEmployees);
    }
  }, [showForm, companyId]);

  async function load() {
    setLoading(true);
    const [att, emp] = await Promise.all([
      api.Attendance.filter({ company_id: companyId }, '-date', 100),
      api.Employee.filter({ company_id: companyId }, 'name', 100),
    ]);
    setRecords(att);
    setEmployees(emp);
    setLoading(false);
  }

  async function save() {
    // The server refuses future dates and days outside someone's employment — say why.
    try {
      await api.Attendance.create({ ...form, company_id: companyId });
    } catch (err) {
      const m = err?.response?.data?.message;
      toast.error(typeof m === 'string' ? m : t('attendance.saveFailed', { defaultValue: 'Could not save the attendance' }));
      return;
    }
    setForm({
      employee_id: '',
      employee_name: '',
      date: new Date().toLocaleDateString('en-CA'),
      check_in_time: '',
      check_out_time: '',
      status: 'PRESENT',
      notes: '',
    });
    setShowForm(false);
    load();
  }

  function selectEmployee(empId) {
    const emp = employees.find(e => e.id === empId);
    setForm(f => ({ ...f, employee_id: empId, employee_name: emp?.name || '' }));
  }

  const filtered = records.filter(r =>
    (!colFilters.employee_name || r.employee_name?.toLowerCase().includes(colFilters.employee_name.toLowerCase())) &&
    (!colFilters.date || (r.date || '').includes(colFilters.date)) &&
    (!colFilters.status || r.status?.toLowerCase().includes(colFilters.status.toLowerCase()))
  );

  const statusLabels = {
    PRESENT: t('staffAttendance.statusPresent', { defaultValue: 'Present' }),
    ABSENT: t('staffAttendance.statusAbsent', { defaultValue: 'Absent' }),
    HALF_DAY: t('staffAttendance.statusHalfDay', { defaultValue: 'Half Day' }),
    LEAVE: t('staffAttendance.statusOnLeave', { defaultValue: 'On Leave' }),
    HOLIDAY: t('staffAttendance.statusHoliday', { defaultValue: 'Holiday' }),
  };

  const columns = [
    { key: 'date', label: t('staffAttendance.date', { defaultValue: 'Date' }), filterValue: colFilters.date, filterType: 'date', onFilterChange: v => setCol('date', v), render: (row) => formatDate(row.date) },
    {
      key: 'employee_name',
      label: t('staffAttendance.employee', { defaultValue: 'Employee' }),
      filterValue: colFilters.employee_name,
      onFilterChange: v => setCol('employee_name', v),
      render: r => <span className="font-medium">{r.employee_name}</span>,
    },
    { key: 'check_in_time', label: t('staffAttendance.checkIn', { defaultValue: 'Check In' }) },
    { key: 'check_out_time', label: t('staffAttendance.checkOut', { defaultValue: 'Check Out' }) },
    {
      key: 'status',
      label: t('staffAttendance.status', { defaultValue: 'Status' }),
      filterValue: colFilters.status,
      onFilterChange: v => setCol('status', v),
      render: r => (
        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${statusColors[r.status] || ''}`}>
          {statusLabels[r.status] || r.status}
        </span>
      ),
    },
    {
      key: 'notes',
      label: t('staffAttendance.notes', { defaultValue: 'Notes' }),
      render: r => <span className="text-muted-foreground text-xs">{r.notes || '—'}</span>,
    },
  ];

  if (loading) return <PageLoader />;

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        title={t('staffAttendance.title', { defaultValue: 'Attendance' })}
        subtitle={t('staffAttendance.subtitle', { defaultValue: 'Track employee attendance' })}
        onAdd={() => setShowForm(true)}
        addLabel={t('staffAttendance.markAttendance', { defaultValue: 'Mark Attendance' })}
      />
      <DataTable columns={columns} data={filtered} emptyMessage={t('staffAttendance.emptyMessage', { defaultValue: 'No attendance records yet' })} />

      <Dialog open={showForm} onOpenChange={open => { setShowForm(open); }}>
        <DialogContent className="glass-dialog max-w-xl overflow-hidden">
          <div className="h-1 bg-gradient-to-r from-green-400 to-emerald-500 -mx-6 -mt-6 mb-4" />
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CalendarDays className="w-5 h-5 text-primary" />{t('staffAttendance.markAttendance', { defaultValue: 'Mark Attendance' })}
            </DialogTitle>
          </DialogHeader>

          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22 }}
            className="space-y-3 mt-1"
          >
            {/* Employee section */}
            <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5 border-b pb-1.5 mb-2">
              <Users className="w-3.5 h-3.5" />{t('staffAttendance.selectEmployeeSection', { defaultValue: 'Select Employee' })}
            </h4>

            <div className="space-y-1">
              <Label className="text-xs">{t('staffAttendance.employeeRequired', { defaultValue: 'Employee *' })}</Label>
              <Select value={form.employee_id} onValueChange={selectEmployee}>
                <SelectTrigger className="h-9 text-sm">
                  <SelectValue placeholder={t('staffAttendance.selectEmployeePlaceholder', { defaultValue: 'Select employee' })} />
                </SelectTrigger>
                <SelectContent>
                  {employees.map(e => <SelectItem key={e.id} value={e.id}>{e.name}{e.designation ? ` · ${e.designation}` : ''}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">{t('staffAttendance.dateRequired', { defaultValue: 'Date *' })}</Label>
              <div className="relative">
                <Calendar className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
                <Input
                  type="date"
                  className="pl-8 h-9 text-sm"
                  value={form.date}
                  onChange={e => setForm({ ...form, date: e.target.value })}
                />
              </div>
            </div>

            {/* Time & Status section */}
            <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5 border-b pb-1.5 mb-2 pt-1">
              <Clock className="w-3.5 h-3.5" />{t('staffAttendance.timeStatusSection', { defaultValue: 'Time & Status' })}
            </h4>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">{t('staffAttendance.checkIn', { defaultValue: 'Check In' })}</Label>
                <div className="relative">
                  <Clock className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
                  <Input
                    type="time"
                    className="pl-8 h-9 text-sm"
                    value={form.check_in_time}
                    onChange={e => setForm({ ...form, check_in_time: e.target.value })}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">{t('staffAttendance.checkOut', { defaultValue: 'Check Out' })}</Label>
                <div className="relative">
                  <Clock className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
                  <Input
                    type="time"
                    className="pl-8 h-9 text-sm"
                    value={form.check_out_time}
                    onChange={e => setForm({ ...form, check_out_time: e.target.value })}
                  />
                </div>
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">{t('staffAttendance.status', { defaultValue: 'Status' })}</Label>
              <Select value={form.status} onValueChange={v => setForm({ ...form, status: v })}>
                <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="PRESENT">{t('staffAttendance.statusPresent', { defaultValue: 'Present' })}</SelectItem>
                  <SelectItem value="ABSENT">{t('staffAttendance.statusAbsent', { defaultValue: 'Absent' })}</SelectItem>
                  <SelectItem value="HALF_DAY">{t('staffAttendance.statusHalfDay', { defaultValue: 'Half Day' })}</SelectItem>
                  <SelectItem value="LEAVE">{t('staffAttendance.statusOnLeave', { defaultValue: 'On Leave' })}</SelectItem>
                  <SelectItem value="HOLIDAY">{t('staffAttendance.statusHoliday', { defaultValue: 'Holiday' })}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">{t('staffAttendance.notes', { defaultValue: 'Notes' })}</Label>
              <div className="relative">
                <MessageSquare className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
                <Input
                  className="pl-8 h-9 text-sm"
                  value={form.notes}
                  onChange={e => setForm({ ...form, notes: e.target.value })}
                />
              </div>
            </div>
          </motion.div>

          <DialogFooter className="mt-4">
            <Button variant="outline" onClick={() => setShowForm(false)}>{t('staffAttendance.cancel', { defaultValue: 'Cancel' })}</Button>
            <Button onClick={save} disabled={!form.employee_id || !form.date}>{t('staffAttendance.save', { defaultValue: 'Save' })}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
