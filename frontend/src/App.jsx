import { Toaster } from "@/components/ui/toaster"
import { Toaster as SonnerToaster } from "@/components/ui/sonner"
import { ConfirmDialogHost } from "@/lib/confirm"
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClientInstance } from '@/lib/query-client'
import { ThemeProvider } from 'next-themes'
import { BrowserRouter as Router, Navigate, Route, Routes } from 'react-router-dom';
import PageNotFound from './lib/PageNotFound';
import ErrorBoundary from '@/components/ErrorBoundary';
import { AuthProvider, useAuth } from '@/lib/AuthContext';
import { PreferencesProvider } from '@/lib/PreferencesContext';
import UserNotRegisteredError from '@/components/UserNotRegisteredError';
import Login from './pages/Login';
import Terms from './pages/Terms';
import Privacy from './pages/Privacy';
import Layout from './components/Layout';
import Dashboard from './pages/Dashboard';
import Ledger from './pages/Ledger';
import TdsReport from './pages/TdsReport';
import BankGuarantees from './pages/BankGuarantees';
import FixedAssets from './pages/FixedAssets';
import FinancialStatements from './pages/FinancialStatements';
import Transactions from './pages/Transactions';
import Vendors from './pages/Vendors';
import Clients from './pages/Clients';
import Inventory from './pages/Inventory';
import Purchase from './pages/Purchase';
import Sales from './pages/Sales';
import Memo from './pages/Memo';
import Templates from './pages/Templates';
import Calculator from './pages/Calculator';
import CalendarPage from './pages/CalendarPage';
import CurrencyConverter from './pages/CurrencyConverter';
import Settings from './pages/Settings';
import HelpGuide from './pages/HelpGuide';
import AuditLog from './pages/AuditLog';
import Employees from './pages/Employees';
import Attendance from './pages/Attendance';
import Payroll from './pages/Payroll';
import Quotations from './pages/Quotations';
import Reports from './pages/Reports';
import Workflow from './pages/Workflow';
import Spaces from './pages/Spaces';
import MyAttendance from './pages/MyAttendance';
import MyLeave from './pages/MyLeave';
import SchoolDashboard from './pages/school/SchoolDashboard';
import Students from './pages/school/Students';
import Classes from './pages/school/Classes';
import Fees from './pages/school/Fees';
import Exams from './pages/school/Exams';
import Subjects from './pages/school/Subjects';
import StudentAttendance from './pages/school/StudentAttendance';
import CalendarEvents from './pages/school/CalendarEvents';
import Routine from './pages/school/Routine';
import Notices from './pages/school/Notices';
import Events from './pages/school/Events';
import StudyMaterial from './pages/school/StudyMaterial';
import Homework from './pages/school/Homework';
import Library from './pages/school/Library';
import Hostel from './pages/school/Hostel';
import Transport from './pages/school/Transport';
import SchoolReports from './pages/school/SchoolReports';
import PortalLogin from './pages/portal/PortalLogin';
import PortalChangePassword from './pages/portal/PortalChangePassword';
import PortalLayout from './components/layout/PortalLayout';
import PortalDashboard from './pages/portal/PortalDashboard';
import PortalAttendance from './pages/portal/PortalAttendance';
import PortalFees from './pages/portal/PortalFees';
import PortalResults from './pages/portal/PortalResults';
import PortalHomework from './pages/portal/PortalHomework';
import PortalNotices from './pages/portal/PortalNotices';
import PortalTimetable from './pages/portal/PortalTimetable';
import PortalStudyMaterials from './pages/portal/PortalStudyMaterials';
import PortalExamSchedule from './pages/portal/PortalExamSchedule';
import PortalEvents from './pages/portal/PortalEvents';
import PaymentReturn from './pages/portal/PaymentReturn';

