import { Controller, Get, Post, Patch, Body, Param, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { BankGuaranteeServiceImpl } from '../../../../application/services/bank-guarantee.service.impl';
import { Roles } from '../../../../modules/decorators/roles.decorator';
import { ZodValidationPipe } from '../../../../modules/pipes/zod-validation.pipe';
import { ClaimBankGuaranteeSchema, CreateBankGuaranteeSchema, ExtendBankGuaranteeSchema, UpdateBankGuaranteeSchema } from '../../../../../core/validation/finance-records.schema';
import { RequiresModule } from '../../../../modules/decorators/requires-module.decorator';

@ApiTags('Bank Guarantees')
@ApiBearerAuth()
@Roles('ACCOUNTANT', 'ADMIN')
@RequiresModule('FINANCE_ADVANCED') // Standard and up
@Controller('api/v1/bank-guarantees')
export class BankGuaranteeController {
  constructor(private readonly service: BankGuaranteeServiceImpl) {}

  @Get()
  @ApiOperation({ summary: 'Get all bank guarantees' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'direction', required: false, description: 'GIVEN | RECEIVED' })
  findAll(@Query('companyId') companyId: string, @Query('status') status?: string, @Query('direction') direction?: string) {
    return this.service.findAll(companyId, { status, direction });
  }

  @Get('expiring-soon')
  @ApiOperation({ summary: 'Get bank guarantees expiring within N days' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'withinDays', required: false, type: Number })
  findExpiringSoon(@Query('companyId') companyId: string, @Query('withinDays') withinDays?: string) {
    return this.service.findExpiringSoon(companyId, withinDays ? parseInt(withinDays) : 30);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get bank guarantee by id' })
  @ApiQuery({ name: 'companyId', required: true })
  findById(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.findById(id, companyId);
  }

  @Post()
  @ApiOperation({ summary: 'Record a bank guarantee' })
  @ApiQuery({ name: 'companyId', required: true })
  create(@Query('companyId') companyId: string, @Body(new ZodValidationPipe(CreateBankGuaranteeSchema)) body: any) {
    return this.service.create(companyId, body);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Edit details of an active guarantee (not the amount)' })
  @ApiQuery({ name: 'companyId', required: true })
  update(@Param('id') id: string, @Query('companyId') companyId: string, @Body(new ZodValidationPipe(UpdateBankGuaranteeSchema)) body: any) {
    return this.service.update(id, companyId, body);
  }

  @Post(':id/extend')
  @ApiOperation({ summary: 'Extend: new expiry date, optional extra commission' })
  @ApiQuery({ name: 'companyId', required: true })
  extend(@Param('id') id: string, @Query('companyId') companyId: string, @Body(new ZodValidationPipe(ExtendBankGuaranteeSchema)) body: any) {
    return this.service.extend(id, companyId, body);
  }

  @Post(':id/release')
  @ApiOperation({ summary: 'Released by the party: closed, margin back to the bank' })
  @ApiQuery({ name: 'companyId', required: true })
  release(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.close(id, companyId, 'RELEASED');
  }

  @Post(':id/expire')
  @ApiOperation({ summary: 'Expired: closed, margin back to the bank' })
  @ApiQuery({ name: 'companyId', required: true })
  expire(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.close(id, companyId, 'EXPIRED');
  }

  @Post(':id/claim')
  @ApiOperation({ summary: 'Claimed: the money paid out (ours) or received (theirs)' })
  @ApiQuery({ name: 'companyId', required: true })
  claim(@Param('id') id: string, @Query('companyId') companyId: string, @Body(new ZodValidationPipe(ClaimBankGuaranteeSchema)) body: any) {
    return this.service.claim(id, companyId, body);
  }
}
