import { CompanyParam } from '../../../../modules/decorators/company-param.decorator';
import { NoCompanyScope } from '../../../../modules/decorators/no-company-scope.decorator';
import { UpdatePayrollSettingsSchema, UpdatePayrollSettingsDTO, UnitListSchema, UNIT_PRESETS, ItemFieldListSchema, RequestRenewalSchema } from '@easy-books/shared';
import { ZodValidationPipe } from '../../../../modules/pipes/zod-validation.pipe';
import { Controller, Get, Post, Put, Patch, Delete, Body, Param, Req } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { CompanyServiceImpl } from '../../../../application/services/company.service.impl';
import { Roles } from '../../../../modules/decorators/roles.decorator';

@ApiTags('Companies')
@ApiBearerAuth()
@NoCompanyScope()
// /:id is the company: SUPER_ADMIN needs a support session for it.
@CompanyParam('id')
@Controller('api/v1/companies')
export class CompanyController {
  constructor(private readonly service: CompanyServiceImpl) {}

  @Get()
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN', 'TEACHER')
  @ApiOperation({ summary: 'Get all companies for current user' })
  findAll(@Req() req: any) {
    return this.service.findAll(req.user.sub);
  }

  @Get('user-companies')
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN', 'TEACHER')
  @ApiOperation({ summary: 'Get user companies with default flag' })
  getUserCompanies(@Req() req: any) {
    return this.service.getUserCompanies(req.user.sub);
  }

  @Get('default')
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN', 'TEACHER')
  @ApiOperation({ summary: 'Get default company for current user' })
  getDefaultCompany(@Req() req: any) {
    return this.service.getDefaultCompany(req.user.sub);
  }

