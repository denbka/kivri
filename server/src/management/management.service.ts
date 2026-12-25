import {
  prepareComposition,
  reserve,
  reviseComposition,
  assertPlainRelease,
} from '../modules/composition';
import type { Scope } from '../common/scope';
import { requestReview, schedule, withProtection, protectedByDefault } from '../control/rollout';
import { bindKey } from '../modules/keys';
import { ConfigSigner } from '../control/config-signer';
import { outcomes } from '../control/comparison';
import { rollbackAuthorization, assertRollbackData, rollbackChecks } from '../device/saved-data';
import { historyFields, releaseView } from './release-view';
import { recordDecision } from '../control/release-review';
import { audience, ensure, requireRange, normalizeRollout } from '../device/rules';
import { signedMetadata, indexPackage, reusable, strictMode } from '../device/delivery';
import { verifyJwtRs256 } from '../packages/signing.util';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { Prisma, App, Release } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { serializable } from '../prisma/transaction';
import { StorageService } from '../packages/storage.service';
import { inspectPackage, PackageArchive, sha256Hex } from '../packages/hash.util';
import {
  checkPackageSignature,
  keyFingerprint,
  normalizePublicKeyPem,
  parsePublicKey,
} from '../packages/signing.util';

export interface ReleaseInfo {
  bsdiff?: unknown;
  packageHash?: unknown;
  proof?: unknown;
  sequence?: unknown;
  platform?: unknown;
  runtime?: string;
  audience?: unknown;
  appVersion: string;
  description?: string;
  isMandatory?: boolean;
  isDisabled?: boolean;
  rollout?: number | null;
}

export interface ReleasePatch {
  revision?: unknown;
  automation?: unknown;
  audience?: unknown;
  description?: string;
  isMandatory?: boolean;
  isDisabled?: boolean;
  rollout?: number | null;
}

