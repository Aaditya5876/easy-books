import { Controller, Get, Post, Put, Delete, Body, Param, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { VendorServiceImpl } from '../../../../application/services/vendor.service.impl';
import { Roles } from '../../../../modules/decorators/roles.decorator';
import { ZodValidationPipe } from '../../../../modules/pipes/zod-validation.pipe';
import { CreateVendorSchema, UpdateVendorSchema, CreateVendorDTO, UpdateVendorDTO } from '@easy-books/shared';

@ApiTags('Vendors')
@ApiBearerAuth()
@Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
@Controller('api/v1/vendors')
export class VendorController {
  constructor(private readonly service: VendorServiceImpl) {}

  @Get()
  @ApiOperation({ summary: 'Get all vendors' })
  @ApiQuery({ name: 'companyId', required: true })
  findAll(@Query('companyId') companyId: string) {
    return this.service.findAll(companyId);
  }

  // Running statement (opening balance, bills, payments, returns) — the
  // same layout as a hand-written party ledger.
  @Get(':id/statement')
  @ApiOperation({ summary: 'Vendor statement: opening balance, bills, payments and returns with a running balance' })
  @ApiQuery({ name: 'companyId', required: true })
  statement(@Param('id') id: string, @Query('companyId') companyId: string, @Query('dateFrom') dateFrom?: string, @Query('dateTo') dateTo?: string) {
    // Optional period (e.g. a fiscal year): earlier lines become "Balance brought forward".
    return this.service.statement(id, companyId, { dateFrom, dateTo });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a vendor by id' })
  @ApiQuery({ name: 'companyId', required: true })
  findOne(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.findOne(id, companyId);
  }

  @Post()
  @Roles('ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Create a vendor' })
  create(@Body(new ZodValidationPipe(CreateVendorSchema)) dto: CreateVendorDTO) {
    return this.service.create(dto);
  }

  @Put(':id')
  @Roles('ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Update a vendor' })
  @ApiQuery({ name: 'companyId', required: true })
  update(
    @Param('id') id: string,
    @Query('companyId') companyId: string,
    @Body(new ZodValidationPipe(UpdateVendorSchema)) dto: UpdateVendorDTO,
  ) {
    return this.service.update(id, companyId, dto);
  }

  @Delete(':id')
  @Roles('ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Delete a vendor (blocked if has purchase orders)' })
  @ApiQuery({ name: 'companyId', required: true })
  remove(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.remove(id, companyId);
  }
}
