import { Module } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { SupportAccessController } from '../../adapter/input/api/v1/support-access.controller';
import { SupportAccessService } from '../../application/services/support-access.service';
import { MailService } from '../../application/services/mail.service';
import { NotificationModule } from '../communication/notification.module';

@Module({
  imports: [NotificationModule],
  controllers: [SupportAccessController],
  providers: [PrismaService, MailService, SupportAccessService],
})
export class SupportAccessModule {}