  // SUPER_ADMIN only — every company on the platform, not just ones this
  // account happens to be linked to (unlike findAll above). Must stay ahead
  // of the ':id' route below so 'all' isn't swallowed as a company id.
  @Get('all')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'Get every company across the platform (SUPER_ADMIN client directory)' })
  findAllForSuperAdmin() {
    return this.service.findAllForSuperAdmin();
  }

  // Before ':id' so the literal segment isn't read as a company id.
  @Get('unit-presets')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'Default unit list per business type (for the create-client form)' })
  unitPresets() {
    return UNIT_PRESETS;
  }

  @Get(':id/units')
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: "The company's unit list (its own, or its business type's defaults)" })
  getUnits(@Param('id') id: string, @Req() req: any) {
    return this.service.getUnits(id, req.user.sub, req.user.role);
  }

  @Put(':id/units')
  @Roles('ADMIN')
  @ApiOperation({ summary: "Replace the company's unit list" })
  setUnits(@Param('id') id: string, @Body(new ZodValidationPipe(UnitListSchema)) body: { units: string[] }, @Req() req: any) {
    return this.service.setUnits(id, body.units, req.user.sub, req.user.role);
  }

  // How printed invoices / quotations look — everyone who prints reads it; the admin designs it.
  @Get(':id/print-design')
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN', 'TEACHER')
  @ApiOperation({ summary: "The company's print design for invoices and quotations" })
  getPrintDesign(@Param('id') id: string, @Req() req: any) {
    return this.service.getPrintDesign(id, req.user.sub, req.user.role);
  }

  @Put(':id/print-design')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Save the print design (colour, notes, terms, bank details, signature)' })
  setPrintDesign(@Param('id') id: string, @Body() body: unknown, @Req() req: any) {
    return this.service.setPrintDesign(id, body, req.user.sub, req.user.role);
  }

  @Get(':id/item-fields')
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: "The company's custom item fields (Size, Colour…)" })
  getItemFields(@Param('id') id: string, @Req() req: any) {
    return this.service.getItemFields(id, req.user.sub, req.user.role);
  }

  @Put(':id/item-fields')
  @Roles('ADMIN')
  @ApiOperation({ summary: "Replace the company's custom item fields" })
  setItemFields(@Param('id') id: string, @Body(new ZodValidationPipe(ItemFieldListSchema)) body: { fields: any[] }, @Req() req: any) {
    return this.service.setItemFields(id, body.fields, req.user.sub, req.user.role);
  }

  @Get(':id')
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN', 'TEACHER')
  @ApiOperation({ summary: 'Get a company by id' })
  findOne(@Param('id') id: string, @Req() req: any) {
    return this.service.findOne(id, req.user.sub, req.user.role);
  }

  @Post()
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Create a company' })
  create(@Body() body: any, @Req() req: any) {
    return this.service.create(body, req.user.sub);
  }

  @Put(':id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Update a company' })
  update(@Param('id') id: string, @Body() body: any, @Req() req: any) {
    return this.service.update(id, body, req.user.sub, req.user.role);
  }

  // SUPER_ADMIN only — @Roles('SUPER_ADMIN') here means literally that: a
  // regular company ADMIN does not satisfy this list (unlike most @Roles()
  // checks, SUPER_ADMIN is not a superset of ADMIN in RolesGuard — it's a
  // separate bypass — so this is the one place that distinction matters).
  @Patch(':id/package')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: "Set a company's package (Base/Standard/Premium) by enabled module keys" })
  updatePackage(@Param('id') id: string, @Body('enabledModules') enabledModules: string[]) {
    return this.service.updatePackage(id, enabledModules);
  }

  // SUPER_ADMIN only — a client's own company ADMIN can no longer suspend or
  // delete their own company (previously @Roles('ADMIN') on both).
  @Patch(':id/active')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: "Suspend or restore a client company (blocks their users' login while inactive)" })
  setActive(@Param('id') id: string, @Body('isActive') isActive: boolean) {
    return this.service.setActive(id, isActive);
  }

  @Patch(':id/subscription')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: "Set or clear a client company's automatic subscription expiry (blocks access once past, independent of isActive)" })
  setSubscriptionExpiry(@Param('id') id: string, @Body('expiresAt') expiresAt: string | null) {
    return this.service.setSubscriptionExpiry(id, expiresAt ? new Date(expiresAt) : null);
  }

  @Delete(':id')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'Delete a company' })
  remove(@Param('id') id: string, @Req() req: any) {
    return this.service.remove(id, req.user.sub, req.user.role);
  }

  // ADMIN only — the "Request Renewal" button shown once a company loses
  // access. Deliberately reachable even while suspended: uses "id", not
  // "companyId", so CompanyAccessGuard never sees it.
  @Post(':id/request-renewal')
  @Roles('ADMIN')
  @ApiOperation({ summary: "Notify every SUPER_ADMIN that this company's admin wants their subscription renewed" })
  requestRenewal(@Param('id') id: string, @Body(new ZodValidationPipe(RequestRenewalSchema)) body: { period?: any; planTier?: any; password?: string } | undefined, @Req() req: any) {
    return this.service.requestRenewal(id, req.user.sub, req.user.role, body ?? {});
  }

  // ADMIN only — one three-day grace period after subscription expiry.
  // Deliberately reachable while suspended so the locked-out ADMIN can claim it.
  @Post(':id/extend-subscription')
  @Roles('ADMIN')
  @ApiOperation({ summary: "Use this company's one-time three-day subscription extension" })
  extendSubscription(@Param('id') id: string, @Req() req: any) {
    return this.service.extendSubscription(id, req.user.sub, req.user.role);
  }

  // ─── Payroll Settings ────────────────────────────────────────────────────────

  @Get(':id/payroll-settings')
  @Roles('ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Get payroll settings for a company' })
  getPayrollSettings(@Param('id') id: string, @Req() req: any) {
    return this.service.getPayrollSettings(id, req.user.sub, req.user.role);
  }

  @Patch(':id/payroll-settings')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Create or update payroll settings (SSF %, PIT, Dashain bonus)' })
  upsertPayrollSettings(@Param('id') id: string, @Body(new ZodValidationPipe(UpdatePayrollSettingsSchema)) body: UpdatePayrollSettingsDTO, @Req() req: any) {
    return this.service.upsertPayrollSettings(id, req.user.sub, req.user.role, body);
  }
}
