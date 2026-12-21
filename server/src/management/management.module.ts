import { ProjectsController } from './projects.controller';
import { ModulesController } from '../modules/modules.controller';
import { Oidc, OidcController } from '../control/oidc';
import { Automation } from '../control/rollout';
import { ConfigSigner } from '../control/config-signer';
import { AccessController } from '../control/access.controller';
import { ControlController, DeviceController } from '../device/device.controller';
import { Module } from '@nestjs/common';
import { ManagementController } from './management.controller';
import { ManagementService } from './management.service';

@Module({
  controllers: [
    ModulesController,
    OidcController,
    AccessController,
    ManagementController,
    ProjectsController,
    ControlController,
    DeviceController,
  ],
  providers: [Oidc, Automation, ConfigSigner, ManagementService],
})
export class ManagementModule {}
