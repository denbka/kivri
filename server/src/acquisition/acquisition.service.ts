import { strictMode } from '../device/delivery';
import { matches } from '../device/rules';
import { pseudonym, evaluateStop } from '../device/monitor';
import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import * as semver from 'semver';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateInfo } from '../common/params';
import { StorageService } from '../packages/storage.service';
import { sha256Hex } from '../packages/hash.util';

export interface UpdateCheckParams {
  deploymentKey?: string;
  appVersion?: string;
  packageHash?: string;
  label?: string;
  clientUniqueId?: string;
}

export interface DeployReport {
  deploymentKey?: string;
  appVersion?: string;
  label?: string;
  status?: string;
  clientUniqueId?: string;
  previousLabelOrAppVersion?: string;
  previousDeploymentKey?: string;
}

export interface DownloadReport {
  deploymentKey?: string;
  label?: string;
  clientUniqueId?: string;
}

@Injectable()
export class AcquisitionService {
  private readonly logger = new Logger(AcquisitionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  /**
   * Load a release archive for download. Only blobs referenced by a release
   * are served, and the bytes must still hash to what was recorded at upload.
   */
  async loadBlob(blobId: string): Promise<Buffer> {
    if (strictMode()) throw new NotFoundException();
    const release = await this.prisma.release.findFirst({
      where: { blobId, runtime: null, isDisabled: false, approval: { in: ['none', 'approved'] } },
      select: { blobSha256: true },
    });
    if (!release) throw new NotFoundException('package blob not found');

    const data = await this.storage.read(blobId);
    if (release.blobSha256 && sha256Hex(data) !== release.blobSha256) {
      this.logger.error(`blob ${blobId} sha256 mismatch — refusing to serve`);
      throw new InternalServerErrorException('package blob failed integrity check');
    }
    return data;
  }

  async checkUpdate(params: UpdateCheckParams): Promise<UpdateInfo> {
    const { deploymentKey, appVersion, packageHash, label, clientUniqueId } = params;

    if (!deploymentKey) {
      throw new BadRequestException('deployment_key is required');
    }
    if (!appVersion) {
      throw new BadRequestException('app_version is required');
    }

    const deployment = await this.prisma.deployment.findUnique({
      where: { key: deploymentKey },
      include: {
        app: true,
        releases: { where: { runtime: null }, orderBy: { releasedAt: 'desc' } },
      },
    });
    if (!deployment) {
      throw new NotFoundException('deployment key not found');
    }

    const notAvailable = (extra?: Partial<UpdateInfo>): UpdateInfo => ({
      isAvailable: false,
      isMandatory: false,
      appVersion,
      ...extra,
    });

    if (strictMode()) return notAvailable();
    const enabled = deployment.releases.filter(
      (r) =>
        !r.isDisabled &&
        (r.approval == null || ['none', 'approved'].includes(r.approval)) &&
        !r.runtime &&
        (!deployment.app?.signingPublicKey ||
          (r.signed && r.signingKeyId === deployment.app.signingKeyId)) &&
        matches(JSON.parse(r.audience ?? 'null'), {
          appVersion,
          clientUniqueId: clientUniqueId ?? '',
        }),
    );
    if (enabled.length === 0) return notAvailable();

    // Releases are ordered newest-first; keep only those the running binary can accept.
    const satisfying = enabled.filter((r) => rangeSatisfied(appVersion, r.appVersion));
    const latest = satisfying[0];

    if (!latest) {
      const higher = enabled.find((r) => clientBelowRange(appVersion, r.appVersion));
      if (higher) {
        return notAvailable({
          updateAppVersion: true,
          shouldRunBinaryVersion: true,
          appVersion: higher.appVersion,
        });
      }
      return notAvailable();
    }

    // Already running the newest applicable package.
    if (
      (packageHash && packageHash === latest.packageHash) ||
      (label && label === latest.label)
    ) {
      return notAvailable();
    }

    // Staged rollout: deterministic, sticky per (client, label).
    if (latest.rollout != null && latest.rollout < 100) {
      if (rolloutBucket(clientUniqueId || 'anonymous', latest.label) >= latest.rollout) {
        return notAvailable();
      }
    }

    // Mandatory roll-up: if any applicable release newer than the client's
    // current one is mandatory, this update is mandatory too.
    let isMandatory = latest.isMandatory;
    if (!isMandatory && label) {
      const current = deployment.releases.find((r) => r.label === label);
      if (current) {
        isMandatory = satisfying.some((r) => r.releasedAt > current.releasedAt && r.isMandatory);
      }
    }

    return {
      isAvailable: true,
      isMandatory,
      // The server already checked the semver range. Legacy native loaders
      // persist this string and compare it to the installed binary at launch.
      appVersion,
      packageHash: latest.packageHash,
      label: latest.label,
      packageSize: latest.size,
      description: latest.description || undefined,
      downloadUrl: `${publicBaseUrl()}/v0.1/public/codepush/download/${latest.blobId}`,
      updateAppVersion: false,
    };
  }

  async reportDeploy(body: DeployReport): Promise<void> {
    if (body.status && !['DeploymentSucceeded', 'DeploymentFailed'].includes(body.status)) return;
    const deployment = body.deploymentKey
      ? await this.prisma.deployment.findUnique({
          where: { key: body.deploymentKey },
        })
      : null;

    if (!deployment || strictMode()) return;
    if (
      body.label &&
      !(await this.prisma.release.findFirst({
        where: { deploymentId: deployment.id, label: body.label, runtime: null },
        select: { id: true },
      }))
    )
      return;
    await this.prisma.statusReport.create({
      data: {
        deploymentId: deployment?.id ?? null,
        clientUniqueId: body.clientUniqueId
          ? pseudonym(deployment.id, body.clientUniqueId)
          : null,
        label: body.label ?? null,
        appVersion: body.appVersion ?? null,
        status: body.status ?? null,
        previous: body.previousLabelOrAppVersion ?? body.previousDeploymentKey ?? null,
      },
    });
    if (body.label && body.status && body.clientUniqueId)
      await evaluateStop(this.prisma, deployment, body.label);
  }

  async reportDownload(body: DownloadReport): Promise<void> {
    const deployment = body.deploymentKey
      ? await this.prisma.deployment.findUnique({
          where: { key: body.deploymentKey },
        })
      : null;

    if (!deployment || strictMode()) return;
    if (
      body.label &&
      !(await this.prisma.release.findFirst({
        where: { deploymentId: deployment.id, label: body.label, runtime: null },
        select: { id: true },
      }))
    )
      return;
    await this.prisma.statusReport.create({
      data: {
        deploymentId: deployment?.id ?? null,
        clientUniqueId: body.clientUniqueId
          ? pseudonym(deployment.id, body.clientUniqueId)
          : null,
        label: body.label ?? null,
        status: 'Downloaded',
      },
    });
  }
}

export function publicBaseUrl(): string {
  return (process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || 3000}`).replace(
    /\/+$/,
    '',
  );
}

/** Does the running binary version fall inside a release's target range? */
export function rangeSatisfied(clientVersion: string, range: string): boolean {
  const v = normalizeVersion(clientVersion);
  if (!v) return false;
  if (semver.valid(range)) return semver.eq(v, range);
  try {
    return semver.satisfies(v, range, { includePrerelease: true });
  } catch {
    return false;
  }
}

/** Is the running binary strictly older than everything the range allows? */
export function clientBelowRange(clientVersion: string, range: string): boolean {
  const v = normalizeVersion(clientVersion);
  if (!v) return false;
  try {
    if (semver.valid(range)) return semver.lt(v, range);
    return semver.ltr(v, range);
  } catch {
    return false;
  }
}

function normalizeVersion(input: string): string | null {
  return semver.valid(input) || semver.coerce(input)?.version || null;
}

function rolloutBucket(clientUniqueId: string, label: string): number {
  const digest = createHash('sha256').update(`${clientUniqueId}:${label}`).digest();
  return digest.readUInt32BE(0) % 100;
}
