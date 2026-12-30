import { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTheme } from 'next-themes';
import { api, apiAuth } from '@/api/adapter';
import { notificationsApi, companyApi } from '@/api';
import { fileUrl } from '@/lib/fileUrl';
import { expiryTimerDelay } from '@/lib/subscription';
import {
  Search, Bell, Settings, LogOut, Building2, ChevronDown, Plus, Menu,
  Wrench, Calculator, RefreshCw, CalendarDays, UserCircle, CalendarCheck,
  UsersRound, Banknote, Sun, Moon, X, Package, Users, UserCheck, Globe,
  Sparkles, AlertTriangle, ShieldCheck, Send, HelpCircle, Clock,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { toggleLanguage } from '@/i18n';
import { usePreferences } from '@/lib/PreferencesContext';
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { getActiveCompanyId, setActiveCompanyId, clearActiveCompany, isCompanyAccessible } from '@/lib/companyContext';
import { onCompaniesChanged } from '@/lib/companyEvents';
import { getTodayBS } from '@/lib/nepaliDate';
import { useRole } from '@/lib/useRole';
import OpenClientDialog from '../settings/OpenClientDialog';
import { inventoryName } from '@/lib/inventory';
import InstallAppButton from '@/components/shared/InstallAppButton';
import { SUPPORT_ACCESS_CHANGED_EVENT } from '@/lib/supportAccess';

// Mirrors Settings.jsx's ROLE_I18N_KEY — kept local since it's the only other
// place a role label is shown in the chrome.
const ROLE_LABEL_KEY = {
  STAFF: 'settings.roleStaff',
  ACCOUNTANT: 'settings.roleAccountant',
  TEACHER: 'settings.roleTeacher',
  ADMIN: 'settings.roleAdmin',
  SUPER_ADMIN: 'settings.roleSuperAdmin',
};

export default function TopBar({ onMobileMenuToggle, onToolOpen }) {
  const navigate = useNavigate();
  const [planNoticeDismissed, setPlanNoticeDismissed] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem('easybooks:plan-notice-dismissed') || '[]'); } catch { return []; }
  });
  const dismissPlanNotice = (key) => setPlanNoticeDismissed((list) => {
    const next = [...list, key];
    try { sessionStorage.setItem('easybooks:plan-notice-dismissed', JSON.stringify(next)); } catch { /* private mode */ }
    return next;
  });
  const { isAdmin, isAccountant, isSuperAdmin, canViewPayroll } = useRole();
  const { t, i18n } = useTranslation();
  const { resolvedTheme, setTheme } = useTheme();
  const { prefs } = usePreferences();
  const [user, setUser] = useState(null);
  const [companies, setCompanies] = useState([]);
  const [activeCompany, setActiveCompany] = useState(null);

  // Search
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchData, setSearchData] = useState({ clients: [], vendors: [], inventory: [] });

  // Notifications
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifLoading, setNotifLoading] = useState(false);
  const [liveNotification, setLiveNotification] = useState(null);
  const newestNotificationId = useRef(null);
  const activeCompanyRef = useRef(null);
  const [autoDetail, setAutoDetail] = useState(null);
  const [openClient, setOpenClient] = useState(null); // GeoInfosys: client to open in support mode
  const [requestingRenewal, setRequestingRenewal] = useState(false);
  const [extendingSubscription, setExtendingSubscription] = useState(false);

  useEffect(() => {
    loadData();
    // Company created / deleted / renamed / switched elsewhere (Settings):
    // reload the dropdown instead of waiting for a page refresh.
    return onCompaniesChanged(() => { loadData(); });
  }, []);

  useEffect(() => {
    activeCompanyRef.current = activeCompany;
  }, [activeCompany]);

  useEffect(() => {
    const expiresAt = activeCompany?.subscription_expires_at ?? activeCompany?.subscriptionExpiresAt;
    if (!activeCompany || !expiresAt || activeCompany.is_active === false || activeCompany.isActive === false) return undefined;

    const expirationTime = new Date(expiresAt).getTime();
    if (!Number.isFinite(expirationTime)) return undefined;

    const showExpiryModal = () => {
      const modalKey = `easybooks:expiry-modal:${activeCompany.id}:${expirationTime}`;
      if (sessionStorage.getItem(modalKey) === 'shown') return;
      sessionStorage.setItem(modalKey, 'shown');
      const renewalRequested = !!(activeCompany.last_renewal_requested_at ?? activeCompany.lastRenewalRequestedAt);
      setLiveNotification({
        type: 'ACCESS_SUSPENDED',
        title: isSuperAdmin ? 'Subscription expired' : 'Temporarily paused',
        message: isSuperAdmin
          ? `${activeCompany.name} has expired and is now locked out until renewed.`
          : renewalRequested
            ? `${activeCompany.name}'s subscription has expired. Your data is safe and untouched. Thank you for your patience. Your renewal request is in progress.`
            : `${activeCompany.name}'s subscription has expired. Your data is safe and untouched. Please request a new subscription.`,
      });
    };

    const delay = expiryTimerDelay(expirationTime);
    if (delay === null) return undefined; // too far off to time — see expiryTimerDelay
    if (delay === 0) {
      showExpiryModal();
      return undefined;
    }

    const timerId = window.setTimeout(showExpiryModal, delay);
    return () => window.clearTimeout(timerId);
  }, [activeCompany, isSuperAdmin]);

  useEffect(() => {
    // Checked every 30 seconds while the tab is visible (a hidden tab asks
    // nothing, so the database can sleep), and at once when it comes back.
    const refreshNotifications = () => {
      if (document.visibilityState !== 'visible') return;
      notificationsApi.unreadCount().then(res => setUnreadCount(res?.data ?? 0)).catch(() => {});
      loadNotifications(true);
    };

    const intervalId = setInterval(refreshNotifications, 30000);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') refreshNotifications();
    };

    const streamUrl = `${import.meta.env.VITE_API_URL || 'http://localhost:3000'}/api/v1/notifications/stream`;
    // The live stream needs a long-running server: on only where it is set
    // (local dev). Serverless hosting (Vercel) uses the 30-second check.
    const stream = import.meta.env.VITE_NOTIFICATIONS_STREAM === 'true'
      ? new EventSource(streamUrl, { withCredentials: true })
      : null;
    if (stream) stream.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload?.type === 'notification' && payload.payload?.title) {
          loadNotifications();
          handleLiveNotification(payload.payload);
        }
        if (payload?.type === 'count' && typeof payload.unreadCount === 'number') {
          setUnreadCount(payload.unreadCount);
        }
      } catch {}
    };
    // EventSource automatically retries after transient connection errors.
    // Closing it here would disable the live channel and leave only polling.

    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      clearInterval(intervalId);
      stream?.close();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  async function loadData() {
    const me = await apiAuth.me();
    setUser(me);
    const companyList = me?.role === 'SUPER_ADMIN'
      ? await companyApi.listAll().then(res => res.data || []).catch(() => [])
      : await api.Company.list();
    setCompanies(companyList);
    // SUPER_ADMIN has no company of their own by default (no baseline
    // "active company" the way a real user has) — but they can explicitly
    // step into a client's view (Settings -> Clients -> View), which sets
    // activeCompanyId to a company they're often NOT linked to via
    // UserCompany at all (e.g. one the client self-served a second branch
    // for). The bug last time: this resolution only ever searched their OWN
    // linked companyList, didn't find an unlinked one, and "self-healed"
    // back to a linked company — fighting the switch. Fetch it directly
    // instead of assuming it must be in companyList.
    if (me?.role === 'SUPER_ADMIN') {
      const activeId = getActiveCompanyId();
      let resolved = activeId ? companyList.find(c => c.id === activeId) : null;
      if (activeId && !resolved) {
        resolved = await api.Company.get(activeId).catch(() => null);
        // Gone (deleted) — forget it instead of showing a dead company.
        if (!resolved) clearActiveCompany();
      }
      // Deliberately NOT nulled out when inaccessible (deactivated/expired) —
      // SUPER_ADMIN bypasses CompanyAccessGuard entirely and needs to keep
      // seeing/managing a suspended client's view, not have the header go
      // blank on them. The banner below (isCompanyAccessible check) still
      // flags it, just without hiding the company itself.
      setActiveCompany(resolved || null);
      notificationsApi.unreadCount().then(res => setUnreadCount(res?.data ?? 0)).catch(() => {});
      return;
    }
    // Only fall back to a different company when there's genuinely no
    // explicit selection (first-ever login, or the previously-selected one
    // isn't in this user's list at all e.g. removed). A selection that IS
    // found but has since lost access (deactivated/expired) is deliberately
    // kept, not swapped away from — the whole point is to keep showing that
    // company (cached data, familiar header) with a locked/expired banner,
    // not silently teleport the admin to a different one of their companies.
    const activeId = getActiveCompanyId();
    let resolved = activeId ? companyList.find(c => c.id === activeId) : null;
    if (!resolved) {
      resolved = companyList.find(isCompanyAccessible) || companyList[0] || null;
      if (resolved) setActiveCompanyId(resolved.id);
      else clearActiveCompany();
    }
    setActiveCompany(resolved);
    // Search data (every client, vendor and item) loads when the search box
    // is opened, not on every page load.
    // Pre-load unread count so the badge is right before the dropdown ever opens
    notificationsApi.unreadCount()
      .then(res => setUnreadCount(res?.data ?? 0))
      .catch(() => {});
  }

  function loadSearchData(resolved = activeCompanyRef.current, me = user) {
    if (!resolved || !isCompanyAccessible(resolved)) return;
    {
      // Pre-load search data in background — Clients/Vendors/Inventory are
      // business-ERP-only modules (don't exist for school companies) and are
      // also role-gated to STAFF/ACCOUNTANT/ADMIN, so skip entirely for school
      // companies or for TEACHER to avoid pointless 403s. Also skipped
      // outright once the company itself is locked out — every one of these
      // calls would just 403.
      const canSearchBusinessData = resolved.business_type !== 'SCHOOL' && me?.role !== 'TEACHER';
      if (canSearchBusinessData) {
        Promise.all([
          api.Client.filter({ company_id: resolved.id }),
          api.Vendor.filter({ company_id: resolved.id }),
          api.InventoryItem.filter({ company_id: resolved.id }),
        ]).then(([cls, vens, inv]) => {
          setSearchData({ clients: cls, vendors: vens, inventory: inv });
        }).catch(() => {});
      }
    }
  }

  async function handleLiveNotification(notification) {
    const companyId = notification.referenceId || activeCompanyRef.current?.id;
    // A client allowed, changed or answered support access: the Clients list reloads it.
    if (notification.type === 'SUPPORT_ACCESS') window.dispatchEvent(new Event(SUPPORT_ACCESS_CHANGED_EVENT));
    if (companyId && notification.type === 'SUBSCRIPTION_RENEWAL_REQUESTED') {
      const company = await api.Company.get(companyId).catch(() => null);
      if (company) setActiveCompany(company);
    }
    if (companyId && notification.type === 'ACCESS_RESTORED') {
      const company = await api.Company.get(companyId).catch(() => null);
      if (company) setActiveCompany(company);
    }
    if (notification.type === 'ACCESS_SUSPENDED' && companyId) {
      const company = await api.Company.get(companyId).catch(() => null);
      if (company && isCompanyAccessible(company)) return;
      const expiresAt = company?.subscriptionExpiresAt ?? company?.subscription_expires_at
        ?? activeCompanyRef.current?.subscriptionExpiresAt ?? activeCompanyRef.current?.subscription_expires_at;
      const expiryKey = expiresAt ? new Date(expiresAt).getTime() : 'suspended';
      const modalKey = `easybooks:expiry-modal:${companyId}:${expiryKey}`;
      if (sessionStorage.getItem(modalKey) === 'shown') return;
      sessionStorage.setItem(modalKey, 'shown');
    }
    setLiveNotification(notification);
  }

  async function loadNotifications(announceNew = false) {
    setNotifLoading(true);
    try {
      const [listRes, countRes] = await Promise.all([
        notificationsApi.list({ pageSize: 10 }),
        notificationsApi.unreadCount(),
      ]);
      const items = listRes?.data?.items ?? [];
      const newest = items[0];
      if (announceNew && newest?.id && newestNotificationId.current && newest.id !== newestNotificationId.current) {
        handleLiveNotification({
          title: newest.title,
          message: newest.message,
          link: newest.link,
          referenceType: newest.referenceType,
          referenceId: newest.referenceId,
          type: newest.type,
          createdAt: newest.createdAt,
          isRead: newest.isRead,
        });
      }
      if (newest?.id) newestNotificationId.current = newest.id;
      setNotifications(items);
      setUnreadCount(countRes?.data ?? 0);
    } catch {}
    setNotifLoading(false);
  }

  async function markNotificationRead(id) {
    setNotifications(ns => ns.map(n => n.id === id ? { ...n, isRead: true } : n));
    setUnreadCount(c => Math.max(0, c - 1));
    try { await notificationsApi.markRead(id); } catch {}
  }

  async function markAllNotificationsRead() {
    setNotifications(ns => ns.map(n => ({ ...n, isRead: true })));
    setUnreadCount(0);
    try { await notificationsApi.markAllRead(); } catch {}
  }

  function handleNotificationClick(n) {
    if (!n.isRead) markNotificationRead(n.id);
    if (n.type === 'SYSTEM_AUTOMATION') {
      setAutoDetail(n);
      return;
    }
    if (n.type === 'SUBSCRIPTION_RENEWAL_REQUESTED' && n.referenceId) {
      navigate('/settings', { state: { tab: 'clients', highlightCompanyId: n.referenceId } });
      return;
    }
    if (n.link) navigate(n.link);
  }

  // Every page holds data loaded for the company it opened with, so switching
  // reloads the app on the dashboard (a page's own screen may not exist in
  // the other company, e.g. school vs business).
  function switchCompany(company) {
    setActiveCompany(company);
    setActiveCompanyId(company.id);
    window.location.href = '/';
  }

  function handleCompanyClick(company) {
    // Switching TO a deactivated/expired company is allowed — that's the
    // whole point of the "show it as-is with a banner" design (see loadData
    // above). It's still blocked once already selected, at the point every
    // actual data request 403s server-side; this is just picking which
    // company to look at, not an action that itself needs to succeed.
    // GeoInfosys: client data is private — opening a client is a support
    // session with a reason (OpenClientDialog), never a plain switch.
    if (isSuperAdmin) {
      if (company.id !== activeCompany?.id) setOpenClient(company);
      return;
    }
    switchCompany(company);
  }

  // 1-hour cooldown, driven by Company.lastRenewalRequestedAt — keeps one
  // ADMIN from mashing the button and flooding every SUPER_ADMIN's inbox.
  const RENEWAL_COOLDOWN_MS = 60 * 60 * 1000;
  function renewalCooldownRemainingMs(company) {
    const last = company?.last_renewal_requested_at;
    if (!last) return 0;
    return Math.max(0, new Date(last).getTime() + RENEWAL_COOLDOWN_MS - Date.now());
  }

  async function handleRequestRenewal() {
    if (!activeCompany || requestingRenewal) return;
    setRequestingRenewal(true);
    try {
      await companyApi.requestRenewal(activeCompany.id);
      const requestedAt = new Date().toISOString();
      setActiveCompany(c => c ? {
        ...c,
        last_renewal_requested_at: requestedAt,
        lastRenewalRequestedAt: requestedAt,
      } : c);
      toast.success(t('settings.renewalRequestSent', { defaultValue: 'Thank you for your patience. Your renewal request is in progress.' }));
    } catch (err) {
      toast.error(err?.response?.data?.message || t('settings.renewalRequestFailed', { defaultValue: 'Failed to send request' }));
    } finally {
      setRequestingRenewal(false);
    }
  }

  async function handleExtendSubscription() {
    if (!activeCompany || extendingSubscription) return;
    setExtendingSubscription(true);
    try {
      const response = await companyApi.extendSubscription(activeCompany.id);
      setActiveCompany(c => c ? {
        ...c,
        subscription_expires_at: response.data.subscriptionExpiresAt,
        subscription_extension_used_at: response.data.subscriptionExtensionUsedAt,
      } : c);
      toast.success(t('settings.subscriptionExtended', { defaultValue: 'Your subscription has been extended for 3 days.' }));
    } catch (err) {
      toast.error(err?.response?.data?.message || t('settings.subscriptionExtensionFailed', { defaultValue: 'Failed to extend subscription' }));
    } finally {
      setExtendingSubscription(false);
    }
  }

  function closeSearch() {
    setSearchOpen(false);
    setSearchQuery('');
  }

  // Live search results
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const results = [];
    searchData.clients
      .filter(c => c.name?.toLowerCase().includes(q) || c.phone?.toLowerCase().includes(q))
      .slice(0, 3)
      .forEach(c => results.push({ label: c.name, sub: c.phone || c.email || '', type: 'Client', path: '/clients', Icon: UserCheck }));
    searchData.vendors
      .filter(v => v.name?.toLowerCase().includes(q) || v.phone?.toLowerCase().includes(q))
      .slice(0, 3)
      .forEach(v => results.push({ label: v.name, sub: v.phone || v.email || '', type: 'Vendor', path: '/vendors', Icon: Users }));
    searchData.inventory
      .filter(i => inventoryName(i).toLowerCase().includes(q))
      .slice(0, 3)
      .forEach(i => results.push({ label: inventoryName(i), sub: `Qty: ${i.quantity ?? 0}`, type: 'Inventory', path: '/inventory', Icon: Package }));
    return results.slice(0, 8);
  }, [searchQuery, searchData]);

  const NOTIFICATION_ICONS = {
    LOW_STOCK: { Icon: Package, bg: 'bg-amber-50', color: 'text-amber-500' },
    FEE_PAYMENT: { Icon: Banknote, bg: 'bg-green-50', color: 'text-green-500' },
    LEAVE_REQUEST: { Icon: CalendarCheck, bg: 'bg-blue-50', color: 'text-blue-500' },
    PAYROLL_PAID: { Icon: Banknote, bg: 'bg-green-50', color: 'text-green-500' },
    SYSTEM_AUTOMATION: { Icon: Sparkles, bg: 'bg-violet-50', color: 'text-violet-500' },
    ACCESS_SUSPENDED: { Icon: AlertTriangle, bg: 'bg-red-50', color: 'text-red-500' },
    ACCESS_RESTORED: { Icon: ShieldCheck, bg: 'bg-green-50', color: 'text-green-500' },
    SUBSCRIPTION_RENEWAL_REQUESTED: { Icon: Send, bg: 'bg-blue-50', color: 'text-blue-500' },
    // Bills to pay / money to collect: due soon or overdue (nightly).
    BILL_DUE: { Icon: Clock, bg: 'bg-amber-50', color: 'text-amber-600' },
    // 180-day VAT rule: claim deadline near, or input VAT credit lost (nightly).
    VAT_CREDIT: { Icon: AlertTriangle, bg: 'bg-red-50', color: 'text-red-500' },
  };

  function timeAgo(iso) {
    const diffMs = Date.now() - new Date(iso).getTime();
    const mins = Math.floor(diffMs / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    return `${Math.floor(hours / 24)}d ago`;
  }

  const todayBS = getTodayBS();
  const activeCompanyIsActive = activeCompany?.is_active ?? activeCompany?.isActive;
  const activeCompanyExpiresAt = activeCompany?.subscription_expires_at ?? activeCompany?.subscriptionExpiresAt;
  const activeCompanyIsAccessible = isCompanyAccessible(activeCompany);
  // Plan running out soon (admin only): the free trial, or a bought plan in
  // its last 7 days. Dismissible for the session.
  const planDaysLeft = activeCompanyExpiresAt ? Math.ceil((new Date(activeCompanyExpiresAt).getTime() - Date.now()) / 86400000) : null;
  const planIsTrial = (activeCompany?.planStatus ?? activeCompany?.plan_status) === 'TRIAL';
  const planNoticeKey = activeCompany ? `easybooks:plan-notice:${activeCompany.id}:${activeCompanyExpiresAt}` : '';
  const showPlanNotice = isAdmin && !isSuperAdmin && activeCompanyIsAccessible && planDaysLeft != null && planDaysLeft > 0
    && (planIsTrial || planDaysLeft <= 7) && !planNoticeDismissed.includes(planNoticeKey);

  return (
    <>
    <Dialog open={!!liveNotification} onOpenChange={open => { if (!open) setLiveNotification(null); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{liveNotification?.title}</DialogTitle>
        </DialogHeader>
        <p className="text-sm leading-6 text-muted-foreground">
          {liveNotification?.message}
        </p>
        <DialogFooter>
          <Button onClick={() => setLiveNotification(null)}>Okay</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <header
      className="h-16 backdrop-blur-xl bg-card/80 border-b border-border/60 flex items-center justify-between px-4 lg:px-6 shrink-0 sticky top-0 z-30"
      style={prefs.topbarColor ? { backgroundColor: prefs.topbarColor } : undefined}
    >
      {/* Left side */}
      <div className="flex items-center gap-3">
        {/* Phones: opens the sidebar */}
        <button
          type="button"
          onClick={onMobileMenuToggle}
          aria-label="Menu"
          className="md:hidden -ml-1 rounded-md p-2 hover:bg-muted"
        >
          <Menu className="w-5 h-5" />
        </button>

        {/* Company Selector */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" className="gap-2 font-medium" data-tour="company-switcher">
              {activeCompany?.logo_url ? (
                <img src={fileUrl(activeCompany.logo_url)} alt={activeCompany.name} className="w-6 h-6 rounded-md object-cover" />
              ) : (
                <Building2 className="w-4 h-4 text-primary" />
              )}
              <span className="hidden sm:inline max-w-[160px] truncate">
                {activeCompany?.name || 'Select Company'}
              </span>
              {activeCompany && (
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-emerald-500/25 shadow-[0_0_4px_rgba(16,185,129,0.7)] shrink-0" title="Active" />
              )}
              <ChevronDown className="w-3 h-3 text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            {companies.map(c => (
              <DropdownMenuItem
                key={c.id}
                onClick={() => handleCompanyClick(c)}
                className={!isCompanyAccessible(c) ? 'opacity-60' : ''}
              >
                <Building2 className="w-4 h-4 mr-2" />
                {c.name}
                {/* Green = this is the currently active/selected company (matches
                    the button dot exactly) — not "not deactivated". */}
                {c.id === activeCompany?.id && (
                  <span
                    className="ml-2 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-emerald-500/25 shadow-[0_0_4px_rgba(16,185,129,0.7)] shrink-0"
                    title="Currently active company"
                  />
                )}
                {c.isDefault && <span className="ml-auto text-[10px] text-muted-foreground">default</span>}
              </DropdownMenuItem>
            ))}
            {isAdmin && !isSuperAdmin && companies.length > 0 && <DropdownMenuSeparator />}
            {/* Not for SUPER_ADMIN — this self-serve flow would make the new
                company owned by them, no separate client admin, same mistake
                as the old "GeoInfosys School" test company. Create Client
                (Settings -> Clients) is the only correct way for them. */}
            {isAdmin && !isSuperAdmin && (
              <DropdownMenuItem onClick={() => navigate('/settings', { state: { tab: 'companies', openAddCompany: true } })}>
                <Plus className="w-4 h-4 mr-2" />
                Add Company
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        {/* BS Date Display */}
        <div className="hidden md:flex items-center gap-1.5 text-xs text-muted-foreground bg-secondary px-3 py-1.5 rounded-full">
          <span>{todayBS.formatted}</span>
          <span className="text-border">|</span>
          <span>{new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
        </div>
      </div>

      {/* Right side */}
      <div className="flex items-center gap-1 md:gap-2">
        {/* Tools */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            {/* Phones: hidden to keep the bar on screen (the tools are desktop helpers) */}
            <Button variant="ghost" size="icon" className="hidden md:inline-flex text-muted-foreground hover:text-foreground">
              <Wrench className="w-4 h-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onClick={() => onToolOpen?.('calculator')}>
              <Calculator className="w-4 h-4 mr-2" />Calculator
            </DropdownMenuItem>
            {/* Currency Converter and generic Calendar are business-only tools —
                schools have their own dedicated Calendar and Events module. */}
            {activeCompany?.business_type !== 'SCHOOL' && (
              <>
                <DropdownMenuItem onClick={() => onToolOpen?.('currency')}>
                  <RefreshCw className="w-4 h-4 mr-2" />Currency Converter
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => onToolOpen?.('calendar')}>
                  <CalendarDays className="w-4 h-4 mr-2" />Calendar
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        {/* HR — routes are ACCOUNTANT/ADMIN-only for restricted roles (see schoolRoutes in App.jsx) */}
        {canViewPayroll && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="hidden md:inline-flex text-muted-foreground hover:text-foreground">
                <UsersRound className="w-4 h-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onClick={() => navigate('/employees')}>
                <UserCircle className="w-4 h-4 mr-2" />Employees
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => navigate('/attendance')}>
                <CalendarCheck className="w-4 h-4 mr-2" />Attendance
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => navigate('/payroll')}>
                <Banknote className="w-4 h-4 mr-2" />Payroll
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {/* Help & Guide — every role; also the tour's last stop */}
        <Button
          variant="ghost"
          size="icon"
          onClick={() => navigate('/help')}
          className="hidden md:inline-flex text-muted-foreground hover:text-foreground"
          title={t('guide.ui.helpBadge', { defaultValue: 'Help & Guide' })}
          data-tour="help"
        >
          <HelpCircle className="w-4 h-4" />
        </Button>

        {/* Settings shortcut — /settings is reachable by ADMIN/ACCOUNTANT (bank accounts,
            fiscal year, automation); unreachable for restricted roles (see schoolRoutes in App.jsx) */}
        {(isAdmin || isAccountant) && (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => navigate('/settings')}
            className="text-muted-foreground hover:text-foreground"
            title="Settings"
          >
            <Settings className="w-4 h-4" />
          </Button>
        )}

        {/* ── Inline Search ── */}
        {searchOpen ? (
          <div className="relative flex items-center">
            <Search className="absolute left-2.5 w-3.5 h-3.5 text-muted-foreground pointer-events-none z-10" />
            <Input
              autoFocus
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              onKeyDown={e => e.key === 'Escape' && closeSearch()}
              placeholder="Search clients, vendors, items…"
              className="pl-8 h-8 w-56 text-sm"
            />
            {/* Results dropdown */}
            {searchQuery && (
              <div className="absolute top-full right-0 mt-1 w-80 bg-popover border border-border rounded-xl shadow-xl z-50 overflow-hidden">
                {searchResults.length === 0 ? (
                  <p className="px-4 py-3 text-sm text-muted-foreground">No results for "{searchQuery}"</p>
                ) : (
                  searchResults.map((r, i) => (
                    <button
                      key={i}
                      onClick={() => { navigate(r.path); closeSearch(); }}
                      className="w-full flex items-center gap-3 px-3 py-2.5 hover:bg-secondary transition-colors text-left"
                    >
                      <div className="w-7 h-7 rounded-lg bg-secondary flex items-center justify-center shrink-0">
                        <r.Icon className="w-3.5 h-3.5 text-muted-foreground" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate">{r.label}</p>
                        <p className="text-xs text-muted-foreground">{r.type}{r.sub ? ` · ${r.sub}` : ''}</p>
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}
            <Button variant="ghost" size="icon" className="ml-1 h-8 w-8 shrink-0" onClick={closeSearch}>
              <X className="w-3.5 h-3.5" />
            </Button>
          </div>
        ) : (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => { loadSearchData(); setSearchOpen(true); }}
            className="text-muted-foreground hover:text-foreground"
          >
            <Search className="w-4 h-4" />
          </Button>
        )}

        {/* Install OneBook as a desktop / home-screen app (hidden once installed) */}
        <InstallAppButton variant="topbar" />

        {/* Language toggle */}
        <Button
          variant="ghost"
          size="sm"
          onClick={() => { toggleLanguage(); }}
          className="text-muted-foreground hover:text-foreground gap-1.5 px-2"
          title={i18n.language === 'ne' ? 'Switch to English' : 'नेपालीमा हेर्नुहोस्'}
        >
          <Globe className="w-4 h-4" />
          <span className="text-xs font-semibold">{i18n.language === 'ne' ? 'ने' : 'EN'}</span>
        </Button>

        {/* Dark mode toggle */}
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
          className="hidden md:inline-flex text-muted-foreground hover:text-foreground"
        >
          {resolvedTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </Button>

        {/* ── Notifications Bell ── */}
        <DropdownMenu onOpenChange={open => { if (open) loadNotifications(); }}>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground relative">
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 flex items-center justify-center bg-red-500 text-white text-[10px] font-semibold rounded-full">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-80">
            <div className="px-3 py-2.5 border-b border-border flex items-center justify-between">
              <p className="text-sm font-semibold">Notifications</p>
              {unreadCount > 0 && (
                <button
                  onClick={markAllNotificationsRead}
                  className="text-xs text-primary hover:underline font-medium"
                >
                  Mark all read
                </button>
              )}
            </div>

            {notifLoading ? (
              <div className="px-4 py-5 text-center text-sm text-muted-foreground">Loading…</div>
            ) : notifications.length === 0 ? (
              <div className="px-4 py-6 text-center">
                <div className="w-10 h-10 rounded-full bg-green-50 flex items-center justify-center mx-auto mb-2">
                  <Bell className="w-5 h-5 text-green-500" />
                </div>
                <p className="text-sm font-medium text-foreground">All clear!</p>
                <p className="text-xs text-muted-foreground mt-0.5">No notifications yet.</p>
              </div>
            ) : (
              <div className="py-1 max-h-96 overflow-y-auto">
                {notifications.map(n => {
                  const { Icon, bg, color } = NOTIFICATION_ICONS[n.type] || { Icon: Bell, bg: 'bg-secondary', color: 'text-muted-foreground' };
                  return (
                    <DropdownMenuItem
                      key={n.id}
                      onClick={() => handleNotificationClick(n)}
                      className={`flex items-start gap-3 px-3 py-3 cursor-pointer ${!n.isRead ? 'bg-primary/5' : ''}`}
                    >
                      <div className={`w-8 h-8 rounded-lg ${bg} flex items-center justify-center shrink-0 mt-0.5`}>
                        <Icon className={`w-4 h-4 ${color}`} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium truncate">{n.title}</p>
                        <p className="text-xs text-muted-foreground truncate">{n.message}</p>
                        <p className="text-[11px] text-muted-foreground/70 mt-0.5">{timeAgo(n.createdAt)}</p>
                      </div>
                      {!n.isRead && <span className="w-2 h-2 rounded-full bg-primary shrink-0 mt-1.5" />}
                    </DropdownMenuItem>
                  );
                })}
              </div>
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        {/* User Menu */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" className="gap-2 ml-1">
              <div className="w-7 h-7 rounded-full bg-primary flex items-center justify-center">
                <span className="text-xs font-semibold text-primary-foreground">
                  {user?.full_name?.[0]?.toUpperCase() || 'U'}
                </span>
              </div>
              <span className="hidden md:flex flex-col items-start leading-tight">
                <span className="text-sm font-medium max-w-[120px] truncate">{user?.full_name || 'User'}</span>
                {user?.role && (
                  <span className="text-[10px] text-muted-foreground max-w-[120px] truncate">
                    {ROLE_LABEL_KEY[user.role] ? t(ROLE_LABEL_KEY[user.role], { defaultValue: user.role }) : user.role}
                  </span>
                )}
              </span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            {(isAdmin || isAccountant) && (
              <>
                <DropdownMenuItem onClick={() => navigate('/settings')}>
                  <Settings className="w-4 h-4 mr-2" />Settings
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem onClick={() => apiAuth.logout()}>
              <LogOut className="w-4 h-4 mr-2" />Logout
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>

    {showPlanNotice && (
      <div className={`px-4 lg:px-6 py-1.5 border-b flex flex-wrap items-center gap-x-3 gap-y-1 text-sm ${planIsTrial && planDaysLeft > 7 ? 'bg-blue-50 border-blue-200 text-blue-800' : 'bg-amber-50 border-amber-200 text-amber-800'}`}>
        <Clock className="w-4 h-4 shrink-0" />
        <span className="font-medium">
          {planIsTrial
            ? (planDaysLeft === 1
              ? t('subscription.bannerTrialOne', { defaultValue: 'Free trial: last day.' })
              : t('subscription.bannerTrial', { n: planDaysLeft, defaultValue: 'Free trial: {{n}} days left.' }))
            : (planDaysLeft === 1
              ? t('subscription.bannerPlanOne', { defaultValue: 'Your plan expires tomorrow.' })
              : t('subscription.bannerPlan', { n: planDaysLeft, defaultValue: 'Your plan expires in {{n}} days.' }))}
        </span>
        <button type="button" className="underline font-medium" onClick={() => navigate('/settings', { state: { tab: 'subscription' } })}>
          {planIsTrial ? t('subscription.bannerChoosePlan', { defaultValue: 'Choose a plan' }) : t('subscription.bannerRenew', { defaultValue: 'Renew' })}
        </button>
        <button type="button" className="ml-auto opacity-70 hover:opacity-100" aria-label={t('subscription.dismiss', { defaultValue: 'Dismiss' })} onClick={() => dismissPlanNotice(planNoticeKey)}>
          <X className="w-4 h-4" />
        </button>
      </div>
    )}

    {/* Suspended/expired banner — the company stays fully visible (name,
        cached data, nav) per design: losing access shouldn't feel like the
        page broke, it should read as "paused, here's why, here's what to do". */}
    {activeCompany && !activeCompanyIsAccessible && (
      <div className="subscription-alert-bar px-4 lg:px-6 py-2 bg-red-50 border-b border-red-200 flex items-center gap-3 text-sm">
        <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
        <span className="subscription-alert-title text-red-800 font-medium shrink-0">
          {isSuperAdmin && activeCompanyIsActive !== false
            ? t('settings.superAdminTokenExpiredBanner', { defaultValue: 'This company\'s subscription token has expired.' })
            : activeCompanyIsActive === false
            ? t('settings.companyDeactivatedBanner', { defaultValue: 'This company has been deactivated.' })
            : t('settings.subscriptionExpiredBanner', { defaultValue: "This company's subscription has expired." })}
        </span>
        {isSuperAdmin && activeCompanyIsActive !== false ? (
          <span className="subscription-alert-copy text-red-600">
            {(activeCompany.last_renewal_requested_at ?? activeCompany.lastRenewalRequestedAt)
              ? t('settings.renewalRequestStatus', { defaultValue: 'Renewal request: received.' })
              : t('settings.renewalRequestStatusMissing', { defaultValue: 'Renewal request: not received yet.' })}
          </span>
        ) : (
          <span className="subscription-alert-copy text-red-600">
            {(activeCompany.last_renewal_requested_at ?? activeCompany.lastRenewalRequestedAt)
              ? t('settings.servicesPausedAfterRequest', { defaultValue: 'Thank you for your patience. Your renewal request is in progress.' })
              : t('settings.servicesPausedBeforeRequest', { defaultValue: 'Services are paused for now. Your data is safe. Please request a new subscription.' })}
          </span>
        )}
        {isAdmin && !isSuperAdmin && activeCompanyIsActive !== false && activeCompanyExpiresAt && (() => {
          const extensionUsed = !!(activeCompany.subscription_extension_used_at ?? activeCompany.subscriptionExtensionUsedAt);
          const subscriptionExpiresAt = activeCompany.subscription_expires_at ?? activeCompany.subscriptionExpiresAt;
          const subscriptionExpired = new Date(subscriptionExpiresAt).getTime() <= Date.now();
          return (
            <div className="subscription-alert-actions flex items-center gap-2 shrink-0 ml-auto">
              {subscriptionExpired && (
                <Button
                  size="sm"
                  variant="outline"
                  className="border-amber-300 text-amber-700 hover:bg-amber-100 hover:text-amber-800 whitespace-nowrap"
                  onClick={handleExtendSubscription}
                  disabled={extendingSubscription || extensionUsed}
                >
                  {extendingSubscription
                    ? t('settings.extendingEllipsis', { defaultValue: 'Extending…' })
                    : extensionUsed
                      ? t('settings.extensionUsed', { defaultValue: 'Extended for 3 Days' })
                      : t('settings.extendThreeDays', { defaultValue: 'Extend for 3 Days' })}
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                className="border-red-300 text-red-700 hover:bg-red-100 hover:text-red-800 whitespace-nowrap"
                onClick={handleRequestRenewal}
                disabled={requestingRenewal}
              >
                <Send className="w-3.5 h-3.5 mr-1.5" />
                {requestingRenewal
                    ? t('settings.requestingEllipsis', { defaultValue: 'Requesting…' })
                    : t('settings.requestRenewal', { defaultValue: 'Request Subscription Renewal' })}
              </Button>
            </div>
          );
        })()}
        {isSuperAdmin && (
          <Button
            size="sm"
            variant="outline"
            className="ml-auto border-red-300 text-red-700 hover:bg-red-100 hover:text-red-800 whitespace-nowrap"
            onClick={() => navigate('/settings', { state: { tab: 'clients', highlightCompanyId: activeCompany.id } })}
          >
            {t('settings.manageInSettings', { defaultValue: 'Manage in Settings' })}
          </Button>
        )}
      </div>
    )}

    {/* Nightly automation detail — shown when a SYSTEM_AUTOMATION notification is clicked */}
    {isSuperAdmin && <OpenClientDialog company={openClient} onClose={() => setOpenClient(null)} />}

    <Dialog open={!!autoDetail} onOpenChange={(open) => !open && setAutoDetail(null)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-violet-500" />
            {autoDetail?.title || 'Nightly automation completed'}
          </DialogTitle>
        </DialogHeader>
        {autoDetail?.details?.runAt && (
          <p className="text-xs text-muted-foreground -mt-2">
            Ran {new Date(autoDetail.details.runAt).toLocaleString()}
            {autoDetail.details.month ? ` · Month: ${autoDetail.details.month}` : ''}
          </p>
        )}
        <div className="max-h-96 overflow-y-auto space-y-4 mt-1">
          {(autoDetail?.details?.updates ?? []).map((group, i) => (
            <div key={i}>
              <p className="text-sm font-semibold mb-1.5">{group.label}</p>
              <div className="border border-border rounded-lg divide-y divide-border overflow-hidden">
                {group.items.map((item, j) => (
                  <div key={j} className="flex items-center justify-between px-3 py-1.5 text-sm">
                    <span className="text-foreground">{item.name}</span>
                    {item.amount != null && (
                      <span className="text-muted-foreground font-mono text-xs">NPR {Number(item.amount).toLocaleString()}</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
          {(!autoDetail?.details?.updates || autoDetail.details.updates.length === 0) && (
            <p className="text-sm text-muted-foreground">{autoDetail?.message}</p>
          )}
        </div>
        {autoDetail?.link && (
          <DialogFooter>
            <Button onClick={() => { navigate(autoDetail.link); setAutoDetail(null); }}>
              Go to related page
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
    </>
  );
}
