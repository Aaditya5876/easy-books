import { Module } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { ReportsController } from '../../adapter/input/api/v1/reports.controller';
import { ReportsService } from '../../application/services/reports.service';
import { BusinessAnalysisService } from '../../application/services/business-analysis.service';
import { FiscalYearController } from '../../adapter/input/api/v1/fiscal-year.controller';
import { FiscalYearService } from '../../application/services/fiscal-year.service';
import { LedgerPostingService } from '../../application/services/ledger-posting.service';
import { NotificationServiceImpl } from '../../application/services/notification.service.impl';
import { PartyStatementService } from '../../application/services/party-statement.service';

@Module({
  controllers: [ReportsController, FiscalYearController],
  providers: [PrismaService, ReportsService, BusinessAnalysisService, FiscalYearService, LedgerPostingService, NotificationServiceImpl, PartyStatementService],
})
export class ReportsModule {}
