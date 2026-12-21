import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  HttpCode,
  Post,
  Put,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { isUtf8 } from 'node:buffer';
import { Actor, AdminAuthGuard, Principal } from '../common/auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { serializable } from '../prisma/transaction';
import { ConfigSigner } from '../control/config-signer';
import { recordDecision } from '../control/release-review';
import { StorageService } from '../packages/storage.service';
import { keyFingerprint, parsePublicKey } from '../packages/signing.util';
import { sha256Hex } from '../packages/hash.util';
import { ensure, object } from '../device/rules';
import {
  artifactView,
  config,
  Config,
  dependencies,
  maxModuleSize,
  policyHash,
  runtimeId,
  verifyArtifact,
} from './catalog';
import { bindPolicyKeys } from './keys';
import { Composition, trackWhere } from './composition';

@Controller('management/apps/:app/deployments/:dep/modules')
@UseGuards(AdminAuthGuard)
export class ModulesController {
  constructor(
    private db: PrismaService,
    private storage: StorageService,
    private signer: ConfigSigner,
  ) {}

  private async deployment(p: any) {
    const row = await this.db.deployment.findFirst({
      where: { name: p.dep, app: { name: p.app } },
      include: { app: true },
    });
    if (!row) throw new NotFoundException('Deployment not found');
    return row;
  }

  private async track(p: any) {
    const d = await this.deployment(p);
    const track = await this.db.moduleTrack.findUnique({
      where: trackWhere(d.id, runtimeId(p.runtime)),
    });
    if (!track) throw new NotFoundException('Module policy not found');
    return track;
  }

  @Get()
  async moduleTracks(@Param() p: any) {
    const deploymentId = (await this.deployment(p)).id;
    const tracks = await this.db.moduleTrack.findMany({
      where: { deploymentId },
      orderBy: { runtime: 'asc' },
    });
    return tracks.map(({ runtime, revision, head, pending, config }) => {
      const { mode, platform, contract } = JSON.parse(config);
      return { runtime, revision, head, pending, mode, platform, contract };
    });
  }

  @Get(':runtime')
  async moduleStatus(@Param() p: any, @Query('before') before?: string) {
    const track = await this.track(p);
    const { runtime, revision, head, pending, deploymentId } = track;
    const approved = head
      ? await this.db.release.findFirst({ where: { deploymentId, runtime, sequence: head } })
      : null;
    ensure(
      before === undefined ||
        (typeof before === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(before)),
      'Invalid artifact cursor',
    );
    const versions = await this.db.moduleArtifact.findMany({
      where: { trackId: track.id, ...(before ? { id: { lt: before } } : {}) },
      orderBy: { id: 'desc' },
      take: 101,
    });
    return {
      runtime,
      revision,
      head,
      pending,
      config: JSON.parse(track.config),
      current: JSON.parse(approved?.composition ?? 'null'),
      label: approved?.label ?? null,
      artifacts: versions.slice(0, 100).map(artifactView),
      next: versions.length > 100 ? versions[99].id : null,
    };
  }

  // Compile a source-free version lock for CI. Signing still verifies every
  // selected proof and payload against the locally reviewed team keys.
  @Post(':runtime/plan')
  @HttpCode(200)
  async planModules(@Param() p: any, @Body() input: unknown) {
    const track = await this.track(p);
    ensure(
      object(input) && object(input.versions) && Object.keys(input.versions).length <= 32,
      'Expected a map of module versions',
    );
    if (track.pending || input.base !== track.head || input.policyRevision !== track.revision)
      throw new ConflictException('Refresh the approved composition and policy before signing');
    const policy: Config = JSON.parse(track.config);
    const requested = Object.keys(input.versions)
      .sort()
      .map((name) => {
        const version = input.versions[name];
        ensure(
          Object.prototype.hasOwnProperty.call(policy.modules, name) &&
            typeof version === 'string' &&
            version.length <= 80,
          'Unknown module or version',
        );
        return { name, version };
      });
    const versions = requested.length
      ? await this.db.moduleArtifact.findMany({
          where: { trackId: track.id, OR: requested },
        })
      : [];
    const items = requested.map(({ name, version }) => {
      const row = versions.find((row) => row.name === name && row.version === version);
      ensure(row, 'Unknown module version for ' + name);
      const item = verifyArtifact(policy, p.app, track.runtime, name, row.proof);
      ensure(item.version === version && item.hash === row.hash, 'Invalid stored module proof');
      return item;
    });
    dependencies(items);
    const modules = Object.fromEntries(
      items.map(({ name, version, hash, proof }) => [
        name,
        { version, hash, proofHash: sha256Hex(proof) },
      ]),
    );
    return {
      app: p.app,
      deployment: p.dep,
      runtime: track.runtime,
      base: track.head,
      policyRevision: track.revision,
      policyHash: policyHash(policy),
      modules,
    };
  }

