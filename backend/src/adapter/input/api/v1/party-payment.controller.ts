import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { PartyPaymentService } from '../../../../application/services/party-payment.service';
import { Roles } from '../../../../modules/decorators/roles.decorator';
import { RequiresModule } from '../../../../modules/decorators/requires-module.decorator';

// Transactions → Purchase Account / Sales Account: money paid to a vendor or
// received from a client, spread over their bills and opening balance.
@ApiTags('Party payments')
@ApiBearerAuth()
@Roles('ACCOUNTANT', 'ADMIN')
@RequiresModule('FINANCE_TRANSACTIONS')
@Controller('api/v1/party-payments')
export class PartyPaymentController {
  constructor(private readonly service: PartyPaymentService) {}

  @Get()
  @ApiOperation({ summary: 'Payments made / received from Transactions' })
  @ApiQuery({ name: 'companyId', required: true })
  list(@Query('companyId') companyId: string) {
    return this.service.list(companyId);
  }

  @Get('outstanding')
  @ApiOperation({ summary: "What a vendor / client still owes or is owed: opening balance and unpaid bills, oldest first" })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'kind', required: true, enum: ['VENDOR', 'CLIENT'] })
  @ApiQuery({ name: 'partyId', required: true })
  outstanding(@Query('companyId') companyId: string, @Query('kind') kind: string, @Query('partyId') partyId: string) {
    return this.service.outstanding(companyId, kind, partyId);
  }

  @Post()
  @ApiOperation({ summary: 'Pay a vendor / receive from a client (auto oldest-first, or the bills given in allocations)' })
  @ApiQuery({ name: 'companyId', required: true })
  create(@Query('companyId') companyId: string, @Body() body: any) {
    return this.service.create(companyId, body ?? {});
  }

  @Delete(':groupId')
  @ApiOperation({ summary: 'Delete a payment made by mistake (its bills are owed again)' })
  @ApiQuery({ name: 'companyId', required: true })
  remove(@Query('companyId') companyId: string, @Param('groupId') groupId: string) {
    return this.service.remove(companyId, groupId);
  }
}
