import { Controller, Get, Post, Patch, Body, Param, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { CreateCreditNoteSchema, CreateCreditNoteDTO } from '@easy-books/shared';
import { ZodValidationPipe } from '../../../../modules/pipes/zod-validation.pipe';
import { BillReturnService } from '../../../../application/services/bill-return.service';
import { RequiresModule } from '../../../../modules/decorators/requires-module.decorator';
import { Roles } from '../../../../modules/decorators/roles.decorator';

// Credit notes: a customer returns goods or was overcharged on a sale.
@ApiTags('Credit Notes')
@ApiBearerAuth()
@Roles('ACCOUNTANT', 'ADMIN')
@Controller('api/v1/credit-notes')
export class CreditNoteController {
  constructor(private readonly service: BillReturnService) {}

  @Get()
  @ApiOperation({ summary: 'List credit notes (optionally for one bill)' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'salesOrderId', required: false })
  findAll(@Query('companyId') companyId: string, @Query('salesOrderId') orderId?: string) {
    return this.service.list('CREDIT', companyId, orderId || undefined);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a credit note' })
  @ApiQuery({ name: 'companyId', required: true })
  findById(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.findById('CREDIT', companyId, id);
  }

  @Post()
  @RequiresModule('FEATURE_RETURNS')
  @ApiOperation({ summary: 'Create a credit note against a sale (lines returned, or an amount before VAT)' })
  @ApiQuery({ name: 'companyId', required: true })
  create(@Query('companyId') companyId: string, @Body(new ZodValidationPipe(CreateCreditNoteSchema)) body: CreateCreditNoteDTO) {
    const { salesOrderId, ...rest } = body;
    return this.service.create('CREDIT', companyId, { orderId: salesOrderId, ...rest });
  }

  @Patch(':id/cancel')
  @RequiresModule('FEATURE_RETURNS')
  @ApiOperation({ summary: 'Cancel a credit note: ledger, stock and the bill go back' })
  @ApiQuery({ name: 'companyId', required: true })
  cancel(@Param('id') id: string, @Query('companyId') companyId: string, @Body('reason') reason: unknown) {
    return this.service.cancel('CREDIT', companyId, id, reason);
  }
}
