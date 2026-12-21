import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { Post } from '@nestjs/common';
import { AcquisitionService } from './acquisition.service';
import { pick, toCamelEnvelope, toSnakeEnvelope } from '../common/params';

type Dict = Record<string, unknown>;

@Controller()
export class AcquisitionController {
  constructor(private readonly acquisition: AcquisitionService) {}

  // ---- update check -------------------------------------------------------

  @Get('v0.1/public/codepush/update_check')
  async updateCheckNew(@Query() q: Dict) {
    const info = await this.acquisition.checkUpdate(this.parseCheck(q));
    return toSnakeEnvelope(info);
  }

  @Get('updateCheck')
  async updateCheckLegacy(@Query() q: Dict) {
    const info = await this.acquisition.checkUpdate(this.parseCheck(q));
    return toCamelEnvelope(info);
  }

  private parseCheck(q: Dict) {
    return {
      deploymentKey: pick(q, 'deployment_key', 'deploymentKey'),
      appVersion: pick(q, 'app_version', 'appVersion'),
      packageHash: pick(q, 'package_hash', 'packageHash'),
      label: pick(q, 'label'),
      clientUniqueId: pick(q, 'client_unique_id', 'clientUniqueId'),
    };
  }

  // ---- status reports ---------------------------------------------------

  @Post('v0.1/public/codepush/report_status/deploy')
  @HttpCode(200)
  async reportDeployNew(@Body() b: Dict) {
    await this.acquisition.reportDeploy(this.parseDeploy(b));
    return {};
  }

  @Post('reportStatus/deploy')
  @HttpCode(200)
  async reportDeployLegacy(@Body() b: Dict) {
    await this.acquisition.reportDeploy(this.parseDeploy(b));
    return {};
  }

  @Post('v0.1/public/codepush/report_status/download')
  @HttpCode(200)
  async reportDownloadNew(@Body() b: Dict) {
    await this.acquisition.reportDownload(this.parseDownload(b));
    return {};
  }

  @Post('reportStatus/download')
  @HttpCode(200)
  async reportDownloadLegacy(@Body() b: Dict) {
    await this.acquisition.reportDownload(this.parseDownload(b));
    return {};
  }

  private parseDeploy(b: Dict) {
    return {
      deploymentKey: pick(b, 'deployment_key', 'deploymentKey'),
      appVersion: pick(b, 'app_version', 'appVersion'),
      label: pick(b, 'label'),
      status: pick(b, 'status'),
      clientUniqueId: pick(b, 'client_unique_id', 'clientUniqueId'),
      previousLabelOrAppVersion: pick(
        b,
        'previous_label_or_app_version',
        'previousLabelOrAppVersion',
      ),
      previousDeploymentKey: pick(b, 'previous_deployment_key', 'previousDeploymentKey'),
    };
  }

  private parseDownload(b: Dict) {
    return {
      deploymentKey: pick(b, 'deployment_key', 'deploymentKey'),
      label: pick(b, 'label'),
      clientUniqueId: pick(b, 'client_unique_id', 'clientUniqueId'),
    };
  }

  // ---- blob download --------------------------------------------------

  @Get('v0.1/public/codepush/download/:blobId')
  @Header('Content-Type', 'application/octet-stream')
  downloadNew(@Param('blobId') blobId: string): Promise<StreamableFile> {
    return this.sendBlob(blobId);
  }

  @Get('download/:blobId')
  @Header('Content-Type', 'application/octet-stream')
  downloadLegacy(@Param('blobId') blobId: string): Promise<StreamableFile> {
    return this.sendBlob(blobId);
  }

  private async sendBlob(blobId: string): Promise<StreamableFile> {
    const safe = blobId.replace(/[^a-zA-Z0-9-]/g, '');
    const data = await this.acquisition.loadBlob(safe);
    return new StreamableFile(data, {
      type: 'application/octet-stream',
      disposition: `attachment; filename="${safe}.zip"`,
    });
  }
}
