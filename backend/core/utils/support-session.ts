import { ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../db/psql/prisma.client';

// Client data is private to the client. GeoInfosys's SUPER_ADMIN opens it
// only inside a support session:
// - GRANTED: the company's ADMIN turned support access on (VIEW or FULL);
//   the session lasts up to 4 hours and never past that permission, and
//   ends at once if the permission is turned off or runs out.
// - EMERGENCY: no permission needed, 2 hours, always FULL, the client is told.
export const SUPPORT_SESSION_HOURS = 4;
export const EMERGENCY_SESSION_HOURS = 2;
export const ONBOARDING_ACCESS_DAYS = 7;
export const SUPPORT_LEVELS = ['VIEW', 'FULL'] as const;
export type SupportLevel = (typeof SUPPORT_LEVELS)[number];

export type ActiveSupportSession = {
  id: string; companyId: string; kind: string; level: string; reason: string; expiresAt: Date;
};

// Is the client's permission on right now?
export function accessIsOn(c: { supportAccess: string; supportAccessUntil: Date | null } | null | undefined, now = new Date()) {
  if (!c || !SUPPORT_LEVELS.includes(c.supportAccess as SupportLevel)) return false;
  return !c.supportAccessUntil || c.supportAccessUntil.getTime() > now.getTime();
}

// The user's open session in this company, or null. A GRANTED session also
// needs the client's permission to still be on.
export async function activeSupportSession(prisma: PrismaService, userId: string, companyId: string): Promise<ActiveSupportSession | null> {
  const now = new Date();
  const session = await prisma.supportSession.findFirst({
    where: { userId, companyId, endedAt: null, expiresAt: { gt: now } },
    orderBy: { startedAt: 'desc' },
    select: { id: true, companyId: true, kind: true, level: true, reason: true, expiresAt: true },
  });
  if (!session) return null;
  if (session.kind === 'GRANTED') {
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { supportAccess: true, supportAccessUntil: true } });
    if (!accessIsOn(company, now)) return null;
  }
  return session;
}

export const supportSessionRequired = () => new ForbiddenException({
  statusCode: 403,
  error: 'Forbidden',
  code: 'SUPPORT_SESSION_REQUIRED',
  message: 'Client data is private to the client. Open this company in support mode first: the client must allow support access, or use emergency access.',
});

export const supportViewOnly = () => new ForbiddenException({
  statusCode: 403,
  error: 'Forbidden',
  code: 'SUPPORT_VIEW_ONLY',
  message: 'Support access is view only: the client allowed viewing, not changes.',
});

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
export const isReadMethod = (method: string) => READ_METHODS.has(String(method).toUpperCase());
