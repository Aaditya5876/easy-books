import { SetMetadata } from '@nestjs/common';

// A company route GeoInfosys's SUPER_ADMIN may use on any client WITHOUT a
// support session, because it is platform work, not the client's records
// (e.g. resetting a client login's password for account recovery). Routes
// whose @Roles() names SUPER_ADMIN are platform routes already. Every other
// company route needs a support session — see core/utils/support-session.ts.
export const PLATFORM_ACCESS_KEY = 'platformAccess';
export const PlatformAccess = () => SetMetadata(PLATFORM_ACCESS_KEY, true);
