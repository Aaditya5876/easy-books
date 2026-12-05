import { Controller, Get, Post, Put, Delete, Body, Param, Query, Req, ForbiddenException } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { LedgerAccountServiceImpl } from '../../../../application/services/ledger-account.service.impl';
import { LedgerDetailService } from '../../../../application/services/ledger-detail.service';
import { Roles } from '../../../../modules/decorators/roles.decorator';
import { RequiresModule } from '../../../../modules/decorators/requires-module.decorator';
import { ZodValidationPipe } from '../../../../modules/pipes/zod-validation.pipe';
import { CreateLedgerAccountSchema, UpdateLedgerAccountSchema, CreateLedgerAccountDTO, UpdateLedgerAccountDTO } from '@easy-books/shared';

@ApiTags('Ledger Accounts')
@ApiBearerAuth()
@Roles('ACCOUNTANT', 'ADMIN')
@RequiresModule('FINANCE_LEDGER')
@Controller('api/v1/ledger/accounts')
export class LedgerAccountController {
  constructor(
    private readonly service: LedgerAccountServiceImpl,
    private readonly detail: LedgerDetailService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Get all ledger accounts (hidden excluded)' })
  @ApiQuery({ name: 'companyId', required: true })
  findAll(@Query('companyId') companyId: string) {
    return this.service.findAll(companyId);
  }

  @Get(':id/parties')
  @ApiOperation({ summary: 'Accounts Payable / Receivable by vendor / client (adds up to the account)' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'q', required: false })
  async parties(@Param('id') id: string, @Query('companyId') companyId: string, @Req() req: any, @Query('q') q?: string) {
    await this.service.findOne(id, companyId, req.user?.role);
    return this.detail.parties(companyId, id, q);
  }

  @Get(':id/entries')
  @ApiOperation({ summary: "An account's entries with the party of each line (paged, searchable)" })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  async entries(
    @Param('id') id: string,
    @Query('companyId') companyId: string,
    @Req() req: any,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    await this.service.findOne(id, companyId, req.user?.role);
    return this.detail.entries(companyId, id, { q, page: Number(page) || 1, pageSize: Number(pageSize) || 100 });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a ledger account by id' })
  @ApiQuery({ name: 'companyId', required: true })
  findOne(@Param('id') id: string, @Query('companyId') companyId: string, @Req() req: any) {
    return this.service.findOne(id, companyId, req.user?.role);
  }

  @Post()
  @ApiOperation({ summary: 'Create a ledger account' })
  create(@Body(new ZodValidationPipe(CreateLedgerAccountSchema)) dto: CreateLedgerAccountDTO) {
    return this.service.create(dto);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update a ledger account' })
  @ApiQuery({ name: 'companyId', required: true })
  update(
    @Param('id') id: string,
    @Query('companyId') companyId: string,
    @Body(new ZodValidationPipe(UpdateLedgerAccountSchema)) dto: UpdateLedgerAccountDTO,
  ) {
    return this.service.update(id, companyId, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a ledger account' })
  @ApiQuery({ name: 'companyId', required: true })
  remove(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.remove(id, companyId);
  }

  // ── Hidden account endpoints (ADMIN only) ──────────────────────────────────

  @Post(':id/toggle-hidden')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Hide or unhide a ledger account (ADMIN + password required)' })
  @ApiQuery({ name: 'companyId', required: true })
  async toggleHidden(
    @Param('id') id: string,
    @Query('companyId') companyId: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    onlyCompanyAdmin(req);
    const account = await this.service.toggleHidden(id, companyId, req.user.sub, body?.password);
    Object.assign(body, { accountName: account.accountName, hidden: account.isHidden });
    return account;
  }

  @Post('hidden/search')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Find a hidden ledger account by name (ADMIN + password required)' })
  @ApiQuery({ name: 'companyId', required: true })
  findHidden(
    @Query('companyId') companyId: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    onlyCompanyAdmin(req);
    return this.service.findHiddenByName(body?.accountName, companyId, req.user.sub, body?.password);
  }

  @Delete(':id/hidden')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Permanently delete a hidden ledger account (ADMIN + password required)' })
  @ApiQuery({ name: 'companyId', required: true })
  async removeHidden(
    @Param('id') id: string,
    @Query('companyId') companyId: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    onlyCompanyAdmin(req);
    const account = await this.service.removeHidden(id, companyId, req.user.sub, body?.password);
    Object.assign(body, { accountName: account.accountName });
    return account;
  }
}

// Hidden accounts belong to the company: only its own ADMIN can hide, find or
// delete them — not GeoInfosys support (SUPER_ADMIN passes every role check).
function onlyCompanyAdmin(req: any) {
  if (req.user?.role !== 'ADMIN') throw new ForbiddenException('Only the company admin can do this');
}