  @Put(':runtime')
  async modulePolicy(@Param() p: any, @Body() b: any, @Actor() actor: Principal) {
    const d = await this.deployment(p);
    const runtime = runtimeId(p.runtime);
    ensure(
      d.app.signingKeyId && this.signer.configKeyId,
      'Register distinct release and configuration keys first',
    );
    const policy = config(b?.config, [
      this.signer.configKeyId,
      d.app.signingKeyId,
      d.app.previousKeyId,
    ]);
    const encoded = JSON.stringify(policy);
    ensure(
      Number.isSafeInteger(b.revision) && b.revision >= 0,
      'Pass current policy revision or 0 to create',
    );
    const where = trackWhere(d.id, runtime);
    await serializable(this.db, async (tx) => {
      const app = await tx.app.findUniqueOrThrow({
        where: { id: d.appId },
        select: { signingKeyId: true },
      });
      ensure(app.signingKeyId, 'Signing is required for module delivery');
      await bindPolicyKeys(tx, policy);
      const current = await tx.moduleTrack.findUnique({ where });
      if (!current) {
        if (b.revision !== 0) throw new ConflictException('Unknown policy revision');
        const releases = { deploymentId: d.id, runtime };
        if (policy.mode === 'split')
          ensure(
            !(await tx.release.count({ where: releases })),
            'Use a fresh binary runtime for split delivery',
          );
        const pending = await tx.release.count({ where: { ...releases, approval: 'pending' } });
        ensure(!pending, 'Resolve pending releases before adoption');
        const previous = await tx.release.findFirst({
          where: { ...releases, approval: { in: ['none', 'approved'] } },
          orderBy: { sequence: 'desc' },
        });

        ensure(
          !previous || previous.isDisabled || (previous.rollout ?? 100) === 100,
          'Finish or pause the current rollout before adoption',
        );
        if (previous?.proof) {
          const claims = JSON.parse(
            Buffer.from(previous.proof.split('.')[1], 'base64url').toString('utf8'),
          );
          ensure(
            claims.ota.platform === policy.platform,
            'Match the platform of the current runtime',
          );
        }
        await tx.moduleTrack.create({
          data: { deploymentId: d.id, runtime, config: encoded, head: previous?.sequence ?? 0 },
        });
      } else {
        const original: Config = JSON.parse(current.config);
        ensure(
          policy.mode === original.mode &&
            policy.contract === original.contract &&
            policy.platform === original.platform,
          'Change the runtime for a new mode, platform or host contract',
        );
        const changed = await tx.moduleTrack.updateMany({
          where: { id: current.id, revision: b.revision, pending: null },
          data: { config: encoded, revision: { increment: 1 } },
        });
        if (!changed.count)
          throw new ConflictException('Refresh the policy and resolve any pending reviews');
      }
      await tx.audit.create({
        data: {
          actor: actor.id,
          role: actor.role,
          method: 'POLICY',
          status: 200,
          path: '/modules/' + d.id + '/' + runtime,
          detail: JSON.stringify({ revision: b.revision + 1, digest: policyHash(policy) }),
        },
      });
    });
    return this.moduleStatus(p);
  }

