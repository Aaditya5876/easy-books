import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  LayoutDashboard, BookOpen, ArrowLeftRight, Users, UserCheck, Layers,
  Package, ShoppingCart, Receipt, FileText, MessageSquare,
  FileSpreadsheet, CalendarCheck, Banknote, FileCheck, ShieldCheck, Monitor,
  ChevronLeft, ChevronRight, ChevronDown, ClipboardList, BarChart2,
  Kanban, BedDouble, UserCircle, Settings, Shield,
  GraduationCap, School, BookMarked, DollarSign, Trophy,
  Megaphone, CalendarDays, CalendarCheck2,
  FolderOpen, Library, Home, Bus, Fingerprint, LifeBuoy, Percent
} from 'lucide-react';
import { cn } from "@/lib/utils";
import { useTranslation } from 'react-i18next';
import { useRole } from "@/lib/useRole";
import { usePreferences, isColorDark } from '@/lib/PreferencesContext';
import { useAuth } from '@/lib/AuthContext';

const navSections = [
  {
    label: 'Main',
    labelColor: 'text-sidebar-muted',
    activeClass: 'bg-sidebar-primary text-sidebar-primary-foreground shadow-sm',
    items: [
      { icon: LayoutDashboard, label: 'Dashboard', path: '/' },
      { icon: Fingerprint, label: 'My Attendance', path: '/my-attendance', module: 'HRMS_ATTENDANCE' },
      { icon: CalendarDays, label: 'My Leave', path: '/my-leave', module: 'HRMS_LEAVE' },
      // The charts read the books: Accountant / Admin only, like the server.
      { icon: BarChart2, label: 'Reports', path: '/reports', minRole: 'accountant', module: 'FINANCE_LEDGER' },
      { icon: LifeBuoy, label: 'Help & Guide', path: '/help' },
    ]
  },
  {
    label: 'Accounts',
    labelColor: 'text-blue-400',
    activeClass: 'bg-blue-600 text-white shadow-sm shadow-blue-900/30',
    // Ledger/Transactions endpoints are ACCOUNTANT/ADMIN-only on the backend —
    // keep STAFF from seeing a dead link.
    minRole: 'accountant',
    items: [
      { icon: BookOpen, label: 'Ledger', path: '/ledger', module: 'FINANCE_LEDGER' },
      { icon: ArrowLeftRight, label: 'Transactions', path: '/transactions', module: 'FINANCE_TRANSACTIONS' },
      { icon: FileSpreadsheet, label: 'Financial Statements', path: '/financial-statements', module: 'FINANCE_LEDGER' },
      { icon: Percent, label: 'TDS & Tax', path: '/tds', module: 'FINANCE_LEDGER' },
      { icon: FileCheck, label: 'Cheques', path: '/cheques', module: 'FINANCE_TRANSACTIONS' },
      { icon: ShieldCheck, label: 'Bank Guarantees', path: '/bank-guarantees', module: 'FINANCE_TRANSACTIONS' },
      { icon: Monitor, label: 'Fixed Assets', path: '/fixed-assets', module: 'FINANCE_LEDGER' },
    ]
  },
  {
    label: 'Business',
    labelColor: 'text-emerald-400',
    activeClass: 'bg-emerald-600 text-white shadow-sm shadow-emerald-900/30',
    items: [
      { icon: Users, label: 'Vendors', path: '/vendors' },
      { icon: UserCheck, label: 'Clients', path: '/clients' },
      { icon: Package, label: 'Inventory', path: '/inventory', module: 'INVENTORY_STOCK' },
      { icon: ShoppingCart, label: 'Purchase', path: '/purchase' },
      { icon: Receipt, label: 'Sales', path: '/sales' },
      { icon: ClipboardList, label: 'Quotations', path: '/quotations' },
      // Rooms / tables / beds — occupy, charges, close & bill.
      { icon: BedDouble, label: 'Spaces', path: '/spaces' },
    ]
  },
  {
    label: 'Workflow',
    labelColor: 'text-amber-400',
    activeClass: 'bg-amber-600 text-white shadow-sm shadow-amber-900/30',
    items: [
      { icon: Kanban, label: 'Workflow', path: '/workflow' },
    ]
  },
  {
    label: 'Records',
    labelColor: 'text-violet-400',
    activeClass: 'bg-violet-600 text-white shadow-sm shadow-violet-900/30',
    items: [
      { icon: FileText, label: 'Memo', path: '/memo', module: 'COMMUNICATION_MEMO' },
      { icon: MessageSquare, label: 'Communication', path: '/communication', module: 'COMMUNICATION' },
      { icon: FileSpreadsheet, label: 'Templates', path: '/templates' },
    ]
  },
  {
    label: 'HR',
    labelColor: 'text-sky-400',
    activeClass: 'bg-sky-600 text-white shadow-sm shadow-sky-900/30',
    // Employees/Attendance: ACCOUNTANT + ADMIN, or a STAFF member tagged HR
    // (orStaffTag). Payroll stays ACCOUNTANT/ADMIN-only (minRole).
    items: [
      { icon: UserCircle, label: 'Employees', path: '/employees', module: 'HRMS_EMPLOYEES', orStaffTag: 'HR' },
      { icon: CalendarCheck, label: 'Attendance', path: '/attendance', module: 'HRMS_ATTENDANCE', orStaffTag: 'HR' },
      { icon: Banknote, label: 'Payroll', path: '/payroll', module: 'HRMS_PAYROLL', minRole: 'accountant' },
    ]
  },
  {
    label: 'Admin',
    labelColor: 'text-rose-400',
    activeClass: 'bg-rose-600 text-white shadow-sm shadow-rose-900/30',
    minRole: 'admin',
    items: [
      { icon: Settings, label: 'Settings', path: '/settings' },
      { icon: Shield, label: 'Audit Log', path: '/audit-log' },
    ]
  },
];

