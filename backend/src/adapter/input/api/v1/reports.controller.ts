import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { ReportsService } from '../../../../application/services/reports.service';
import { BusinessAnalysisService } from '../../../../application/services/business-analysis.service';
import { PartyStatementService } from '../../../../application/services/party-statement.service';
import { Roles } from '../../../../modules/decorators/roles.decorator';
import { RequiresModule } from '../../../../modules/decorators/requires-module.decorator';

@ApiTags('Reports')
@ApiBearerAuth()
@Roles('ACCOUNTANT', 'ADMIN')
@RequiresModule('FINANCE_LEDGER')
@Controller('api/v1/reports')
export class ReportsController {
  constructor(
    private readonly service: ReportsService,
    private readonly analysisService: BusinessAnalysisService,
    private readonly partyStatements: PartyStatementService,
  ) {}

  @Get('ledger-summary')
  @ApiOperation({ summary: 'Each vendor / client for a period: opening, sales or purchases, received or paid, receivable or payable' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'dateFrom', required: false })
  @ApiQuery({ name: 'dateTo', required: false })
  ledgerSummary(@Query('companyId') companyId: string, @Query('dateFrom') dateFrom?: string, @Query('dateTo') dateTo?: string) {
    return this.partyStatements.ledgerSummary(companyId, { dateFrom, dateTo });
  }

  @Get('analysis')
  @RequiresModule('FINANCE_ADVANCED') // Standard and up
  @ApiOperation({ summary: 'Reports page charts: who owes / is owed, top customers and suppliers, sales by month, items, late payers, quotations, slow stock' })
  @ApiQuery({ name: 'companyId', required: true })
  analysis(@Query('companyId') companyId: string, @Query('from') from: string, @Query('to') to: string) {
    return this.analysisService.analysis(companyId, from, to);
  }

  @Get('day-book')
  @ApiOperation({ summary: 'Chronological journal of every posted voucher' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'dateFrom', required: false })
  @ApiQuery({ name: 'dateTo', required: false })
  dayBook(
    @Query('companyId') companyId: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ) {
    return this.service.getDayBook(companyId, dateFrom, dateTo);
  }

  @Get('party-statement')
  @ApiOperation({ summary: "One ledger account's full running history" })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'accountId', required: true })
  @ApiQuery({ name: 'dateFrom', required: false })
  @ApiQuery({ name: 'dateTo', required: false })
  partyStatement(
    @Query('companyId') companyId: string,
    @Query('accountId') accountId: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ) {
    return this.service.getPartyStatement(companyId, accountId, dateFrom, dateTo);
  }

  @Get('trial-balance')
  @ApiOperation({ summary: 'All accounts with their debit/credit balances' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'asOf', required: false, description: 'YYYY-MM-DD (AD); default today' })
  trialBalance(@Query('companyId') companyId: string, @Query('asOf') asOf?: string) {
    return this.service.getTrialBalance(companyId, asOf || undefined);
  }

  @Get('balance-sheet')
  @ApiOperation({ summary: 'Assets = Liabilities + Equity + Retained Earnings' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'asOf', required: false })
  @ApiQuery({ name: 'compareAsOf', required: false, description: 'A second date to show side by side (e.g. last year end)' })
  balanceSheet(@Query('companyId') companyId: string, @Query('asOf') asOf?: string, @Query('compareAsOf') compareAsOf?: string) {
    return this.service.getBalanceSheet(companyId, asOf || undefined, compareAsOf || undefined);
  }

  @Get('profit-and-loss')
  @ApiOperation({ summary: 'Profit & Loss for a period (gross profit, other income, expenses, net profit)' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'from', required: true })
  @ApiQuery({ name: 'to', required: true })
  @ApiQuery({ name: 'compareFrom', required: false })
  @ApiQuery({ name: 'compareTo', required: false })
  profitAndLoss(
    @Query('companyId') companyId: string, @Query('from') from: string, @Query('to') to: string,
    @Query('compareFrom') compareFrom?: string, @Query('compareTo') compareTo?: string,
  ) {
    return this.service.getProfitAndLoss(companyId, from, to, compareFrom || undefined, compareTo || undefined);
  }

  @Get('monthly-profit')
  @RequiresModule('FINANCE_ADVANCED') // Standard and up
  @ApiOperation({ summary: 'Income, expense and profit per BS month (for charts)' })
  @ApiQuery({ name: 'companyId', required: true })
  monthlyProfit(@Query('companyId') companyId: string, @Query('from') from: string, @Query('to') to: string) {
    return this.service.getMonthlyProfit(companyId, from, to);
  }

  @Get('vat-register')
  @ApiOperation({ summary: 'VAT sales and purchase book for IRD, with VAT to pay' })
  @ApiQuery({ name: 'companyId', required: true })
  vatRegister(@Query('companyId') companyId: string, @Query('from') from: string, @Query('to') to: string) {
    return this.service.getVatRegister(companyId, from, to);
  }

  @Get('cash-flow')
  @RequiresModule('FINANCE_ADVANCED') // Standard and up
  @ApiOperation({ summary: 'Cash movement by Operating/Investing/Financing activity' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'dateFrom', required: false })
  @ApiQuery({ name: 'dateTo', required: false })
  cashFlow(
    @Query('companyId') companyId: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ) {
    return this.service.getCashFlowStatement(companyId, dateFrom, dateTo);
  }
}
