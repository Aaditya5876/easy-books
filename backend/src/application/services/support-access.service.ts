import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { NotificationServiceImpl } from './notification.service.impl';
import { MailService } from './mail.service';
import {
  accessIsOn, activeSupportSession, EMERGENCY_SESSION_HOURS, SUPPORT_LEVELS, SUPPORT_SESSION_HOURS, SupportLevel,
} from '../../../core/utils/support-session';

// Client data is private (see core/utils/support-session.ts). The client's
// ADMIN turns GeoInfosys support access on or off; GeoInfosys staff open a
// support session with a reason; the client is told and sees the history.

const ACCESS_VALUES = ['OFF', ...SUPPORT_LEVELS] as const;
const DURATIONS: Record<string, number | null> = { '24h': 24 * 3600e3, '7d': 7 * 86400e3, untilOff: null };
const MIN_REASON = 10;
const MAX_REASON = 500;

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
// Nepal time, e.g. "2026-12-20 15:30"
const nepalTime = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    .format(d).replace(',', '');
const levelText = (level: string) => (level === 'FULL' ? 'view and fix' : 'view only');

type Caller = { sub: string; role: string };

@Injectable()
export class SupportAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationServiceImpl,
    private readonly mail: MailService,
  ) {}

  // What the client allowed right now (an expired permission reads as OFF).
  async getAccess(companyId: string) {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId }, select: { supportAccess: true, supportAccessUntil: true },
    });
    if (!company) throw new NotFoundException('Company not found');
    const on = accessIsOn(company);
    const active = await this.prisma.supportSession.findMany({
      where: { companyId, endedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, userName: true, reason: true, kind: true, level: true, startedAt: true, expiresAt: true },
      orderBy: { startedAt: 'desc' },
    });
    return {
      access: on ? company.supportAccess : 'OFF',
      until: on ? company.supportAccessUntil : null,
      // A GRANTED session only counts while the permission is on.
      activeSessions: active.filter((s) => s.kind === 'EMERGENCY' || on),
    };
  }

  // The client's ADMIN only — never GeoInfosys, even inside a session.
  async setAccess(companyId: string, caller: Caller, body: { access?: unknown; duration?: unknown }) {
    if (caller.role === 'SUPER_ADMIN') throw new ForbiddenException('Only the client can change support access');
    const access = String(body?.access ?? '');
    if (!(ACCESS_VALUES as readonly string[]).includes(access)) throw new BadRequestException('Choose Off, View only or View and fix');
    let until: Date | null = null;
    if (access !== 'OFF') {
      const duration = String(body?.duration ?? '');
      if (!(duration in DURATIONS)) throw new BadRequestException('Choose 24 hours, 7 days or until turned off');
      const ms = DURATIONS[duration];
      until = ms == null ? null : new Date(Date.now() + ms);
    }
    const [user, company] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: caller.sub }, select: { name: true } }),
      this.prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }),
    ]);
    if (!company) throw new NotFoundException('Company not found');
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.company.update({ where: { id: companyId }, data: { supportAccess: access, supportAccessUntil: until } });
      await tx.supportAccessChange.create({
        data: { companyId, byUserId: caller.sub, byName: user?.name ?? 'Admin', access, until },
      });
      const open = { companyId, kind: 'GRANTED', endedAt: null, expiresAt: { gt: now } };
      if (access === 'OFF') {
        // Off means off: open sessions end now.
        await tx.supportSession.updateMany({ where: open, data: { endedAt: now } });
      } else {
        // Open sessions follow the new permission: its level, and never past it.
        await tx.supportSession.updateMany({ where: open, data: { level: access } });
        if (until) await tx.supportSession.updateMany({ where: { ...open, expiresAt: { gt: until } }, data: { expiresAt: until } });
      }
    });
    await this.notifications.notifySuperAdmins(companyId, {
      type: 'SUPPORT_ACCESS',
      title: access === 'OFF' ? 'Support access turned off' : 'Support access allowed',
      message: access === 'OFF'
        ? `${company.name} turned GeoInfosys support access off.`
        : `${company.name} allowed ${levelText(access)} support access ${until ? `until ${nepalTime(until)}` : 'until they turn it off'}.`,
      link: '/settings',
      referenceType: 'COMPANY',
      referenceId: companyId,
    }).catch(() => {});
    return this.getAccess(companyId);
  }

  // GeoInfosys opens a client's data: with permission, or as an emergency.
  async startSession(caller: Caller, body: { companyId?: unknown; reason?: unknown; emergency?: unknown; confirmName?: unknown }) {
    const companyId = String(body?.companyId ?? '');
    const reason = String(body?.reason ?? '').trim();
    if (reason.length < MIN_REASON) throw new BadRequestException(`Write the reason (at least ${MIN_REASON} characters) — the client will see it`);
    if (reason.length > MAX_REASON) throw new BadRequestException(`Keep the reason under ${MAX_REASON} characters`);
    const company = await this.prisma.company.findUnique({
      where: { id: companyId }, select: { id: true, name: true, supportAccess: true, supportAccessUntil: true },
    });
    if (!company) throw new NotFoundException('Company not found');
    const emergency = body?.emergency === true;
    const now = Date.now();
    let level: SupportLevel;
    let expiresAt: Date;
    if (emergency) {
      const typed = String(body?.confirmName ?? '').trim().toLowerCase();
      if (typed !== company.name.trim().toLowerCase()) {
        throw new BadRequestException('Type the company name exactly to confirm emergency access');
      }
      level = 'FULL';
      expiresAt = new Date(now + EMERGENCY_SESSION_HOURS * 3600e3);
    } else {
      if (!accessIsOn(company)) {
        throw new ForbiddenException('This client has not allowed support access. Ask them to allow it in Settings → Security, or use emergency access.');
      }
      level = company.supportAccess as SupportLevel;
      const cap = now + SUPPORT_SESSION_HOURS * 3600e3;
      expiresAt = new Date(company.supportAccessUntil ? Math.min(cap, company.supportAccessUntil.getTime()) : cap);
    }
    const staff = await this.prisma.user.findUnique({ where: { id: caller.sub }, select: { name: true, email: true } });
    const session = await this.prisma.$transaction(async (tx) => {
      // One open session per person per client: a new reason starts a new one.
      await tx.supportSession.updateMany({
        where: { userId: caller.sub, companyId, endedAt: null, expiresAt: { gt: new Date(now) } },
        data: { endedAt: new Date(now) },
      });
      return tx.supportSession.create({
        data: {
          companyId, userId: caller.sub, userName: staff?.name ?? 'GeoInfosys', userEmail: staff?.email ?? '',
          reason, kind: emergency ? 'EMERGENCY' : 'GRANTED', level, expiresAt,
        },
      });
    });
    await this.tellClient(company, session);
    return { ...session, companyName: company.name };
  }

  // GeoInfosys asks the client to allow access. Gives no access by itself:
  // the client's admins get a notification and an email with the reason.
  async requestAccess(caller: Caller, body: { companyId?: unknown; reason?: unknown }) {
    const companyId = String(body?.companyId ?? '');
    const reason = String(body?.reason ?? '').trim();
    if (reason.length < MIN_REASON) throw new BadRequestException(`Write the reason (at least ${MIN_REASON} characters) — the client will see it`);
    if (reason.length > MAX_REASON) throw new BadRequestException(`Keep the reason under ${MAX_REASON} characters`);
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true } });
    if (!company) throw new NotFoundException('Company not found');
    const staff = await this.prisma.user.findUnique({ where: { id: caller.sub }, select: { name: true } });
    const who = staff?.name ?? 'GeoInfosys';
    const title = 'GeoInfosys support asks for access';
    await this.notifications.notifyRole(company.id, ['ADMIN'], {
      type: 'SUPPORT_ACCESS', title,
      message: `${who} (GeoInfosys support) asks to open ${company.name}. Reason: ${reason}. To allow it, go to Settings → Security.`,
      link: '/settings?tab=security',
    }).catch(() => {});
    const admins = await this.prisma.userCompany.findMany({
      where: { companyId: company.id, user: { role: 'ADMIN', isActive: true } },
      select: { user: { select: { email: true, name: true } } },
    });
    let emailed = 0;
    for (const { user } of admins) {
      const html = `<!DOCTYPE html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#222;max-width:600px;margin:24px auto">
<h2 style="margin:0 0 12px">${esc(title)}</h2>
<p>Namaste ${esc(user.name)},</p>
<p><b>${esc(who)}</b> from GeoInfosys support would like to open <b>${esc(company.name)}</b> in OneBook.</p>
<p><b>Reason:</b> ${esc(reason)}</p>
<p>Nothing is opened yet. If you agree, go to <b>Settings → Security</b>, choose <b>View only</b> or <b>View and fix</b> and for how long. You can turn it off at any time, and every page they open is recorded there.</p>
<p style="color:#777;font-size:12px">If you did not expect this, ignore it or call GeoInfosys.</p>
</body></html>`;
      if (await this.mail.sendSupportNotice(user.email, `GeoInfosys support asks to open ${company.name}`, html)) emailed++;
    }
    return { asked: admins.length, emailed };
  }

  // The client's admins: an in-app notification and an email.
  private async tellClient(company: { id: string; name: string }, s: { userName: string; reason: string; kind: string; level: string; expiresAt: Date }) {
    const emergency = s.kind === 'EMERGENCY';
    const title = emergency ? 'Emergency access by GeoInfosys' : 'GeoInfosys support opened your data';
    const message = `${s.userName} (GeoInfosys support) opened ${company.name}, ${levelText(s.level)}, until ${nepalTime(s.expiresAt)}. Reason: ${s.reason}`;
    await this.notifications.notifyRole(company.id, ['ADMIN'], {
      type: 'SUPPORT_ACCESS', title, message, link: '/settings?tab=security',
    }).catch(() => {});
    const admins = await this.prisma.userCompany.findMany({
      where: { companyId: company.id, user: { role: 'ADMIN', isActive: true } },
      select: { user: { select: { email: true, name: true } } },
    });
    const subject = emergency
      ? `Emergency access to ${company.name} by GeoInfosys support`
      : `GeoInfosys support opened ${company.name}`;
    for (const { user } of admins) {
      const html = `<!DOCTYPE html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#222;max-width:600px;margin:24px auto">
<h2 style="margin:0 0 12px">${esc(title)}</h2>
<p>Namaste ${esc(user.name)},</p>
<p><b>${esc(s.userName)}</b> from GeoInfosys support opened <b>${esc(company.name)}</b> in OneBook.</p>
<table style="font-size:14px;border-collapse:collapse">
<tr><td style="padding:4px 12px 4px 0;color:#555">Reason</td><td>${esc(s.reason)}</td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#555">Access</td><td>${esc(levelText(s.level))}${emergency ? ' (emergency — without your permission)' : ''}</td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#555">Ends</td><td>${esc(nepalTime(s.expiresAt))} (Nepal time)</td></tr>
</table>
<p>Every page they open is recorded. See it in <b>Settings → Security</b>, where you can also turn support access off.</p>
<p style="color:#777;font-size:12px">If you did not expect this, reply to this email or call GeoInfosys.</p>
</body></html>`;
      await this.mail.sendSupportNotice(user.email, subject, html);
    }
  }

  // For the support-mode banner: this person's open session in the company.
  async current(caller: Caller, companyId: string) {
    const s = await activeSupportSession(this.prisma, caller.sub, companyId);
    if (!s) return null;
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { name: true } });
    return { ...s, companyName: company?.name ?? '' };
  }

  async end(caller: Caller, id: string) {
    const ended = await this.prisma.supportSession.updateMany({
      where: { id, userId: caller.sub, endedAt: null },
      data: { endedAt: new Date() },
    });
    if (ended.count === 0) throw new NotFoundException('No open support session');
    return { ended: true };
  }

  // Settings → Security: every session, with what was viewed and changed,
  // and every change to the permission.
  async history(companyId: string) {
    const [sessions, changes] = await Promise.all([
      this.prisma.supportSession.findMany({ where: { companyId }, orderBy: { startedAt: 'desc' }, take: 200 }),
      this.prisma.supportAccessChange.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, take: 100 }),
    ]);
    const counts = sessions.length
      ? await this.prisma.auditLog.groupBy({
        by: ['supportSessionId', 'action'],
        where: { supportSessionId: { in: sessions.map((s) => s.id) } },
        _count: { _all: true },
      })
      : [];
    const count = (id: string, pick: (action: string) => boolean) =>
      counts.filter((c) => c.supportSessionId === id && pick(c.action)).reduce((n, c) => n + c._count._all, 0);
    const now = Date.now();
    return {
      sessions: sessions.map((s) => ({
        id: s.id, userName: s.userName, userEmail: s.userEmail, reason: s.reason, kind: s.kind, level: s.level,
        startedAt: s.startedAt, expiresAt: s.expiresAt, endedAt: s.endedAt,
        open: !s.endedAt && s.expiresAt.getTime() > now,
        pagesViewed: count(s.id, (a) => a === 'VIEW'),
        changesMade: count(s.id, (a) => a !== 'VIEW'),
      })),
      changes,
    };
  }

  // Each request made in one session, oldest first.
  async activity(companyId: string, sessionId: string) {
    const session = await this.prisma.supportSession.findFirst({ where: { id: sessionId, companyId }, select: { id: true } });
    if (!session) throw new NotFoundException('Support session not found');
    return this.prisma.auditLog.findMany({
      where: { supportSessionId: sessionId },
      orderBy: { createdAt: 'asc' },
      select: { id: true, createdAt: true, action: true, module: true, method: true, path: true, entityId: true },
      take: 2000,
    });
  }
}
