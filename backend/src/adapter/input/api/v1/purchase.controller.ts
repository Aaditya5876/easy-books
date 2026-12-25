import { Controller, Get, Post, Put, Delete, Body, Param, Query, Req } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { PurchaseServiceImpl } from '../../../../application/services/purchase.service.impl';
import { Roles } from '../../../../modules/decorators/roles.decorator';

@ApiTags('Purchases')
@ApiBearerAuth()
@Controller('api/v1/purchases')
export class PurchaseController {
  constructor(private readonly service: PurchaseServiceImpl) {}

  @Get()
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Get all purchase orders' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'vendorId', required: false })
  findAll(
    @Query('companyId') companyId: string,
    @Query('status') status?: string,
    @Query('vendorId') vendorId?: string,
  ) {
    return this.service.findAll(companyId, { status, vendorId });
  }

  @Get('to-pay')
  @Roles('ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Bills still to pay: overdue and due in the next 7 days (Dashboard)' })
  @ApiQuery({ name: 'companyId', required: true })
  toPay(@Query('companyId') companyId: string) {
    return this.service.toPay(companyId);
  }

  @Get('vat-credit-at-risk')
  @Roles('ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Unpaid VAT bills near their 180-day VAT claim deadline, and credit lost this fiscal year' })
  @ApiQuery({ name: 'companyId', required: true })
  vatCreditAtRisk(@Query('companyId') companyId: string) {
    return this.service.vatCreditAtRisk(companyId);
  }

  @Get(':id')
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Get a purchase order by id' })
  @ApiQuery({ name: 'companyId', required: true })
  findOne(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.findOne(id, companyId);
  }

  @Post()
  @Roles('ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Create a purchase order (auto-generates number, increases stock, posts to ledger)' })
  create(@Body() body: any) {
    return this.service.create(body);
  }

  @Post(':id/payment')
  @Roles('ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Record a payment against a purchase order' })
  @ApiQuery({ name: 'companyId', required: true })
  recordPayment(@Param('id') purchaseOrderId: string, @Query('companyId') companyId: string, @Body() body: any) {
    return this.service.recordPayment({ ...body, companyId, purchaseOrderId });
  }

  @Put(':id')
  @Roles('ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Update a purchase order (only if not completed)' })
  @ApiQuery({ name: 'companyId', required: true })
  update(@Param('id') id: string, @Query('companyId') companyId: string, @Body() body: any) {
    return this.service.update(id, companyId, body);
  }

  @Post(':id/cancel')
  @Roles('ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Cancel an unpaid purchase bill: kept on record as CANCELLED (reason required), stock out, ledger reversed today' })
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
