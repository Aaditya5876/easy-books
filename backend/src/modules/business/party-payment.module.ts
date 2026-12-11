import { Module } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { PartyPaymentController } from '../../adapter/input/api/v1/party-payment.controller';
import { PartyPaymentService } from '../../application/services/party-payment.service';
import { PurchaseModule } from './purchase.module';
import { SalesModule } from './sales.module';

@Module({
  imports: [PurchaseModule, SalesModule],
  controllers: [PartyPaymentController],
  providers: [PrismaService, PartyPaymentService],
})
export class PartyPaymentModule {}
