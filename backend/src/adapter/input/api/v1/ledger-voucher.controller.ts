import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { LedgerVoucherService } from '../../../../application/services/ledger-voucher.service';
import { Roles } from '../../../../modules/decorators/roles.decorator';
import { RequiresModule } from '../../../../modules/decorators/requires-module.decorator';

@ApiTags('Ledger Vouchers')
@ApiBearerAuth()
@Roles('ACCOUNTANT', 'ADMIN')
@RequiresModule('FINANCE_LEDGER')
@Controller('api/v1/ledger/vouchers')
export class LedgerVoucherController {
  constructor(private readonly service: LedgerVoucherService) {}

  @Get()
  @ApiOperation({ summary: 'Bills / expenses / cash book for the Ledger (paged, filtered), with totals' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'kind', required: true, description: 'PURCHASE | SALES | EXPENSE | CASH' })
  @ApiQuery({ name: 'month', required: false, description: 'Nepali month, e.g. 2083-08' })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'status', required: false, description: 'UNPAID | PARTIAL | PAID | OVERDUE (bills)' })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  list(
    @Query('companyId') companyId: string,
    @Query('kind') kind: string,
    @Query('month') month?: string,
    @Query('q') q?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.service.list(companyId, { kind, month, q, status, page: Number(page) || 1, pageSize: Number(pageSize) || 50 });
  }

  @Get('detail')
  @ApiOperation({ summary: "One voucher's Dr/Cr lines (and a bill's payments)" })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'refType', required: true })
  @ApiQuery({ name: 'refId', required: true })
  detail(@Query('companyId') companyId: string, @Query('refType') refType: string, @Query('refId') refId: string) {
    return this.service.voucher(companyId, refType, refId);
  }
}
