import { valid } from 'semver';
import { moduleEvents, recordModule } from '../modules/telemetry';
import { listSettings, resolveSetting } from './settings';
import {
  changes,
  decide,
  inspectChange,
  propose,
  reviewPolicy,
  setReviewPolicy,
} from '../control/setting-changes';
import { experimentSummary, settingEvent } from './experiments';
import { comparison } from '../control/comparison';
import { preview } from '../control/preview';
import { observation } from '../control/reach';
import {
  preferences,
  configure,
  testNotification,
  retryDelivery,
} from '../control/notifications';
import { ConfigSigner } from '../control/config-signer';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { Actor, Principal, AdminAuthGuard } from '../common/auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../packages/storage.service';
import { sha256Hex } from '../packages/hash.util';
import { context, defaults, ensure, policy } from './rules';
import { analytics, evaluateStop, pseudonym } from './monitor';
import { resolveOffer } from './offer';

@Controller('management/apps/:app/deployments/:dep')
@UseGuards(AdminAuthGuard)
export class ControlController {
  constructor(private db: PrismaService) {}

  private async deployment(p: any) {
    const d = await this.db.deployment.findFirst({
      where: { name: p.dep, app: { name: p.app } },
      include: { app: { select: { name: true } } },
    });
    if (!d) throw new NotFoundException('Deployment not found');
    return d;
  }

  @Get('settings')
  async list(@Param() p: any) {
    return listSettings(this.db, (await this.deployment(p)).id);
  }

  @Get('settings/:key/experiment')
  async experiment(@Param() p: any) {
    return experimentSummary(this.db, (await this.deployment(p)).id, p.key);
  }

  @Put('settings/:key')
  async save(
    @Param() p: any,
    @Body() input: unknown,
    @Actor() actor: Principal,
    @Query('requireReview') requireReview?: string,
  ) {
    return propose(
      this.db,
      (await this.deployment(p)).id,
      p.key,
      actor.id,
      { type: 'save', input },
      requireReview,
    );
  }

  @Delete('settings/:key')
  async remove(
    @Param() p: any,
    @Actor() actor: Principal,
    @Query('revision') revision?: string,
    @Query('requireReview') requireReview?: string,
  ) {
    return propose(
      this.db,
      (await this.deployment(p)).id,
      p.key,
      actor.id,
      { type: 'remove', revision },
      requireReview,
    );
  }

  @Get('setting-review')
  async getSettingReview(@Param() p: any) {
    return reviewPolicy(await this.deployment(p));
  }

  @Put('setting-review')
  async setSettingReview(@Param() p: any, @Body() input: unknown) {
    return setReviewPolicy(this.db, (await this.deployment(p)).id, input);
  }

  @Get('setting-changes')
  async settingHistory(@Param() p: any, @Query() query: Record<string, unknown>) {
    return changes(this.db, (await this.deployment(p)).id, query);
  }

  @Get('setting-changes/:id')
  async settingChange(@Param() p: any) {
    return inspectChange(this.db, (await this.deployment(p)).id, p.id);
  }

  @Post('setting-changes/:id/review')
  async reviewSetting(@Param() p: any, @Actor() actor: Principal, @Body() input: unknown) {
    return decide(this.db, (await this.deployment(p)).id, p.id, actor.id, input);
  }

  @Post('settings/:key/restore/:id')
  async restoreSetting(
    @Param() p: any,
    @Actor() actor: Principal,
    @Body() input: unknown,
    @Query('requireReview') requireReview?: string,
  ) {
    return propose(
      this.db,
      (await this.deployment(p)).id,
      p.key,
      actor.id,
      { type: 'restore', input, id: p.id },
      requireReview,
    );
  }

  @Post('settings/:key/disable')
  async disableSetting(@Param() p: any, @Actor() actor: Principal, @Body() input: unknown) {
    return propose(this.db, (await this.deployment(p)).id, p.key, actor.id, {
      type: 'disable',
      input,
    });
  }

  @Get('integrations')
  async getIntegrations(@Param() p: any) {
    return preferences(await this.deployment(p));
  }

  @Put('integrations')
  async setIntegrations(@Param() p: any, @Body() b: any) {
    return configure(this.db, (await this.deployment(p)).id, b);
  }

  @Post('integrations/test')
  async testNotification(@Param() p: any, @Body('channel') channel: unknown) {
    return testNotification(this.db, (await this.deployment(p)).id, channel);
  }

  @Post('deliveries/:id/retry')
  async retryDelivery(@Param() p: any) {
    return retryDelivery(this.db, (await this.deployment(p)).id, p.id);
  }

