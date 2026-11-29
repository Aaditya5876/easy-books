import { Body, Controller, Get, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { TdsService } from '../../../../application/services/tds.service';
import { Roles } from '../../../../modules/decorators/roles.decorator';

@ApiTags('TDS')
@ApiBearerAuth()
@Roles('ACCOUNTANT', 'ADMIN')
@Controller('api/v1/tds')
export class TdsController {
  constructor(private readonly service: TdsService) {}

  @Get('report')
  @ApiOperation({ summary: 'TDS kept back in a Nepali month (for e-TDS), salary tax, and deposits' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'month', required: true, description: 'Nepali month, e.g. 2083-08' })
  report(@Query('companyId') companyId: string, @Query('month') month: string) {
    return this.service.report(companyId, month);
  }

  @Post('deposit')
  @ApiOperation({ summary: 'Record TDS or salary tax deposited with IRD' })
  @ApiQuery({ name: 'companyId', required: true })
  deposit(@Query('companyId') companyId: string, @Body() body: Record<string, unknown>, @Req() req: any) {
    return this.service.deposit(companyId, req.user.sub, body);
  }
}
