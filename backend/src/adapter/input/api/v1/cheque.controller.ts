import { Controller, Get, Post, Patch, Body, Param, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { ChequeServiceImpl } from '../../../../application/services/cheque.service.impl';
import { Roles } from '../../../../modules/decorators/roles.decorator';
import { RequiresModule } from '../../../../modules/decorators/requires-module.decorator';

@ApiTags('Cheques')
@ApiBearerAuth()
@Roles('ACCOUNTANT', 'ADMIN')
@RequiresModule('FINANCE_TRANSACTIONS')
@Controller('api/v1/cheques')
export class ChequeController {
  constructor(private readonly service: ChequeServiceImpl) {}

  @Get()
  @ApiOperation({ summary: 'Get all cheques' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'isReceivable', required: false, type: Boolean })
  @ApiQuery({ name: 'bankAccountId', required: false })
  findAll(
    @Query('companyId') companyId: string,
    @Query('status') status?: string,
    @Query('isReceivable') isReceivable?: string,
    @Query('bankAccountId') bankAccountId?: string,
  ) {
    return this.service.findAll(companyId, {
      status,
      isReceivable: isReceivable !== undefined ? isReceivable === 'true' : undefined,
      bankAccountId: bankAccountId || undefined,
    });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get cheque by id' })
  @ApiQuery({ name: 'companyId', required: true })
  findById(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.findById(id, companyId);
  }

  // Cheques are made by paying a bill (or a Transaction) by cheque; this answers with how.
  @Post()
  @ApiOperation({ summary: 'Not used: cheques come from bill payments and transactions' })
  create() {
    return this.service.create();
  }

  // A photo of the cheque: replaces the old one ([] removes it); filed in Memo → Supporting Documents.
  @Patch(':id/attachments')
  @ApiOperation({ summary: 'Attach a photo of the cheque' })
  @ApiQuery({ name: 'companyId', required: true })
  setAttachments(@Param('id') id: string, @Query('companyId') companyId: string, @Body() body: { attachments?: unknown }) {
    return this.service.setAttachments(id, companyId, body?.attachments);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Update cheque status (deposit, clear, bounce, cancel)' })
  @ApiQuery({ name: 'companyId', required: true })
  updateStatus(
    @Param('id') id: string,
    @Query('companyId') companyId: string,
    @Body() body: { status: string; notes?: string; bankAccountId?: string },
  ) {
    return this.service.updateStatus(id, companyId, body?.status, { notes: body?.notes, bankAccountId: body?.bankAccountId });
  }
}