// `roles` = also available to the restricted TEACHER role.
// Routes without `roles` are not registered for restricted roles.
const schoolRoutes = [
  { path: '/', page: SchoolDashboard, roles: ['TEACHER'] },
  { path: '/my-attendance', page: MyAttendance, roles: ['TEACHER'] },
  { path: '/my-leave', page: MyLeave, roles: ['TEACHER'] },
  { path: '/students', page: Students, roles: ['TEACHER'] },
  { path: '/classes', page: Classes, roles: ['TEACHER'] },
  { path: '/subjects', page: Subjects, roles: ['TEACHER'] },
  { path: '/fees', page: Fees },
  { path: '/exams', page: Exams, roles: ['TEACHER'] },
  { path: '/student-attendance', page: StudentAttendance, roles: ['TEACHER'] },
  { path: '/calendar-events', page: CalendarEvents, roles: ['TEACHER'] },
  { path: '/routine', page: Routine, roles: ['TEACHER'] },
  { path: '/notices', page: Notices, roles: ['TEACHER'] },
  { path: '/study-materials', page: StudyMaterial, roles: ['TEACHER'] },
  { path: '/homework', page: Homework, roles: ['TEACHER'] },
  { path: '/library', page: Library },
  { path: '/hostel', page: Hostel },
  { path: '/transport', page: Transport },
  // Communication and Memo are business-ERP modules (client/vendor task
  // tracking, quotation/bill filing) — neither reaches students or parents,
  // and Notices already covers school announcements, so they're deliberately
  // excluded from schoolRoutes. Both remain fully intact for business companies.
  // Shared modules — reused as-is
  { path: '/employees', page: Employees },
  { path: '/attendance', page: Attendance },
  { path: '/payroll', page: Payroll },
  { path: '/ledger', page: Ledger },
  { path: '/tds', page: TdsReport },
  // Cheques is a tab of Transactions now; old links land on it.
  { path: '/cheques', page: () => <Navigate to="/transactions?tab=cheques" replace /> },
  { path: '/bank-guarantees', page: BankGuarantees },
  { path: '/fixed-assets', page: FixedAssets },
  { path: '/financial-statements', page: FinancialStatements },
  { path: '/transactions', page: Transactions },
  { path: '/reports', page: SchoolReports, roles: ['TEACHER'] },
  { path: '/settings', page: Settings },
  { path: '/help', page: HelpGuide, roles: ['TEACHER'] },
  { path: '/audit-log', page: AuditLog },
];

