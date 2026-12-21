import { MetricsModule } from './infra/metrics.module';
import { Module } from '@nestjs/common';
import { PrismaModule } from './prisma/prisma.module';
import { PackagesModule } from './packages/packages.module';
import { AcquisitionModule } from './acquisition/acquisition.module';
import { ManagementModule } from './management/management.module';
import { HealthController } from './health.controller';

@Module({
  imports: [PrismaModule, MetricsModule, PackagesModule, AcquisitionModule, ManagementModule],
  controllers: [HealthController],
})
export class AppModule {}