// SUPER_ADMIN with no company at all — App.jsx routes every path to
// Settings -> Clients for this state, so the normal business/school nav
// (Dashboard, Ledger, Vendors, ...) would just be dead links that bounce
// straight back. Show only what's actually reachable.
const superAdminNoCompanySections = [
  {
    label: 'Platform',
    labelColor: 'text-sidebar-muted',
    activeClass: 'bg-sidebar-primary text-sidebar-primary-foreground shadow-sm',
    items: [
      { icon: Layers, label: 'Clients', path: '/settings' },
      { icon: LifeBuoy, label: 'Help & Guide', path: '/help' },
    ]
  },
];

// `roles` on an item = also visible to the restricted TEACHER role.
// Items without `roles` are hidden from restricted roles entirely.
// `minRole` on an item mirrors the section-level gate (admin / accountant).
// Sections are ordered by first-run dependency: Setup holds what everything
// else needs (year → teachers → classes → subjects), then daily-use modules.
const schoolNavSections = [
  {
    label: 'Main',
    labelColor: 'text-sidebar-muted',
    activeClass: 'bg-sidebar-primary text-sidebar-primary-foreground shadow-sm',
    items: [
      { icon: LayoutDashboard, label: 'Dashboard', path: '/', roles: ['TEACHER'] },
      { icon: Fingerprint, label: 'My Attendance', path: '/my-attendance', roles: ['TEACHER'], module: 'HRMS_ATTENDANCE' },
      { icon: CalendarDays, label: 'My Leave', path: '/my-leave', roles: ['TEACHER'], module: 'HRMS_LEAVE' },
      // Reports is split by tab for TEACHER (see SchoolReports.jsx) — the backend
      // only grants TEACHER the Attendance/Academics analytics endpoints, not
      // Fees/Operations/Audit.
      { icon: BarChart2, label: 'Reports', path: '/reports', roles: ['TEACHER'] },
      { icon: LifeBuoy, label: 'Help & Guide', path: '/help', roles: ['TEACHER'] },
    ]
  },
  {
    label: 'Setup',
    labelColor: 'text-rose-400',
    activeClass: 'bg-rose-600 text-white shadow-sm shadow-rose-900/30',
    items: [
      { icon: CalendarDays, label: 'Calendar and Events', path: '/calendar-events', roles: ['TEACHER'] },
      { icon: UserCircle, label: 'Employees', path: '/employees', orStaffTag: 'HR' },
      { icon: School, label: 'Classes', path: '/classes', roles: ['TEACHER'] },
      { icon: BookMarked, label: 'Subjects', path: '/subjects', roles: ['TEACHER'] },
    ]
  },
  {
    label: 'Academic',
    labelColor: 'text-emerald-400',
    activeClass: 'bg-emerald-600 text-white shadow-sm shadow-emerald-900/30',
    items: [
      { icon: GraduationCap, label: 'Students', path: '/students', roles: ['TEACHER'] },
      { icon: CalendarCheck2, label: 'Attendance', path: '/student-attendance', roles: ['TEACHER'] },
      { icon: CalendarDays, label: 'Routine', path: '/routine', roles: ['TEACHER'], module: 'SCHOOL_ACADEMICS_ROUTINE' },
      { icon: Trophy, label: 'Exam', path: '/exams', roles: ['TEACHER'], module: 'SCHOOL_ACADEMICS_EXAMS' },
      { icon: FolderOpen, label: 'Study Material', path: '/study-materials', roles: ['TEACHER'], module: 'SCHOOL_ACADEMICS_STUDY_MATERIALS' },
      { icon: ClipboardList, label: 'Homework', path: '/homework', roles: ['TEACHER'], module: 'SCHOOL_ACADEMICS_HOMEWORK' },
    ]
  },
  {
    label: 'Finance',
    labelColor: 'text-blue-400',
    activeClass: 'bg-blue-600 text-white shadow-sm shadow-blue-900/30',
    items: [
      { icon: DollarSign, label: 'Fees', path: '/fees' },
      // Ledger/Transactions endpoints are ACCOUNTANT/ADMIN-only on the backend —
      // keep STAFF from seeing a dead link (Fees stays open to STAFF for front-desk use).
      { icon: BookOpen, label: 'Ledger', path: '/ledger', minRole: 'accountant', module: 'FINANCE_LEDGER' },
      { icon: ArrowLeftRight, label: 'Transactions', path: '/transactions', minRole: 'accountant', module: 'FINANCE_TRANSACTIONS' },
      { icon: FileSpreadsheet, label: 'Financial Statements', path: '/financial-statements', minRole: 'accountant', module: 'FINANCE_LEDGER' },
      { icon: Percent, label: 'TDS & Tax', path: '/tds', minRole: 'accountant', module: 'FINANCE_LEDGER' },
      { icon: FileCheck, label: 'Cheques', path: '/cheques', minRole: 'accountant', module: 'FINANCE_TRANSACTIONS' },
      { icon: ShieldCheck, label: 'Bank Guarantees', path: '/bank-guarantees', minRole: 'accountant', module: 'FINANCE_TRANSACTIONS' },
      { icon: Monitor, label: 'Fixed Assets', path: '/fixed-assets', minRole: 'accountant', module: 'FINANCE_LEDGER' },
    ]
  },
  {
    label: 'Communication',
    labelColor: 'text-amber-400',
    activeClass: 'bg-amber-600 text-white shadow-sm shadow-amber-900/30',
    items: [
      // Notices is SMS's own notice board — the shared Communication/Memo modules
      // (client/vendor task tracking, quotation/bill filing) don't reach students
      // or parents and are deliberately excluded here; both stay intact for
      // business companies via the non-school sidebar/routes.
      { icon: Megaphone, label: 'Notices', path: '/notices', roles: ['TEACHER'] },
    ]
  },
  {
    label: 'Facilities',
    labelColor: 'text-violet-400',
    activeClass: 'bg-violet-600 text-white shadow-sm shadow-violet-900/30',
    items: [
      { icon: Library, label: 'Library', path: '/library', requiresStaffTag: 'LIBRARY', module: 'FACILITIES' },
      { icon: Home, label: 'Hostel', path: '/hostel', requiresStaffTag: 'HOSTEL', module: 'FACILITIES' },
      { icon: Bus, label: 'Transport', path: '/transport', requiresStaffTag: 'TRANSPORT', module: 'FACILITIES' },
    ]
  },
  {
    label: 'HR',
    labelColor: 'text-sky-400',
    activeClass: 'bg-sky-600 text-white shadow-sm shadow-sky-900/30',
    items: [
      { icon: CalendarCheck, label: 'Staff Attendance', path: '/attendance', module: 'HRMS_ATTENDANCE', orStaffTag: 'HR' },
      { icon: Banknote, label: 'Payroll', path: '/payroll', module: 'HRMS_PAYROLL', minRole: 'accountant' },
    ]
  },
  {
    label: 'Admin',
    labelColor: 'text-rose-400',
    activeClass: 'bg-rose-600 text-white shadow-sm shadow-rose-900/30',
    minRole: 'admin',
    items: [
      { icon: Settings, label: 'Settings', path: '/settings' },
      { icon: Shield, label: 'Audit Log', path: '/audit-log' },
    ]
  },
];