const AuthenticatedApp = () => {
  const { isLoadingAuth, isAuthenticated, navigateToLogin, user } = useAuth();
  const isSchool = user?.defaultCompany?.businessType === 'SCHOOL';
  const role = user?.role;
  const restrictedRole = role === 'TEACHER';

  if (isLoadingAuth) {
    return (
      <div className="fixed inset-0 flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-slate-200 border-t-slate-800 rounded-full animate-spin"></div>
      </div>
    );
  }

  if (!isAuthenticated) {
    navigateToLogin();
    return null;
  }

  // SUPER_ADMIN's job is creating/managing client companies, not running one
  // themselves — they should never be forced to own a business/school just to
  // have somewhere to land. With no default company, route everything to
  // Settings → Clients (empty-state + "Create Client" form live there) instead
  // of falling through to an empty/broken business-ERP dashboard.
  if (role === 'SUPER_ADMIN' && !user?.defaultCompanyId) {
    return (
      <Routes>
        <Route element={<Layout />}>
          <Route path="/settings" element={<Settings />} />
          <Route path="/help" element={<HelpGuide />} />
          <Route path="*" element={<Navigate to="/settings" replace state={{ tab: 'clients' }} />} />
        </Route>
      </Routes>
    );
  }

  // Any other role with no company at all can't do anything in the app —
  // surface that clearly instead of falling through to the same broken
  // business-ERP dashboard (this was previously unreachable dead code).
  if (role !== 'SUPER_ADMIN' && !user?.defaultCompanyId) {
    return <UserNotRegisteredError />;
  }

  return (
    <Routes>
      <Route element={<Layout />}>
        {isSchool ? (
          <>
            {schoolRoutes
              .filter(r => !restrictedRole || r.roles?.includes(role))
              .map(({ path, page: Page }) => (
                <Route key={path} path={path} element={<Page />} />
              ))}
          </>
        ) : (
          <>
            <Route path="/" element={<Dashboard />} />
            <Route path="/my-attendance" element={<MyAttendance />} />
            <Route path="/my-leave" element={<MyLeave />} />
            <Route path="/ledger" element={<Ledger />} />
            <Route path="/tds" element={<Navigate to="/reports?tab=tds" replace />} />
            <Route path="/cheques" element={<Navigate to="/transactions?tab=cheques" replace />} />
            <Route path="/bank-guarantees" element={<BankGuarantees />} />
            <Route path="/fixed-assets" element={<FixedAssets />} />
            <Route path="/financial-statements" element={<Navigate to="/reports?tab=statements" replace />} />
            <Route path="/transactions" element={<Transactions />} />
            <Route path="/vendors" element={<Vendors />} />
            <Route path="/clients" element={<Clients />} />
            <Route path="/inventory" element={<Inventory />} />
            <Route path="/purchase" element={<Purchase />} />
            <Route path="/sales" element={<Sales />} />
            <Route path="/quotations" element={<Quotations />} />
            <Route path="/memo" element={<Memo />} />
            <Route path="/templates" element={<Templates />} />
            <Route path="/calculator" element={<Calculator />} />
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/currency" element={<CurrencyConverter />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/audit-log" element={<AuditLog />} />
            <Route path="/employees" element={<Employees />} />
            <Route path="/attendance" element={<Attendance />} />
            <Route path="/payroll" element={<Payroll />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/workflow" element={<Workflow />} />
            <Route path="/spaces" element={<Spaces />} />
            <Route path="/help" element={<HelpGuide />} />
          </>
        )}
        <Route path="*" element={<PageNotFound />} />
      </Route>
    </Routes>
  );
};


function App() {
  // next-themes renders an inline anti-flash <script> meant for server
  // rendering; in this client-only app it never runs, and React 19 logged
  // "Encountered a script tag…" on every page. A non-JS type makes it an
  // inert data block (no warning); the provider still applies the theme.
  return (
    <ThemeProvider attribute="class" defaultTheme="light" disableTransitionOnChange scriptProps={{ type: 'application/json' }}>
      <PreferencesProvider>
      <AuthProvider>
        <QueryClientProvider client={queryClientInstance}>
          <Router>
            <ErrorBoundary>
              <Routes>
                <Route path="/login" element={<Login />} />
                <Route path="/terms" element={<Terms />} />
                <Route path="/privacy" element={<Privacy />} />
                {/* Portal — completely separate auth from admin */}
                <Route path="/portal/login" element={<PortalLogin />} />
                <Route path="/portal/change-password" element={<PortalChangePassword />} />
                <Route path="/portal" element={<PortalLayout />}>
                  <Route index element={<PortalDashboard />} />
                  <Route path="attendance" element={<PortalAttendance />} />
                  <Route path="fees" element={<PortalFees />} />
                  <Route path="results" element={<PortalResults />} />
                  <Route path="homework" element={<PortalHomework />} />
                  <Route path="notices" element={<PortalNotices />} />
                  <Route path="timetable" element={<PortalTimetable />} />
                  <Route path="study-materials" element={<PortalStudyMaterials />} />
                  <Route path="exam-schedule" element={<PortalExamSchedule />} />
                  <Route path="events" element={<PortalEvents />} />
                </Route>
                <Route path="/portal/payment/return" element={<PaymentReturn />} />
                <Route path="*" element={<AuthenticatedApp />} />
              </Routes>
            </ErrorBoundary>
          </Router>
          <Toaster />
          <SonnerToaster position="top-right" richColors />
          <ConfirmDialogHost />
        </QueryClientProvider>
      </AuthProvider>
      </PreferencesProvider>
    </ThemeProvider>
  );
}

export default App