  @Post(':runtime/artifacts/:name')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: maxModuleSize, fields: 1, files: 1 } }),
  )
  async publishModule(
    @Param() p: any,
    @Actor() actor: Principal,
    @Body('proof') proof: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    const track = await this.track(p);
    const policy: Config = JSON.parse(track.config);
    const module = verifyArtifact(policy, p.app, p.runtime, p.name, proof);
    if (actor.role !== 'admin' && !actor.scope?.teams?.includes(policy.modules[p.name].team))
      throw new ForbiddenException('Use credentials for the owning team');
    if (policy.mode === 'split') {
      ensure(
        file &&
          file.size > 0 &&
          isUtf8(file.buffer) &&
          !file.buffer.includes(0) &&
          sha256Hex(file.buffer) === module.hash,
        'Expected matching UTF-8 module source',
      );
    } else ensure(!file, 'Only publish the signed source digest for bundled modules');

    const blobId = file ? await this.storage.save(file.buffer) : null;
    try {
      const row = await serializable(
        this.db,
        async (tx) => {
          const current = await tx.moduleTrack.findUniqueOrThrow({ where: { id: track.id } });
          if (current.revision !== track.revision)
            throw new ConflictException('The module policy changed');
          return tx.moduleArtifact.create({
            data: {
              trackId: track.id,
              name: p.name,
              version: module.version,
              hash: module.hash,
              proof,
              keyId: keyFingerprint(parsePublicKey(module.publicKey)),
              size: file?.size ?? 0,
              blobId,
              actor: actor.id,
            },
          });
        },
        'Version already registered. Publish a new version.',
      );
      return artifactView(row);
    } catch (error) {
      if (blobId) await this.storage.remove(blobId);
      throw error;
    }
  }

  @Get(':runtime/artifacts/:name/:version')
  async moduleFile(@Param() p: any, @Actor() actor: Principal) {
    const track = await this.track(p);
    const policy: Config = JSON.parse(track.config);
    if (actor.scope?.teams && !actor.scope.teams.includes(policy.modules[p.name]?.team))
      throw new ForbiddenException(
        'Module source is restricted to its team and deployment-wide readers',
      );
    const row = await this.db.moduleArtifact.findUnique({
      where: { trackId_name_version: { trackId: track.id, name: p.name, version: p.version } },
    });
    if (!row) throw new NotFoundException('Module version not found');
    const bytes = row.blobId ? await this.storage.read(row.blobId) : null;
    ensure(!bytes || sha256Hex(bytes) === row.hash, 'Module storage digest mismatch');
    return { ...artifactView(row), source: bytes?.toString('base64') };
  }

  @Post(':runtime/review/:label')
  async endorseModule(@Param() p: any, @Actor() actor: Principal, @Body() b: any) {
    ensure(
      object(b) &&
        Object.keys(b).every((key) => ['team', 'revision', 'decision'].includes(key)) &&
        typeof b.team === 'string' &&
        Number.isSafeInteger(b.revision),
      'Specify the owner team and release revision',
    );
    const decision = b.decision === undefined ? 'approve' : b.decision;
    ensure(decision === 'approve' || decision === 'reject', 'Expected approve or reject');
    if (!actor.scope?.teams?.includes(b.team) || actor.role !== 'approver')
      throw new ForbiddenException('Use a code owner review credential');
    const track = await this.track(p);
    return serializable(this.db, async (tx) => {
      const release = await tx.release.findUnique({
        where: { deploymentId_label: { deploymentId: track.deploymentId, label: p.label } },
      });
      if (
        track.pending !== p.label ||
        !release?.composition ||
        release.runtime !== track.runtime ||
        release.approval !== 'pending' ||
        release.revision !== b.revision
      )
        throw new ConflictException('Refresh the pending release');
      const c: Composition = JSON.parse(release.composition);
      if (!c.requiredTeams.includes(b.team) || c.approvals.some((x) => x.team === b.team))
        throw new ConflictException('No outstanding approval for this team');
      if (
        [release.submittedBy, release.requestedBy].includes(actor.id) ||
        c.approvals.some((x) => x.actor === actor.id) ||
        c.modules.some((x) => x.publisher === actor.id && c.changed.includes(x.name))
      )
        throw new ForbiddenException('Choose an independent reviewer');
      if (decision === 'reject') {
        await recordDecision(tx, release, actor.id, { decision, team: b.team });
        return {
          label: p.label,
          revision: release.revision + 1,
          approvals: c.approvals,
          rejectedTeam: b.team,
        };
      }
      c.approvals.push({ team: b.team, actor: actor.id });
      const updated = await tx.release.updateMany({
        where: { id: release.id, revision: release.revision, approval: 'pending' },
        data: { revision: { increment: 1 }, composition: JSON.stringify(c) },
      });
      if (!updated.count) throw new ConflictException('This release was already reviewed');
      await tx.event.create({
        data: {
          deploymentId: track.deploymentId,
          type: 'ownerApproved',
          subject: p.label,
          variant: b.team,
        },
      });
      return { label: p.label, revision: release.revision + 1, approvals: c.approvals };
    });
  }
}
