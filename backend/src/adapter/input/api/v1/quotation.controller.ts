import { Controller, Get, Post, Put, Delete, Patch, Body, Param, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { QuotationServiceImpl } from '../../../../application/services/quotation.service.impl';
import { Roles } from '../../../../modules/decorators/roles.decorator';
import { RequiresModule } from '../../../../modules/decorators/requires-module.decorator';
import { RequiresStaffTag } from '../../../../modules/decorators/requires-staff-tag.decorator';
import { ZodValidationPipe } from '../../../../modules/pipes/zod-validation.pipe';
import { CreateQuotationSchema, UpdateQuotationSchema, CreateQuotationDTO, UpdateQuotationDTO } from '@easy-books/shared';

@ApiTags('Quotations')
@ApiBearerAuth()
@Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
@Controller('api/v1/quotations')
export class QuotationController {
  constructor(private readonly service: QuotationServiceImpl) {}

  @Get()
  @ApiOperation({ summary: 'Get all quotations' })
  @ApiQuery({ name: 'companyId', required: true })
  findAll(@Query('companyId') companyId: string) {
    return this.service.findAll(companyId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a quotation by id' })
  @ApiQuery({ name: 'companyId', required: true })
  findOne(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.findOne(id, companyId);
  }

  // Printable copy: the quotation and the company's letterhead details.
  @Get(':id/print')
  @ApiOperation({ summary: 'A quotation with the company details, for print / PDF / share' })
  @ApiQuery({ name: 'companyId', required: true })
  printable(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.printable(id, companyId);
  }

  // Email the quotation to the customer — anyone who can see quotations (like WhatsApp).
  @Post(':id/email')
  @RequiresModule('FEATURE_EMAIL_PDF')
  @ApiOperation({ summary: 'Email a quotation to the customer ({ to, note?, pdf? }; pdf: base64 of the printed quotation)' })
  @ApiQuery({ name: 'companyId', required: true })
  emailQuotation(@Param('id') id: string, @Query('companyId') companyId: string, @Body() body: { to?: string; note?: string; pdf?: string }) {
    return this.service.emailQuotation(id, companyId, body ?? {});
  }

  // Counter staff (SALES tag) quote too; turning a quote into a bill stays with accountants.
  @Post()
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
  @RequiresStaffTag('SALES')
  @ApiOperation({ summary: 'Create a quotation' })
  create(@Body(new ZodValidationPipe(CreateQuotationSchema)) dto: CreateQuotationDTO) {
    return this.service.create(dto);
  }

  @Post(':id/convert')
  @Roles('ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Convert a quotation to a sales order' })
  @ApiQuery({ name: 'companyId', required: true })
  convertToSalesOrder(@Param('id') id: string, @Query('companyId') companyId: string, @Body() body: Record<string, unknown> = {}) {
    // Optional: { dueDate, tdsRate, acceptExpired } — see QuotationServiceImpl.convertToSalesOrder.
    return this.service.convertToSalesOrder(id, companyId, body ?? {});
  }

  @Put(':id')
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
  @RequiresStaffTag('SALES')
  @ApiOperation({ summary: 'Update a quotation' })
  @ApiQuery({ name: 'companyId', required: true })
  update(
    @Param('id') id: string,
    @Query('companyId') companyId: string,
    @Body(new ZodValidationPipe(UpdateQuotationSchema)) dto: UpdateQuotationDTO,
  ) {
    return this.service.update(id, companyId, dto);
  }

  @Delete(':id')
  @Roles('ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Delete a quotation' })
  @ApiQuery({ name: 'companyId', required: true })
  remove(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.remove(id, companyId);
  }
}
