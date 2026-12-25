import { Controller, Get, Post, Put, Delete, Body, Param, Query, Req, ForbiddenException } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { SalesServiceImpl } from '../../../../application/services/sales.service.impl';
import { Roles } from '../../../../modules/decorators/roles.decorator';
import { RequiresModule } from '../../../../modules/decorators/requires-module.decorator';
import { RequiresStaffTag } from '../../../../modules/decorators/requires-staff-tag.decorator';

@ApiTags('Sales')
@ApiBearerAuth()
@Controller('api/v1/sales')
export class SalesController {
  constructor(private readonly service: SalesServiceImpl) {}

  @Get()
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Get all sales orders' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'clientId', required: false })
  findAll(
    @Query('companyId') companyId: string,
    @Query('status') status?: string,
    @Query('clientId') clientId?: string,
  ) {
    return this.service.findAll(companyId, { status, clientId });
  }

  @Get('to-collect')
  @Roles('ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Money clients still owe: overdue and due in the next 7 days (Dashboard)' })
  @ApiQuery({ name: 'companyId', required: true })
  toCollect(@Query('companyId') companyId: string) {
    return this.service.toCollect(companyId);
  }

  // Reprint a saved bill (customer's copy) — anyone who can see sales.
  @Get(':id/print')
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'A saved bill with the company letterhead and print design' })
  @ApiQuery({ name: 'companyId', required: true })
  printable(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.printable(id, companyId);
  }

  // Count a print: { printCount } — 1 = the original, more = numbered copies.
  @Post(':id/printed')
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Count one print of a saved bill (first = original, later = numbered copies)' })
  @ApiQuery({ name: 'companyId', required: true })
  markPrinted(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.markPrinted(id, companyId);
  }

  // Email a saved bill to the customer — anyone who can make sales.
  @Post(':id/email')
  @RequiresModule('FEATURE_EMAIL_PDF')
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Email a saved bill to the customer ({ to, note?, pdf? }; pdf: base64 of the printed bill)' })
  @ApiQuery({ name: 'companyId', required: true })
  emailInvoice(@Param('id') id: string, @Query('companyId') companyId: string, @Body() body: { to?: string; note?: string; pdf?: string }) {
    return this.service.emailInvoice(id, companyId, body);
  }

  @Get(':id')
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Get a sales order by id' })
  @ApiQuery({ name: 'companyId', required: true })
  findOne(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.findOne(id, companyId);
  }

  // STAFF only with the SALES ("Sales / Counter") tag — editing/deleting stays
  // ACCOUNTANT/ADMIN.
  @Post()
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
  @RequiresStaffTag('SALES')
  @ApiOperation({ summary: 'Create a sales order (auto-generates invoice number, deducts stock, posts to ledger)' })
  create(@Body() body: any, @Req() req: any) {
    // Workflow jobs are created by ADMIN/ACCOUNTANT (POST /tasks); a cashier
    // may link an existing job but not create one through a sale.
    if (body?.createJob && req.user?.role === 'STAFF') throw new ForbiddenException('Only an admin or accountant can create a workflow job');
    return this.service.create(body);
  }

  @Post(':id/payment')
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
  @RequiresStaffTag('SALES')
  @ApiOperation({ summary: 'Record a payment against a sales order' })
  @ApiQuery({ name: 'companyId', required: true })
  recordPayment(@Param('id') salesOrderId: string, @Query('companyId') companyId: string, @Body() body: any) {
    return this.service.recordPayment({ ...body, companyId, salesOrderId });
  }

  @Put(':id')
  @Roles('ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Update a sales order (only if not completed)' })
  @ApiQuery({ name: 'companyId', required: true })
  update(@Param('id') id: string, @Query('companyId') companyId: string, @Body() body: any) {
    return this.service.update(id, companyId, body);
  }

  @Post(':id/cancel')
  @Roles('ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Cancel an unpaid sales bill: kept on record as CANCELLED (reason required), stock back, ledger reversed today' })
  @ApiQuery({ name: 'companyId', required: true })
  cancel(@Param('id') id: string, @Query('companyId') companyId: string, @Body('reason') reason: unknown, @Req() req: any) {
    return this.service.cancel(id, companyId, reason, req.user?.sub);
  }

  // Kept so an old client gets a clear answer: bills are cancelled, not deleted (VAT Act s.29).
  @Delete(':id')
  @Roles('ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Refused — issued bills are cancelled (POST /:id/cancel), never deleted' })
  @ApiQuery({ name: 'companyId', required: true })
  remove(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.remove(id, companyId);
  }
}