@Injectable()
export class ManagementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly signer: ConfigSigner,
  ) {}

  // ---- apps -------------------------------------------------------------

  async createApp(name: string) {
    name = requireName(name, 'app name');
    try {
      return await this.prisma.app.create({ data: { name } });
    } catch (e) {
      if (isUniqueViolation(e)) {
        throw new ConflictException(`app "${name}" already exists`);
      }
      throw e;
    }
  }

  async listApps(scope?: Scope) {
    const apps = await this.prisma.app.findMany({
      where: scope ? { name: scope.app } : undefined,
      orderBy: { createdAt: 'asc' },
      include: {
        membership: {
          select: { projectId: true, platform: true, project: { select: { name: true } } },
        },
        deployments: {
          where: scope ? { name: { in: scope.deployments } } : undefined,
          select: { name: true, key: true },
        },
      },
    });
    return apps.map(({ signingPublicKey, previousPublicKey, ...app }) => ({
      ...app,
      signingEnabled: !!signingPublicKey,
    }));
  }

  async getSigning(appName: string) {
    const app = await this.findAppOrThrow(appName);
    return {
      app: app.name,
      enabled: !!app.signingPublicKey,
      keyId: app.signingKeyId,
      previousKeyId: app.previousKeyId,
      publicKey: app.signingPublicKey,
    };
  }

  /**
   * Register the RSA public key the app binary trusts. From then on uploads
   * without a valid signature for this key are rejected.
   */
  async setSigningKey(appName: string, pem: string, keepPrevious = false) {
    const app = await this.findAppOrThrow(appName);
    ensure(typeof keepPrevious === 'boolean', 'Invalid keepPrevious');
    if (typeof pem !== 'string' || !pem.trim())
      throw new BadRequestException('publicKey (PEM) is required');
    let key;
    try {
      key = parsePublicKey(pem);
    } catch (e) {
      throw new BadRequestException(`invalid public key: ${(e as Error).message}`);
    }
    ensure(
      this.signer.configKeyId !== keyFingerprint(key),
      'Use separate release and config keys',
    );
    const keyId = keyFingerprint(key);
    if (keyId === app.signingKeyId) return this.getSigning(appName);
    await serializable(this.prisma, async (tx) => {
      await bindKey(tx, keyId, 'release');
      const result = await tx.app.updateMany({
        where: { id: app.id, signingKeyId: app.signingKeyId },
        data: {
          previousPublicKey: keepPrevious ? app.signingPublicKey : null,
          previousKeyId: keepPrevious ? app.signingKeyId : null,
          signingPublicKey: normalizePublicKeyPem(key),
          signingKeyId: keyId,
        },
      });
      if (!result.count)
        throw new ConflictException('Signing key changed. Refresh before rotating.');
    });
    return this.getSigning(appName);
  }

  async retireKey(appName: string) {
    const app = await this.findAppOrThrow(appName);
    await this.prisma.app.update({
      where: { id: app.id },
      data: { previousPublicKey: null, previousKeyId: null },
    });
    return this.getSigning(appName);
  }

  async removeSigningKey(appName: string) {
    ensure(!strictMode(), 'Signing is required in strict mode');
    const app = await this.findAppOrThrow(appName);
    await serializable(this.prisma, async (tx) => {
      ensure(
        !(await tx.moduleTrack.count({ where: { deployment: { appId: app.id } } })),
        'Signing is required for module delivery',
      );
      const result = await tx.app.updateMany({
        where: { id: app.id, signingKeyId: app.signingKeyId },
        data: {
          signingPublicKey: null,
          signingKeyId: null,
          previousPublicKey: null,
          previousKeyId: null,
        },
      });
      if (!result.count)
        throw new ConflictException('Signing key changed. Refresh before removal.');
    });
    return this.getSigning(appName);
  }

  async deleteApp(name: string) {
    const app = await this.prisma.app.findUnique({ where: { name } });
    if (!app) throw new NotFoundException(`app "${name}" not found`);
    const result = await this.prisma.app.deleteMany({ where: { id: app.id, membership: null } });
    if (!result.count)
      throw new ConflictException('Detach this app from its project before deleting it.');
    return { deleted: true };
  }

  // ---- deployments ----------------------------------------------------

  async createDeployment(appName: string, name: string) {
    name = requireName(name, 'deployment name');
    const app = await this.prisma.app.findUnique({ where: { name: appName } });
    if (!app) throw new NotFoundException(`app "${appName}" not found`);

    try {
      return await this.prisma.deployment.create({
        data: { name, appId: app.id, key: generateKey(), protected: protectedByDefault(name) },
      });
    } catch (e) {
      if (isUniqueViolation(e)) {
        throw new ConflictException(`deployment "${name}" already exists for app "${appName}"`);
      }
      throw e;
    }
  }

  async listDeployments(appName: string, scope?: Scope) {
    const app = await this.prisma.app.findUnique({
      where: { name: appName },
      include: {
        deployments: {
          where: scope ? { name: { in: scope.deployments } } : undefined,
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!app) throw new NotFoundException(`app "${appName}" not found`);
    return app.deployments.map(withProtection);
  }

  async getDeployment(appName: string, name: string) {
    const { app: _app, ...deployment } = await this.findDeploymentOrThrow(appName, name);
    return withProtection(deployment);
  }

  async deleteDeployment(appName: string, name: string) {
    const deployment = await this.findDeploymentOrThrow(appName, name);
    await this.prisma.deployment.delete({ where: { id: deployment.id } });
    return { deleted: true };
  }

  /** Issue a new deployment key; binaries holding the old one stop receiving updates. */
  async rotateDeploymentKey(appName: string, name: string) {
    const deployment = await this.findDeploymentOrThrow(appName, name);
    const { app: _app, ...updated } = await this.prisma.deployment.update({
      where: { id: deployment.id },
      data: { key: generateKey() },
      include: { app: true },
    });
    return withProtection(updated);
  }

  // ---- releases ------------------------------------------------------

  async release(
    appName: string,
    deploymentName: string,
    zipBuffer: Buffer,
    info: ReleaseInfo,
    actor: string,
  ) {
    if (!zipBuffer?.length) {
      throw new BadRequestException('missing "package" file upload');
    }
    const appVersion = requireRange(info.appVersion);
    const rollout = normalizeRollout(info.rollout);
    const deployment = await this.findDeploymentOrThrow(appName, deploymentName);

    let archive: PackageArchive;
    try {
      archive = inspectPackage(zipBuffer);
    } catch (e) {
      throw new BadRequestException(`invalid release archive: ${(e as Error).message}`);
    }

    const { packageHash } = archive;
    const signing = this.verifySignature(deployment.app, archive, packageHash);
    ensure(
      info.packageHash == null || info.packageHash === packageHash,
      'Package hash differs from archive',
    );

    const { transport, ...meta } = signedMetadata(
      archive,
      deployment.app,
      deployment.name,
      appVersion,
      info.runtime,
      info,
    );
    const composition = await prepareComposition(
      this.prisma,
      archive,
      appName,
      deployment.id,
      meta.runtime,
      meta.proof,
    );
    const targeting = audience(info.audience);
    const latest = await this.latestRelease(deployment.id);
    if (
      latest &&
      latest.packageHash === packageHash &&
      latest.runtime === (meta.runtime ?? null) &&
      !meta.sequence
    ) {
      throw new ConflictException(`identical package already released as ${latest.label}`);
    }

    if (meta.runtime)
      await this.assertNewer(this.prisma, deployment.id, meta.runtime, meta.sequence);
    const manifest = meta.runtime
      ? await indexPackage(archive, this.prisma, this.storage, transport)
      : null;
    const blobId = await this.storage.save(zipBuffer);
    const release = await serializable(
      this.prisma,
      async (tx) => {
        await this.assertSigningKey(tx, deployment.app);
        await this.assertNewer(tx, deployment.id, meta.runtime, meta.sequence);
        const count = await tx.release.count({
          where: { deploymentId: deployment.id },
        });
        await reserve(tx, deployment.id, meta.runtime, `v${count + 1}`, composition);
        const row = await tx.release.create({
          data: {
            deploymentId: deployment.id,
            label: `v${count + 1}`,
            submittedBy: actor,
            ...(await requestReview(tx, deployment.id, actor, !!composition)),
            composition: composition ? JSON.stringify(composition) : null,
            moduleContract: composition?.mode === 'split' ? composition.contract : null,
            ...meta,
            manifest,
            audience: targeting,
            appVersion,
            packageHash,
            blobId,
            size: zipBuffer.length,
            blobSha256: sha256Hex(zipBuffer),
            signed: signing.signed,
            signingKeyId: signing.keyId,
            description: info.description ?? null,
            isMandatory: info.isMandatory ?? false,
            isDisabled: info.isDisabled ?? false,
            rollout,
            releaseMethod: 'Upload',
          },
        });
        await tx.event.create({
          data: {
            deploymentId: deployment.id,
            type: row.releaseMethod,
            subject: row.label,
            variant: row.isDisabled ? 'off' : (row.rollout ?? 100) + '%',
          },
        });
        return row;
      },
      'Deployment changed during upload. Refresh before retrying.',
    ).catch(async (error) => {
      await this.storage.remove(blobId);
      throw error;
    });

    return releaseView(release, deployment);
  }

  async patchRelease(
    appName: string,
    deploymentName: string,
    label: string,
    patch: ReleasePatch,
    actor: string,
  ) {
    const deployment = await this.findDeploymentOrThrow(appName, deploymentName);
    const release = await this.prisma.release.findUnique({
      where: { deploymentId_label: { deploymentId: deployment.id, label } },
    });
    if (!release) {
      throw new NotFoundException(`release ${label} not found`);
    }

    if (patch.revision !== undefined) {
      ensure(
        Number.isSafeInteger(patch.revision) && Number(patch.revision) > 0,
        'Invalid revision',
      );
      if (patch.revision !== release.revision)
        throw new ConflictException('Release changed, refresh history');
    }
    const data: Prisma.ReleaseUpdateInput = {};
    if (patch.audience !== undefined) data.audience = audience(patch.audience);
    if (patch.isDisabled === false) {
      reusable(release, deployment.app, deployment.name, release.appVersion);
      data.stoppedAt = null;
    }
    if (patch.description !== undefined) data.description = patch.description;
    if (patch.isMandatory !== undefined) data.isMandatory = patch.isMandatory;
    if (patch.isDisabled !== undefined) data.isDisabled = patch.isDisabled;
    if (patch.rollout !== undefined) {
      // The final automatic stage stores 100. Manual releases normally store null.
      // Keep the existing representation when the effective audience is unchanged.
      const requested = normalizeRollout(patch.rollout);
      data.rollout =
        (requested ?? 100) === (release.rollout ?? 100) ? release.rollout : requested;
    }

    if (patch.automation !== undefined) {
      const plan = patch.automation === null ? null : schedule(patch.automation);
      const encoded = plan?.enabled ? JSON.stringify(plan) : null;
      const changed = encoded !== release.automation;
      const expected = changed ? plan?.steps[0] : release.rollout;
      ensure(
        !plan?.enabled ||
          patch.rollout === undefined ||
          (patch.rollout ?? 100) === (expected ?? 100),
        'Do not override an automatic rollout percentage',
      );
      if (changed) {
        data.automation = encoded;
        data.stageStartedAt = plan?.enabled ? new Date() : null;
        if (plan?.enabled) data.rollout = plan.steps[0];
      }
    } else if (
      patch.rollout !== undefined &&
      release.automation &&
      data.rollout !== release.rollout
    ) {
      data.automation = null;
      data.stageStartedAt = null;
    }
    if (
      release.isDisabled &&
      patch.isDisabled === false &&
      release.automation &&
      data.automation !== null
    )
      data.stageStartedAt = new Date();
    if (
      release.automation &&
      data.automation !== null &&
      data.audience !== undefined &&
      data.audience !== release.audience
    )
      data.stageStartedAt = new Date();
    const changesExposure = Object.entries(data).some(
      ([k, v]) =>
        v !== release[k as keyof Release] &&
        !(k === 'isDisabled' && v === true) &&
        !(k === 'automation' && v === null) &&
        !['stageStartedAt', 'stoppedAt'].includes(k),
    );
    if (data.stageStartedAt !== undefined || (data.isDisabled && !release.isDisabled))
      data.guardState = null;
    data.revision = { increment: 1 };
    const updated = await serializable(this.prisma, async (tx) => {
      if (patch.isDisabled === false) await this.assertSigningKey(tx, deployment.app);
      if (changesExposure)
        Object.assign(
          data,
          await requestReview(
            tx,
            deployment.id,
            actor,
            release.approval === 'pending' || release.approval === 'rejected',
          ),
        );
      await reviseComposition(tx, release, changesExposure, data);
      const changed = await tx.release.updateMany({
        where: { id: release.id, revision: release.revision },
        data,
      });
      if (!changed.count) throw new ConflictException('Release changed, refresh history');
      const row = await tx.release.findUniqueOrThrow({ where: { id: release.id } });
      await tx.event.create({
        data: {
          deploymentId: deployment.id,
          type: 'releaseEdited',
          subject: label,
          variant: row.isDisabled ? 'off' : (row.rollout ?? 100) + '%',
        },
      });
      return row;
    });
    return releaseView(updated, deployment);
  }

  async promote(
    appName: string,
    sourceName: string,
    targetName: string,
    overrides: ReleasePatch & {
      appVersion?: string;
      expectedHash?: string;
      expectedLabel?: string;
    },
    actor: string,
  ) {
    const source = await this.findDeploymentOrThrow(appName, sourceName);
    const target = await this.findDeploymentOrThrow(appName, targetName);
    const src = await this.latestRelease(source.id);
    if (!src) {
      throw new NotFoundException(`deployment "${sourceName}" has no releases to promote`);
    }

    if (
      (overrides.expectedHash !== undefined && src.packageHash !== overrides.expectedHash) ||
      (overrides.expectedLabel !== undefined && src.label !== overrides.expectedLabel)
    ) {
      throw new ConflictException(
        'Source release changed. Refresh and verify the release before promoting.',
      );
    }
    ensure(['none', 'approved'].includes(src.approval), 'Source release is not approved');
    ensure(!src.stoppedAt, 'Auto-stopped releases cannot be promoted');
    ensure(source.id !== target.id, 'Choose a different deployment');
    const targetLatest = await this.latestRelease(target.id);
    if (
      targetLatest &&
      targetLatest.packageHash === src.packageHash &&
      targetLatest.runtime === src.runtime &&
      !src.runtime
    ) {
      throw new ConflictException(
        `"${targetName}" already has this package as ${targetLatest.label}`,
      );
    }

    const metadata = reusable(
      src,
      target.app,
      target.name,
      overrides.appVersion ?? src.appVersion,
    );
    if (overrides.audience !== undefined) metadata.audience = audience(overrides.audience);
    const promoted = await serializable(this.prisma, async (tx) => {
      await this.assertSigningKey(tx, target.app);
      await this.assertSource(tx, src);
      await assertPlainRelease(tx, target.id, src);
      await this.assertNewer(tx, target.id, src.runtime, src.sequence);
      const count = await tx.release.count({
        where: { deploymentId: target.id },
      });
      const row = await tx.release.create({
        data: {
          deploymentId: target.id,
          label: `v${count + 1}`,
          submittedBy: actor,
          ...(await requestReview(tx, target.id, actor)),
          appVersion: overrides.appVersion ? requireRange(overrides.appVersion) : src.appVersion,
          ...metadata,
          packageHash: src.packageHash,
          blobId: src.blobId,
          size: src.size,
          blobSha256: src.blobSha256,
          signed: src.signed,
          signingKeyId: src.signingKeyId,
          description:
            overrides.description !== undefined ? overrides.description : src.description,
          isMandatory:
            overrides.isMandatory !== undefined ? overrides.isMandatory : src.isMandatory,
          isDisabled: overrides.isDisabled ?? false,
          rollout: overrides.rollout !== undefined ? normalizeRollout(overrides.rollout) : null,
          releaseMethod: 'Promote',
          originalLabel: src.label,
          originalDeployment: sourceName,
        },
      });
      await tx.event.create({
        data: {
          deploymentId: target.id,
          type: row.releaseMethod,
          subject: row.label,
          variant: row.isDisabled ? 'off' : (row.rollout ?? 100) + '%',
        },
      });
      return row;
    });

    return releaseView(promoted, target);
  }

  async rollback(
    appName: string,
    deploymentName: string,
    targetLabel: string | undefined,
    proof: string | undefined,
    actor: string,
    expectedLabel?: string,
  ) {
    const deployment = await this.findDeploymentOrThrow(appName, deploymentName);
    const deploymentId = deployment.id;
    const { latest, target } = await serializable(this.prisma, async (tx) => {
      // A manifest can dwarf the release metadata. Load only the chosen archive.
      const orderBy = [{ releasedAt: 'desc' }, { id: 'desc' }] as const;
      const recent = await tx.release.findMany({
        where: { deploymentId },
        orderBy: [...orderBy],
        take: 2,
        select: { id: true, runtime: true, appVersion: true, packageHash: true },
      });
      if (recent.length < 2) throw new BadRequestException('nothing to roll back to');
      const [latest] = recent;
      const target = await tx.release.findFirst({
        where: {
          deploymentId,
          ...(targetLabel
            ? { label: targetLabel }
            : {
                isDisabled: false,
                approval: { in: ['none', 'approved'] },
                runtime: latest.runtime,
                appVersion: latest.appVersion,
                packageHash: { not: latest.packageHash },
              }),
        },
        orderBy: [...orderBy],
      });
      return { latest, target };
    });
    if (!target) {
      throw new NotFoundException(
        targetLabel
          ? `release ${targetLabel} not found`
          : 'No earlier compatible release is available for rollback',
      );
    }

    ensure(['none', 'approved'].includes(target.approval), 'Target release is not approved');
    ensure(target.id !== latest.id, 'Select an earlier release');
    let grant: ReturnType<typeof rollbackAuthorization> | undefined;
    if (target.runtime) {
      ensure(
        typeof proof === 'string' && deployment.app.signingPublicKey,
        'Signed rollback requires a fresh signed authorization',
      );
      try {
        const claims: any = verifyJwtRs256(
          proof,
          parsePublicKey(deployment.app.signingPublicKey),
        );
        ensure(claims.contentHash === target.packageHash, 'Wrong package');
        grant = rollbackAuthorization(target, claims.ota);
        target.proof = proof;
        target.signingKeyId = deployment.app.signingKeyId;
        target.sequence = claims.ota.sequence;
      } catch (error) {
        if (error instanceof BadRequestException) throw error;
        throw new BadRequestException('Invalid rollback authorization');
      }
    }
    const metadata = reusable(target, deployment.app, deployment.name, target.appVersion);
    const rolled = await serializable(this.prisma, async (tx) => {
      // Check in the write transaction too. Another release can land while signing.
      if (expectedLabel !== undefined) {
        const head = await tx.release.findFirst({
          where: { deploymentId },
          orderBy: [{ releasedAt: 'desc' }, { id: 'desc' }],
          select: { label: true },
        });
        if (head?.label !== expectedLabel)
          throw new ConflictException('Release changed, refresh history');
      }
      await this.assertSigningKey(tx, deployment.app);
      await this.assertSource(tx, target);
      if (grant) await assertRollbackData(tx, target, grant);
      await assertPlainRelease(tx, deployment.id, target);
      await this.assertNewer(tx, deployment.id, target.runtime, target.sequence);
      const count = await tx.release.count({
        where: { deploymentId: deployment.id },
      });
      const row = await tx.release.create({
        data: {
          deploymentId: deployment.id,
          label: `v${count + 1}`,
          submittedBy: actor,
          ...(await requestReview(tx, deployment.id, actor)),
          appVersion: target.appVersion,
          ...metadata,
          packageHash: target.packageHash,
          blobId: target.blobId,
          size: target.size,
          blobSha256: target.blobSha256,
          signed: target.signed,
          signingKeyId: target.signingKeyId,
          description: `Rollback to ${target.label}`,
          isMandatory: true,
          isDisabled: false,
          rollout: null,
          releaseMethod: 'Rollback',
          originalLabel: target.label,
        },
      });
      await tx.event.create({
        data: {
          deploymentId: deployment.id,
          type: row.releaseMethod,
          subject: row.label,
          variant: row.isDisabled ? 'off' : (row.rollout ?? 100) + '%',
        },
      });
      return row;
    });

    return releaseView(rolled, deployment);
  }

  async protection(appName: string, name: string, value: boolean) {
    ensure(typeof value === 'boolean', 'Expected protected boolean');
    const d = await this.findDeploymentOrThrow(appName, name);
    await this.prisma.deployment.update({ where: { id: d.id }, data: { protected: value } });
    return { protected: value };
  }

  async confirmStage(
    app: string,
    dep: string,
    label: string,
    actor: string,
    role: string,
    revision: number,
  ) {
    ensure(Number.isSafeInteger(revision) && revision > 0, 'Expected release revision');
    const d = await this.findDeploymentOrThrow(app, dep);
    return serializable(this.prisma, async (tx) => {
      const r = await tx.release.findUnique({
        where: { deploymentId_label: { deploymentId: d.id, label } },
      });
      if (
        !r ||
        r.revision !== revision ||
        !['none', 'approved'].includes(r.approval) ||
        r.isDisabled ||
        !r.automation ||
        !r.stageStartedAt
      )
        throw new ConflictException('Refresh the active release');
      if ([r.submittedBy, r.requestedBy].includes(actor))
        throw new ForbiddenException('Independent review required');
      const plan = schedule(JSON.parse(r.automation));
      const next = plan.steps.find((n) => n > (r.rollout ?? 100));
      ensure(
        plan.enabled && next && next > plan.autoLimit,
        'This stage does not need confirmation',
      );
      const createdAt = new Date();
      await tx.event.create({
        data: {
          deploymentId: d.id,
          subject: label,
          type: 'stageConfirmed',
          variant: String(revision),
          createdAt,
        },
      });
      await tx.audit.create({
        data: {
          actor,
          role,
          method: 'CONFIRM',
          status: 200,
          path:
            '/management/apps/' +
            encodeURIComponent(app) +
            '/deployments/' +
            encodeURIComponent(dep) +
            '/release/' +
            label,
          detail: JSON.stringify({ revision, next }),
          createdAt,
        },
      });
      return { revision, next, expiresAt: new Date(+createdAt + 15 * 60000) };
    });
  }

  async review(
    app: string,
    dep: string,
    label: string,
    actor: string,
    decision: string,
    revision: number,
  ) {
    ensure(
      ['approve', 'reject'].includes(decision) && Number.isSafeInteger(revision) && revision > 0,
      'Expected approve or reject and a revision',
    );
    const d = await this.findDeploymentOrThrow(app, dep);
    return serializable(this.prisma, async (tx) => {
      const r = await tx.release.findUnique({
        where: { deploymentId_label: { deploymentId: d.id, label } },
      });
      if (!r) throw new NotFoundException('Release not found');
      if (r.requestedBy === actor || r.submittedBy === actor)
        throw new ForbiddenException('Review requires a different identity');
      if (r.approval !== 'pending' || r.revision !== revision)
        throw new ConflictException('Refresh the pending release');
      if (decision === 'approve') {
        await this.assertSigningKey(tx, d.app);
        reusable(r, d.app, d.name, r.appVersion);
      }
      await recordDecision(
        tx,
        r,
        actor,
        decision === 'approve' ? { decision: 'approve' } : { decision: 'reject' },
      );
      return releaseView(await tx.release.findUniqueOrThrow({ where: { id: r.id } }), d);
    });
  }

  async history(appName: string, deploymentName: string, includeStage = false) {
    const deployment = await this.findDeploymentOrThrow(appName, deploymentName);
    const releases = await this.prisma.release.findMany({
      where: { deploymentId: deployment.id },
      orderBy: [{ releasedAt: 'desc' }, { id: 'desc' }],
      select: historyFields,
    });
    // One idempotent runtimeFailure event per installation and release.
    // Avoid loading installation IDs or querying once per row of history.
    const incidents =
      includeStage && releases.length
        ? await this.prisma.event.groupBy({
            by: ['subject'],
            where: { deploymentId: deployment.id, type: 'runtimeFailure' },
            _count: { _all: true },
          })
        : [];
    const counts = new Map(incidents.map((r) => [r.subject, r._count._all]));
    const rows = releases.map((r) => releaseView(r, deployment));
    const checks = rollbackChecks(rows);
    const history = rows.map((r) => ({
      ...r,
      rollbackData: checks.get(r.label),
      ...(counts.has(r.label) && { runtimeFailures: counts.get(r.label) }),
    }));
    const head = history[0];
    // Match the worker's distinct-device window, not the dashboard's reporting period.
    // Only the latest release screen requests it. Freeze the window at an automatic stop.
    if (
      !includeStage ||
      !head?.automation?.enabled ||
      !head.stageStartedAt ||
      (head.isDisabled && !head.stoppedAt) ||
      !['approved', 'none'].includes(head.approval)
    )
      return history;
    const until = head.stoppedAt ?? new Date();
    const [sample] = await outcomes(
      this.prisma,
      deployment.id,
      [head.label],
      head.stageStartedAt,
      until,
      { intervalMinutes: head.automation.intervalMinutes },
    );
    const stageReport = {
      until,
      devices: sample?.devices ?? 0,
      observed: sample?.observed ?? 0,
      failed: sample?.failed ?? 0,
      downloads: sample?.downloads ?? 0,
    };
    return [{ ...head, stageReport }, ...history.slice(1)];
  }

  async metrics(appName: string, deploymentName: string) {
    const deployment = await this.findDeploymentOrThrow(appName, deploymentName);
    const grouped = await this.prisma.statusReport.groupBy({
      by: ['status'],
      where: { deploymentId: deployment.id },
      _count: { _all: true },
    });
    const counts: Record<string, number> = {};
    for (const g of grouped) {
      counts[g.status ?? 'unknown'] = g._count._all;
    }
    return {
      deployment: deployment.name,
      downloaded: counts['Downloaded'] ?? 0,
      installed: counts['DeploymentSucceeded'] ?? 0,
      failed: counts['DeploymentFailed'] ?? 0,
      raw: counts,
    };
  }

  // ---- internals ---------------------------------------------------

  private async assertSigningKey(tx: Prisma.TransactionClient, expected: App) {
    const current = await tx.app.findUnique({
      where: { id: expected.id },
      select: { signingKeyId: true },
    });
    if (!current || current.signingKeyId !== expected.signingKeyId)
      throw new ConflictException('Signing key changed. Refresh before retrying.');
  }

  private async assertSource(tx: Prisma.TransactionClient, source: Release) {
    const current = await tx.release.findUnique({
      where: { id: source.id, revision: source.revision },
      select: { approval: true },
    });
    if (!current || !['none', 'approved'].includes(current.approval))
      throw new ConflictException('Source release changed. Refresh before retrying.');
  }

  private async assertNewer(
    tx: Prisma.TransactionClient,
    deploymentId: string,
    runtime?: string | null,
    sequence?: number | null,
  ) {
    if (!runtime) return;
    const max = await tx.release.aggregate({
      where: { deploymentId, runtime },
      _max: { sequence: true },
    });
    ensure(
      sequence && sequence > (max._max.sequence ?? 0),
      'Sequence must increase within the deployment and runtime',
    );
  }

  private async findAppOrThrow(appName: string) {
    const app = await this.prisma.app.findUnique({ where: { name: appName } });
    if (!app) throw new NotFoundException(`app "${appName}" not found`);
    return app;
  }

  private async findDeploymentOrThrow(appName: string, deploymentName: string) {
    const app = await this.findAppOrThrow(appName);
    const deployment = await this.prisma.deployment.findUnique({
      where: { appId_name: { appId: app.id, name: deploymentName } },
      include: { app: true },
    });
    if (!deployment) {
      throw new NotFoundException(
        `deployment "${deploymentName}" not found for app "${appName}"`,
      );
    }
    return withProtection(deployment);
  }

  /**
   * Enforce the app's signing policy on an uploaded archive. With a key
   * registered, only packages whose JWT verifies against it are accepted; a
   * signature present on an app without a key is recorded as unverified.
   */
  private verifySignature(app: App, zipBuffer: PackageArchive, packageHash: string) {
    if (!app.signingPublicKey) return { signed: false, keyId: null };

    const result = checkPackageSignature(
      zipBuffer,
      packageHash,
      parsePublicKey(app.signingPublicKey),
    );
    if (result.status === 'unsigned') {
      throw new BadRequestException(
        `app "${app.name}" requires signed releases: archive has no CodePush/.codepushrelease ` +
          '(release with --private-key-path)',
      );
    }
    if (result.status === 'invalid') {
      throw new BadRequestException(`release signature rejected: ${result.reason}`);
    }
    return { signed: true, keyId: app.signingKeyId };
  }

  private latestRelease(deploymentId: string) {
    return this.prisma.release.findFirst({
      where: { deploymentId },
      orderBy: [{ releasedAt: 'desc' }, { id: 'desc' }],
    });
  }
}

// ---- helpers --------------------------------------------------------

export function generateKey(): string {
  return randomBytes(32).toString('base64url');
}

export function requireName(name: string, what: string): string {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed || trimmed === '.' || trimmed === '..')
    throw new BadRequestException(`${what} is required`);
  if (!/^[\w .-]{1,100}$/.test(trimmed)) {
    throw new BadRequestException(`${what} contains invalid characters`);
  }
  return trimmed;
}

function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
}
