import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Put,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Actor, Principal, AdminAuthGuard } from '../common/auth.guard';
import { ManagementService } from './management.service';

const MAX_PACKAGE_BYTES = 250 * 1024 * 1024;

@UseGuards(AdminAuthGuard)
@Controller('management')
export class ManagementController {
  constructor(private readonly mgmt: ManagementService) {}

  // ---- apps -----------------------------------------------------------

  @Post('apps')
  createApp(@Body('name') name: string) {
    return this.mgmt.createApp(name);
  }

  @Get('apps')
  listApps(@Actor() actor: Principal) {
    return this.mgmt.listApps(actor.scope);
  }

  @Delete('apps/:app')
  deleteApp(@Param('app') app: string) {
    return this.mgmt.deleteApp(app);
  }

  // ---- code signing ------------------------------------------------

  @Get('apps/:app/signing')
  getSigning(@Param('app') app: string) {
    return this.mgmt.getSigning(app);
  }

  @Put('apps/:app/signing')
  setSigning(
    @Param('app') app: string,
    @Body('publicKey') publicKey: string,
    @Body('keepPrevious') keepPrevious?: boolean,
  ) {
    return this.mgmt.setSigningKey(app, publicKey, keepPrevious);
  }

  @Delete('apps/:app/signing/previous')
  retireKey(@Param('app') app: string) {
    return this.mgmt.retireKey(app);
  }

  @Delete('apps/:app/signing')
  removeSigning(@Param('app') app: string) {
    return this.mgmt.removeSigningKey(app);
  }

  // ---- deployments -------------------------------------------------

  @Post('apps/:app/deployments')
  createDeployment(@Param('app') app: string, @Body('name') name: string) {
    return this.mgmt.createDeployment(app, name);
  }

  @Get('apps/:app/deployments')
  listDeployments(@Param('app') app: string, @Actor() actor: Principal) {
    return this.mgmt.listDeployments(app, actor.scope);
  }

  @Get('apps/:app/deployments/:dep')
  getDeployment(@Param('app') app: string, @Param('dep') dep: string) {
    return this.mgmt.getDeployment(app, dep);
  }

  @Delete('apps/:app/deployments/:dep')
  deleteDeployment(@Param('app') app: string, @Param('dep') dep: string) {
    return this.mgmt.deleteDeployment(app, dep);
  }

  @Post('apps/:app/deployments/:dep/rotate-key')
  rotateKey(@Param('app') app: string, @Param('dep') dep: string) {
    return this.mgmt.rotateDeploymentKey(app, dep);
  }

  // ---- releases -------------------------------------------------

  @Post('apps/:app/deployments/:dep/release')
  @UseInterceptors(
    FileInterceptor('package', {
      limits: { fileSize: MAX_PACKAGE_BYTES, fields: 1, files: 1, fieldSize: 6 * 1024 * 1024 },
    }),
  )
  release(
    @Actor() actor: Principal,
    @Param('app') app: string,
    @Param('dep') dep: string,
    @UploadedFile() file: Express.Multer.File,
    @Body('packageInfo') packageInfoRaw: string,
  ) {
    if (!file) throw new BadRequestException('missing "package" file field');
    const info = parseJson(packageInfoRaw);
    return this.mgmt.release(
      app,
      dep,
      file.buffer,
      {
        bsdiff: info.bsdiff,
        audience: info.audience,
        runtime: info.runtime,
        packageHash: info.packageHash,
        proof: info.proof,
        sequence: info.sequence,
        platform: info.platform,
        appVersion: String(info.appVersion ?? info.targetBinaryVersion ?? ''),
        description: str(info.description),
        isMandatory: bool(info.isMandatory),
        isDisabled: bool(info.isDisabled),
        rollout: num(info.rollout),
      },
      actor.id,
    );
  }

  @Patch('apps/:app/deployments/:dep/release/:label')
  patchRelease(
    @Actor() actor: Principal,
    @Param('app') app: string,
    @Param('dep') dep: string,
    @Param('label') label: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.mgmt.patchRelease(
      app,
      dep,
      label,
      {
        revision: body.revision,
        automation: body.automation,
        description: body.description === undefined ? undefined : str(body.description),
        isMandatory: body.isMandatory === undefined ? undefined : bool(body.isMandatory),
        isDisabled: body.isDisabled === undefined ? undefined : bool(body.isDisabled),
        audience: body.audience,
        rollout: body.rollout === undefined ? undefined : num(body.rollout),
      },
      actor.id,
    );
  }

  @Post('apps/:app/deployments/:dep/promote/:target')
  promote(
    @Actor() actor: Principal,
    @Param('app') app: string,
    @Param('dep') dep: string,
    @Param('target') target: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.mgmt.promote(
      app,
      dep,
      target,
      {
        expectedHash: str(body.expectedHash),
        expectedLabel: str(body.expectedLabel),
        appVersion: body.appVersion === undefined ? undefined : str(body.appVersion),
        description: body.description === undefined ? undefined : str(body.description),
        isMandatory: body.isMandatory === undefined ? undefined : bool(body.isMandatory),
        isDisabled: body.isDisabled === undefined ? undefined : bool(body.isDisabled),
        audience: body.audience,
        rollout: body.rollout === undefined ? undefined : num(body.rollout),
      },
      actor.id,
    );
  }

  @Post('apps/:app/deployments/:dep/rollback')
  rollback(
    @Actor() actor: Principal,
    @Param('app') app: string,
    @Param('dep') dep: string,
    @Body('targetLabel') targetLabel?: string,
    @Body('proof') proof?: string,
    @Body('expectedLabel') expectedLabel?: string,
  ) {
    return this.mgmt.rollback(app, dep, targetLabel || undefined, proof, actor.id, expectedLabel);
  }

  @Post('apps/:app/deployments/:dep/release/:label/confirm')
  confirmStage(@Actor() actor: Principal, @Param() p: any, @Body('revision') revision: number) {
    return this.mgmt.confirmStage(p.app, p.dep, p.label, actor.id, actor.role, revision);
  }

  @Post('apps/:app/deployments/:dep/release/:label/review')
  review(@Actor() actor: Principal, @Param() p: any, @Body() b: any) {
    return this.mgmt.review(p.app, p.dep, p.label, actor.id, b.decision, b.revision);
  }

  @Put('apps/:app/deployments/:dep/protection')
  protection(@Param() p: any, @Body('protected') value: boolean) {
    return this.mgmt.protection(p.app, p.dep, value);
  }

  @Get('apps/:app/deployments/:dep/history')
  history(@Param('app') app: string, @Param('dep') dep: string, @Query('stage') stage?: string) {
    return this.mgmt.history(app, dep, stage === '1');
  }

  @Get('apps/:app/deployments/:dep/metrics')
  metrics(@Param('app') app: string, @Param('dep') dep: string) {
    return this.mgmt.metrics(app, dep);
  }
}

function parseJson(raw: string): Record<string, any> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    return parsed;
  } catch {
    throw new BadRequestException('"packageInfo" must be a JSON object');
  }
}

function str(v: unknown): string | undefined {
  return v === undefined || v === null ? undefined : String(v);
}

function bool(v: unknown): boolean {
  if (v !== undefined && ![true, false, 1, 0, 'true', 'false', '1', '0'].includes(v as any))
    throw new BadRequestException('Invalid boolean');
  return v === true || v === 'true' || v === 1 || v === '1';
}

function num(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  return Number(v);
}
