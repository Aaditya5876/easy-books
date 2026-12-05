import { Controller, Get, Post, Patch, Delete, Body, Param, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { FixedAssetServiceImpl } from '../../../../application/services/fixed-asset.service.impl';
import { Roles } from '../../../../modules/decorators/roles.decorator';
import { ZodValidationPipe } from '../../../../modules/pipes/zod-validation.pipe';
import {
  CreateFixedAssetSchema, DisposeFixedAssetSchema, RunDepreciationSchema, UpdateFixedAssetSchema,
} from '../../../../../core/validation/finance-records.schema';
import { RequiresModule } from '../../../../modules/decorators/requires-module.decorator';

// companyId comes as a query parameter (older screens sent it in the body).
const company = (query?: string, body?: { companyId?: string }) => query || body?.companyId || '';

@ApiTags('Fixed Assets')
@ApiBearerAuth()
@Roles('ACCOUNTANT', 'ADMIN')
@RequiresModule('FINANCE_ADVANCED') // Standard and up
@Controller('api/v1/fixed-assets')
export class FixedAssetController {
  constructor(private readonly service: FixedAssetServiceImpl) {}

  @Get()
  @ApiQuery({ name: 'companyId', required: true })
  findAll(@Query('companyId') companyId: string) {
    return this.service.findAll(companyId);
  }

  @Get('depreciation/preview')
  @ApiOperation({ summary: 'What a depreciation run up to a date would book (nothing saved)' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'asOfDateAd', required: true })
  preview(@Query('companyId') companyId: string, @Query('asOfDateAd') asOfDateAd: string) {
    return this.service.previewDepreciation(companyId, asOfDateAd);
  }

  @Get('depreciation/runs')
  @ApiQuery({ name: 'companyId', required: true })
  runs(@Query('companyId') companyId: string) {
    return this.service.runs(companyId);
  }

  @Get(':id')
  @ApiQuery({ name: 'companyId', required: true })
  findById(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.findById(id, companyId);
  }

  @Post()
  @ApiOperation({ summary: 'Buy a fixed asset: a purchase bill booked to Fixed Assets (vendor, VAT, udharo / paid now)' })
  create(@Query('companyId') q: string, @Body(new ZodValidationPipe(CreateFixedAssetSchema)) body: any) {
    const { companyId, ...data } = body;
    return this.service.create(company(q, { companyId }), data);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Edit details, useful life or salvage value (not the cost or date)' })
  update(@Param('id') id: string, @Query('companyId') q: string, @Body(new ZodValidationPipe(UpdateFixedAssetSchema)) body: any) {
    return this.service.update(id, company(q, body), body);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a wrongly entered asset (before any depreciation): its bill and payments come out too' })
  remove(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.remove(id, companyId);
  }

  @Post('run-depreciation')
  @ApiOperation({ summary: 'Run straight-line depreciation for all active assets up to a date' })
  runDepreciation(@Query('companyId') q: string, @Body(new ZodValidationPipe(RunDepreciationSchema)) body: any) {
    return this.service.runDepreciation(company(q, body), body.asOfDateAd);
  }

  @Post('depreciation/undo-last')
  @ApiOperation({ summary: 'Undo the latest depreciation run' })
  undo(@Query('companyId') q: string, @Body() body: { companyId?: string } = {}) {
    return this.service.undoLastRun(company(q, body));
  }

  @Post(':id/dispose')
  @ApiOperation({ summary: 'Sell or scrap: depreciation to that day, then gain / loss' })
  dispose(@Param('id') id: string, @Query('companyId') q: string, @Body(new ZodValidationPipe(DisposeFixedAssetSchema)) body: any) {
    return this.service.dispose(company(q, body), id, body);
  }
}
