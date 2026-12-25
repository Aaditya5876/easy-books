import { Controller, Get, Post, Patch, Body, Param, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { CreateDebitNoteSchema, CreateDebitNoteDTO } from '@easy-books/shared';
import { ZodValidationPipe } from '../../../../modules/pipes/zod-validation.pipe';
import { BillReturnService } from '../../../../application/services/bill-return.service';
import { RequiresModule } from '../../../../modules/decorators/requires-module.decorator';
import { Roles } from '../../../../modules/decorators/roles.decorator';

// Debit notes: JBL returns goods to a vendor or was overcharged on a purchase.
@ApiTags('Debit Notes')
@ApiBearerAuth()
@Roles('ACCOUNTANT', 'ADMIN')
@Controller('api/v1/debit-notes')
export class DebitNoteController {
  constructor(private readonly service: BillReturnService) {}

  @Get()
  @ApiOperation({ summary: 'List debit notes (optionally for one bill)' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'purchaseOrderId', required: false })
  findAll(@Query('companyId') companyId: string, @Query('purchaseOrderId') orderId?: string) {
    return this.service.list('DEBIT', companyId, orderId || undefined);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a debit note' })
  @ApiQuery({ name: 'companyId', required: true })
  findById(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.findById('DEBIT', companyId, id);
  }

  @Post()
  @RequiresModule('FEATURE_RETURNS')
  @ApiOperation({ summary: 'Create a debit note against a purchase (lines returned, or an amount before VAT)' })
  @ApiQuery({ name: 'companyId', required: true })
  create(@Query('companyId') companyId: string, @Body(new ZodValidationPipe(CreateDebitNoteSchema)) body: CreateDebitNoteDTO) {
    const { purchaseOrderId, ...rest } = body;
    return this.service.create('DEBIT', companyId, { orderId: purchaseOrderId, ...rest });
  }

  @Patch(':id/cancel')
  @RequiresModule('FEATURE_RETURNS')
  @ApiOperation({ summary: 'Cancel a debit note: ledger, stock and the bill go back' })
  @ApiQuery({ name: 'companyId', required: true })
  cancel(@Param('id') id: string, @Query('companyId') companyId: string, @Body('reason') reason: unknown) {
    return this.service.cancel('DEBIT', companyId, id, reason);
  }
}