  @Get('deliveries')
  async deliveries(@Param() p: any) {
    return this.db.delivery.findMany({
      where: { deploymentId: (await this.deployment(p)).id },
      select: {
        id: true,
        type: true,
        channel: true,
        status: true,
        attempts: true,
        createdAt: true,
        lastError: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  @Get('policy')
  async getPolicy(@Param() p: any) {
    const d = await this.deployment(p);
    return d.policy ? JSON.parse(d.policy) : defaults;
  }

  @Put('policy')
  async setPolicy(@Param() p: any, @Body() b: any) {
    const { id } = await this.deployment(p);
    const value = policy(b);
    await this.db.$transaction([
      this.db.deployment.update({ where: { id }, data: { policy: JSON.stringify(value) } }),
      this.db.event.create({
        data: {
          deploymentId: id,
          type: 'policy',
          subject: 'autoStop',
          variant: value.enabled ? value.failurePercent + '%' : 'off',
        },
      }),
    ]);
    return value;
  }

  @Post('preview')
  @HttpCode(200)
  async preview(@Param() p: any, @Body() b: any) {
    const d = await this.db.deployment.findFirst({
      where: { name: p.dep, app: { name: p.app } },
      include: { app: true },
    });
    if (!d) throw new NotFoundException('Deployment not found');
    return preview(this.db, d, b);
  }

  @Get('comparison')
  async comparison(
    @Param() p: any,
    @Query() query: { label?: string; baseline?: string; days?: string },
  ) {
    return comparison(this.db, await this.deployment(p), query);
  }

  @Get('analytics')
  async stats(@Param() p: any, @Query('days') raw?: string) {
    const days = Number(raw ?? 30);
    ensure(Number.isInteger(days) && days >= 1 && days <= 365, 'days must be 1..365');
    return analytics(this.db, await this.deployment(p), days);
  }
}

@Controller('device')
export class DeviceController {
  constructor(
    private db: PrismaService,
    private storage: StorageService,
    private signer: ConfigSigner,
  ) {}

  private async deployment(b: any) {
    const attrs = context(b);
    const d = await this.db.deployment.findUnique({
      where: { key: b.deploymentKey },
      include: { app: true },
    });
    if (!d) throw new NotFoundException('Deployment not found');
    return { d, attrs, device: pseudonym(d.id, b.clientUniqueId) };
  }

  @Post('resolve')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  async resolve(@Body() b: any) {
    this.signer.validate(b);
    const { d, attrs, device } = await this.deployment(b);
    ensure(
      b.moduleContract === undefined ||
        (typeof b.moduleContract === 'string' &&
          b.moduleContract.length <= 80 &&
          valid(b.moduleContract) === b.moduleContract &&
          typeof b.nonce === 'string' &&
          this.signer.configKeyId),
      'Split delivery needs a contract and signed configuration',
    );
    const settings = await this.db.setting.findMany({
      where: { deploymentId: d.id, deletedAt: null },
    });
    const values = Object.create(null);
    const now = new Date();
    for (const row of settings) values[row.key] = resolveSetting(row, attrs, now);
    const update =
      b.runtime && b.platform && d.app.signingPublicKey && !b.settingsOnly
        ? await resolveOffer(this.db, d, b, attrs)
        : null;
    const subject = b.settingsOnly
      ? 'settings'
      : typeof b.label === 'string' && /^v[1-9][0-9]{0,12}$/.test(b.label)
        ? b.label
        : 'binary';
    const event = this.db.event.create({
      data: {
        deploymentId: d.id,
        device,
        type: b.settingsOnly ? 'settingsFetch' : 'running',
        subject,
        variant: update?.label ?? 'current',
      },
    });
    const seen = observation(this.db, d.id, device, b);
    if (seen) await this.db.$transaction([event, seen]);
    else await event;
    return { values, update, configProof: this.signer.proof(b, values, update) };
  }

  @Get('chunks/:hash')
  @Header('Cache-Control', 'private, max-age=31536000, immutable')
  async chunk(@Param('hash') hash: string) {
    ensure(/^[0-9a-f]{64}$/.test(hash), 'Invalid chunk');
    const row = await this.db.chunk.findUnique({ where: { hash } });
    if (!row) throw new NotFoundException();
    const bytes = await this.storage.read(row.blobId);
    if (sha256Hex(bytes) !== hash)
      throw new InternalServerErrorException('Chunk integrity failure');
    return new StreamableFile(bytes, { type: 'application/octet-stream', length: bytes.length });
  }

  @Post('events')
  @HttpCode(200)
  async track(@Body() b: any) {
    const { d, device, attrs } = await this.deployment(b);
    const { type, subject, bytes = 0, saved = 0 } = b;
    const deploymentId = d.id;
    if (moduleEvents.includes(type)) {
      ensure(!bytes && !saved, 'Module events do not include byte counters');
      await recordModule(this.db, deploymentId, device, b);
    } else if (type === 'exposure' || type === 'conversion') {
      ensure(!bytes && !saved, 'Setting events do not include byte counters');
      await settingEvent(this.db, deploymentId, device, attrs, b);
    } else {
      const status = (
        {
          download: 'Downloaded',
          ready: 'DeploymentSucceeded',
          crash: 'DeploymentFailed',
          rejected: 'Rejected',
        } as const
      )[type as string];
      ensure(typeof type === 'string', 'Invalid event');
      ensure(typeof status === 'string' && typeof subject === 'string', 'Invalid event');
      const r = await this.db.release.findUnique({
        where: { deploymentId_label: { deploymentId, label: subject } },
        select: { runtime: true },
      });
      ensure(r?.runtime && r.runtime === b.runtime, 'Invalid release');
      ensure(
        type === 'download' || (!bytes && !saved),
        'Only downloads can include byte counters',
      );
      ensure(
        [bytes, saved].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 350 * 1024 * 1024),
        'Invalid counters',
      );
      await this.db.$transaction([
        this.db.event.create({ data: { deploymentId, device, type, subject, bytes, saved } }),
        this.db.statusReport.create({
          data: {
            deploymentId,
            clientUniqueId: device,
            label: subject,
            appVersion: b.appVersion,
            status,
          },
        }),
      ]);
      if (type === 'crash' || type === 'ready') await evaluateStop(this.db, d, subject);
    }
    return { accepted: true };
  }
}