export default function SidebarNav({ collapsed, onToggle, mobile = false, open = false }) {
  const location = useLocation();
  const { t } = useTranslation();
  const nt = (label) => t(`nav.${label}`, { defaultValue: label });
  const { isAdmin, isSuperAdmin, canViewPayroll, isTeacher, isStaff, staffTags, role } = useRole();
  const { prefs } = usePreferences();
  const { user } = useAuth();
  const isSchool = user?.defaultCompany?.businessType === 'SCHOOL';
  // Empty/missing enabledModules = unrestricted (legacy/full-access plan) —
  // mirrors ModuleAccessGuard's backend behavior for the same field.
  const enabledModules = user?.defaultCompany?.enabledModules || [];
  const isModuleEnabled = (moduleKey) => !moduleKey || enabledModules.length === 0
    || enabledModules.includes(moduleKey)
    || enabledModules.includes(moduleKey.replace(/_(FEES|TRANSACTIONS|LEDGER)$/, ''));
  const [expandedSections, setExpandedSections] = useState(
    Array(Math.max(navSections.length, schoolNavSections.length)).fill(true)
  );

  const hasBgColor = !!prefs.sidebarColor;
  const bgIsDark = hasBgColor ? isColorDark(prefs.sidebarColor) : true;

  const toggleSection = (index) => {
    setExpandedSections(prev => {
      const next = [...prev];
      next[index] = !next[index];
      return next;
    });
  };

  const isSuperAdminNoCompany = role === 'SUPER_ADMIN' && !user?.defaultCompanyId;
  const activeSections = isSuperAdminNoCompany ? superAdminNoCompanySections : (isSchool ? schoolNavSections : navSections);

  // TEACHER only sees items explicitly tagged with their role
  const restrictedRole = isTeacher;
  const hasStaffTag = (tag) => isStaff && staffTags.includes(tag);

  const visibleSections = activeSections
    .filter(section => {
      if (section.minRole === 'admin') return isAdmin;
      if (section.minRole === 'accountant') return canViewPayroll;
      return true;
    })
    .map(section => ({
      ...section,
      items: section.items.filter(item => {
        if (item.minRole === 'admin' && !isAdmin) return false;
        if (item.minRole === 'accountant' && !canViewPayroll) return false;
        // Visible to ACCOUNTANT/ADMIN as usual, OR a STAFF member carrying
        // this tag (e.g. HR) — an addition on top of minRole, not a narrowing.
        if (item.orStaffTag && !(canViewPayroll || isAdmin || hasStaffTag(item.orStaffTag))) return false;
        // Narrows a module already open to STAFF down to STAFF members
        // carrying this tag (e.g. LIBRARY/HOSTEL/TRANSPORT) — only applies
        // when the caller's role is literally STAFF; ADMIN/ACCOUNTANT/TEACHER
        // are unaffected.
        if (item.requiresStaffTag && isStaff && !staffTags.includes(item.requiresStaffTag)) return false;
        if (!isModuleEnabled(item.module)) return false;
        return !restrictedRole || item.roles?.includes(role);
      }),
    }))
    .filter(section => section.items.length > 0);

  return (
    // z-40: above the page and TopBar (z-30), BELOW dialogs (z-50) — at z-60
    // it covered the left part of wide dialogs (Purchase, Sales, Quotations).
    <aside
      className={cn(
        "fixed left-0 top-0 h-screen bg-sidebar text-sidebar-foreground z-40 flex flex-col pointer-events-auto duration-300",
        // Phones: a slide-in menu over the page; desktop: collapsible.
        mobile ? cn("w-[260px] transition-transform", open ? "translate-x-0 shadow-2xl" : "-translate-x-full")
          : cn("transition-[width]", collapsed ? "w-[68px]" : "w-[240px]")
      )}
      style={hasBgColor ? { backgroundColor: prefs.sidebarColor } : undefined}
    >
      {/* Logo */}
      <div className={cn(
        "flex items-center gap-3 px-4 h-20 border-b shrink-0",
        hasBgColor ? "border-white/10" : "border-sidebar-border"
      )}>
        {prefs.companyLogoUrl ? (
          <img src={prefs.companyLogoUrl} alt="Company" className="w-16 h-16 rounded-lg object-cover shrink-0 ring-1 ring-white/20" />
        ) : (
          <img src="/logo-icon.png" alt="OneBook" className="w-16 h-16 object-contain shrink-0" />
        )}
        {!collapsed && (
          <div className="animate-fade-in">
            <h1 className={cn(
              "text-sm font-bold tracking-tight",
              hasBgColor ? (bgIsDark ? "text-white" : "text-gray-900") : "text-sidebar-foreground"
            )}>OneBook</h1>
            <p className={cn(
              "text-[10px] leading-none",
              hasBgColor ? (bgIsDark ? "text-white/50" : "text-gray-600") : "text-sidebar-muted"
            )}>
              {/* SUPER_ADMIN's identity isn't tied to whichever client they
                  happen to be switched into — a school today, a pharmacy or
                  tea shop tomorrow. Only a real company's own admin should
                  see the branding rebrand around their business type. */}
              {isSuperAdmin ? t('nav.clientManagement', { defaultValue: 'Client Management' }) : (isSchool ? 'School Management' : 'ERP · CRM · HRM')}
            </p>
          </div>
        )}
      </div>

      {/* Navigation */}
      <nav className="flex-1 min-h-0 overflow-y-auto py-3 px-2 space-y-1">
        {visibleSections.map((section, sIdx) => (
          <div key={section.label} className="mb-1">
            {!collapsed && (
              <button
                onClick={() => toggleSection(sIdx)}
                className={cn(
                  "flex items-center justify-between w-full px-2 py-1.5 text-[10px] uppercase tracking-widest hover:text-sidebar-foreground transition-colors",
                  section.labelColor
                )}
              >
                <span className="flex items-center gap-1.5">
                  {section.minRole === 'admin' && <Shield className="w-2.5 h-2.5" />}
                  {nt(section.label)}
                </span>
                <ChevronDown className={cn(
                  "w-3 h-3 transition-transform",
                  !expandedSections[sIdx] && "-rotate-90"
                )} />
              </button>
            )}
            {(collapsed || expandedSections[sIdx]) && (
              <div className="space-y-0.5">
                {section.items.map(item => {
                  const Icon = item.icon;
                  const isActive = location.pathname === item.path ||
                    (item.path !== '/' && location.pathname.startsWith(item.path));
                  return (
                    <Link
                      key={item.path}
                      to={item.path}
                      data-tour={item.path}
                      className={cn(
                        "flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-all group relative",
                        isActive
                          ? cn(section.activeClass, "font-semibold shadow-sm")
                          : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                      )}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      {!collapsed && (
                        <span className="truncate text-[13px] font-medium">{nt(item.label)}</span>
                      )}
                      {collapsed && (
                        <div className="absolute left-full ml-2 px-2 py-1 bg-foreground text-background text-xs rounded opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all whitespace-nowrap z-50">
                          {nt(item.label)}
                        </div>
                      )}
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </nav>

      {/* "Powered by GeoInfosys" moved to the bottom-right corner (Layout.jsx). */}

      {/* Collapse toggle */}
      <div className={cn(
        "relative z-[62] shrink-0 border-t bg-sidebar",
        hasBgColor ? "border-white/10" : "border-sidebar-border"
      )}>
        <button
          type="button"
          onClick={onToggle}
          className="relative z-[63] flex w-full min-h-12 items-center justify-center gap-2 px-3 py-2 text-sidebar-muted hover:bg-sidebar-accent hover:text-sidebar-foreground cursor-pointer transition-colors"
        >
          {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          {!collapsed && <span className="text-xs">Collapse</span>}
        </button>
      </div>
    </aside>
  );
}
