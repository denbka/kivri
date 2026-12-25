import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Actor, AdminAuthGuard, Principal } from '../common/auth.guard';
import { protectedByDefault } from '../control/rollout';
import { StorageService } from '../packages/storage.service';
import { PrismaService } from '../prisma/prisma.service';
import { serializable } from '../prisma/transaction';
import { ensure, object } from '../device/rules';
import { generateKey, requireName } from './management.service';
import { bindKey } from '../modules/keys';
import { keyFingerprint, normalizePublicKeyPem, parsePublicKey } from '../packages/signing.util';
import { dashboard } from './projects';
import { coverage } from './coverage';

const collision = 'Project, platform or app already exists. Refresh and check the names.';
const stale = 'Project changed. Refresh and retry.';

function projectName(value: unknown) {
  const name = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  ensure(/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,79}$/u.test(name), 'Invalid project name');
  return name;
}

async function edit(tx: Prisma.TransactionClient, id: string, revision: unknown, name?: string) {
  ensure(
    typeof revision === 'number' && Number.isSafeInteger(revision) && revision > 0,
    'Expected a project revision',
  );
  const result = await tx.project.updateMany({
    where: { id, revision },
    data: { revision: { increment: 1 }, name },
  });
  if (!result.count) throw new ConflictException(stale);
}

async function attach(tx: Prisma.TransactionClient, projectId: string, entry: unknown) {
  ensure(object(entry) && ['ios', 'android'].includes(entry.platform), 'Expected ios or android');
  ensure(
    (entry.appId === undefined) !== (entry.name === undefined),
    'Choose an existing app or a new app name',
  );
  let appId: string;
  if (entry.appId !== undefined) {
    ensure(typeof entry.appId === 'string' && entry.appId.length > 0, 'Invalid app ID');
    const app = await tx.app.findUnique({
      where: { id: entry.appId },
      select: { id: true, membership: true },
    });
    ensure(app, 'Unknown app');
    if (app.membership) throw new ConflictException(collision);
    appId = app.id;
  } else {
    const app = await tx.app.create({
      data: {
        name: requireName(entry.name, 'app name'),
        deployments: {
          create: ['Staging', 'Production'].map((name) => ({
            name,
            key: generateKey(),
            protected: protectedByDefault(name),
          })),
        },
      },
    });
    appId = app.id;
  }
  await tx.projectPlatform.create({ data: { projectId, platform: entry.platform, appId } });
}

@Controller('management/projects')
@UseGuards(AdminAuthGuard)
export class ProjectsController {
  constructor(
    private db: PrismaService,
    private storage: StorageService,
  ) {}

  @Get()
  async projects(@Actor() actor: Principal, @Query('days') days = '7') {
    ensure(
      typeof days === 'string' && ['1', '7', '30'].includes(days),
      'Expected 1, 7 or 30 days',
    );
    return dashboard(this.db, this.storage, actor, Number(days));
  }

  @Get('coverage')
  projectCoverage(@Actor() actor: Principal, @Query('name') name: string) {
    return coverage(this.db, actor, projectName(name));
  }

  @Post()
  createProject(@Body() body: unknown) {
    ensure(object(body), 'Expected project');
    const name = projectName(body.name);
    const platforms = body.platforms ?? [];
    ensure(Array.isArray(platforms) && platforms.length <= 2, 'Expected up to two platforms');
    return serializable(
      this.db,
      async (tx) => {
        const project = await tx.project.create({ data: { name } });
        for (const entry of platforms) await attach(tx, project.id, entry);
        return project;
      },
      collision,
    );
  }

  // A stale onboarding command must never rotate a key or change a live app.
  @Post(':id/signing')
  registerProjectKeys(@Param('id') id: string, @Body() body: unknown) {
    ensure(object(body), 'Expected project signing keys');
    const { revision, keys } = body;
    ensure(
      Array.isArray(keys) && keys.length >= 1 && keys.length <= 2,
      'Expected one key per platform',
    );
    const entries = keys.map((item) => {
      ensure(
        object(item) && typeof item.appId === 'string' && typeof item.publicKey === 'string',
        'Expected appId and publicKey',
      );
      try {
        const key = parsePublicKey(item.publicKey);
        return { appId: item.appId, keyId: keyFingerprint(key), pem: normalizePublicKeyPem(key) };
      } catch {
        throw new BadRequestException('Expected an RSA public key of at least 2048 bits');
      }
    });
    return serializable(this.db, async (tx) => {
      await edit(tx, id, revision);
      const members = await tx.projectPlatform.findMany({
        where: { projectId: id },
        select: { appId: true, app: { select: { signingKeyId: true, previousKeyId: true } } },
      });
      const used = new Set(members.flatMap(({ app }) => [app.signingKeyId, app.previousKeyId]));
      for (const { appId, keyId, pem } of entries) {
        ensure(
          members.some((m) => m.appId === appId),
          'Check project membership',
        );
        ensure(!used.has(keyId), 'Use different keys for each platform');
        used.add(keyId);
        await bindKey(tx, keyId, 'release');
        const result = await tx.app.updateMany({
          where: {
            id: appId,
            signingKeyId: null,
            previousKeyId: null,
            deployments: { some: { name: 'Staging' }, none: { releases: { some: {} } } },
          },
          data: { signingKeyId: keyId, signingPublicKey: pem },
        });
        if (!result.count)
          throw new ConflictException(
            'First setup requires an unsigned app with Staging and no releases.',
          );
      }
      return { registered: entries.length };
    });
  }

  @Patch(':id')
  renameProject(
    @Param('id') id: string,
    @Body('name') value: string,
    @Body('revision') revision: number,
  ) {
    return serializable(
      this.db,
      async (tx) => {
        await edit(tx, id, revision, projectName(value));
        return tx.project.findUniqueOrThrow({ where: { id } });
      },
      collision,
    );
  }

  @Post(':id/platforms')
  addPlatform(@Param('id') id: string, @Body() body: unknown) {
    ensure(object(body), 'Expected platform');
    return serializable(
      this.db,
      async (tx) => {
        await edit(tx, id, body.revision);
        await attach(tx, id, body);
        return tx.project.findUniqueOrThrow({ where: { id } });
      },
      collision,
    );
  }

  @Delete(':id/platforms/:appId')
  detachPlatform(
    @Param('id') id: string,
    @Param('appId') appId: string,
    @Query('revision') revision: string,
  ) {
    ensure(
      typeof revision === 'string' && /^[1-9]\d*$/.test(revision),
      'Expected a project revision',
    );
    return serializable(this.db, async (tx) => {
      await edit(tx, id, Number(revision));
      const removed = await tx.projectPlatform.deleteMany({ where: { projectId: id, appId } });
      if (!removed.count) throw new ConflictException(stale);
      return tx.project.findUniqueOrThrow({ where: { id } });
    });
  }

  @Delete(':id')
  removeProject(@Param('id') id: string, @Query('revision') revision: string) {
    ensure(
      typeof revision === 'string' && /^[1-9]\d*$/.test(revision),
      'Expected a project revision',
    );
    return serializable(this.db, async (tx) => {
      await edit(tx, id, Number(revision));
      const removed = await tx.project.deleteMany({ where: { id, platforms: { none: {} } } });
      if (!removed.count)
        throw new ConflictException('Detach all apps before deleting a project.');
      return { deleted: true };
    });
  }
}
