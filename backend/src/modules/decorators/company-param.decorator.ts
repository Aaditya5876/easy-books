import { SetMetadata } from '@nestjs/common';

// Routes keyed on the company itself (/companies/:id/...) instead of a
// companyId query/body value: names the param that holds the company id, so
// CompanyAccessGuard can require a support session for SUPER_ADMIN there too.
export const COMPANY_PARAM_KEY = 'companyParam';
export const CompanyParam = (name: string) => SetMetadata(COMPANY_PARAM_KEY, name);
