import { toCamelEnvelope, toSnakeEnvelope } from '../src/common/params';
import { Test } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import {
  AcquisitionService,
  clientBelowRange,
  rangeSatisfied,
} from '../src/acquisition/acquisition.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { StorageService } from '../src/packages/storage.service';

describe('semver range helpers', () => {
  it('rangeSatisfied handles exact versions and ranges', () => {
    expect(rangeSatisfied('1.2.3', '1.2.3')).toBe(true);
    expect(rangeSatisfied('1.2.3', '1.2.4')).toBe(false);
    expect(rangeSatisfied('1.2.3', '>=1.0.0 <2.0.0')).toBe(true);
    expect(rangeSatisfied('2.0.0', '>=1.0.0 <2.0.0')).toBe(false);
    expect(rangeSatisfied('1.2.3', '~1.2.0')).toBe(true);
  });

  it('clientBelowRange detects binaries older than the release target', () => {
    expect(clientBelowRange('1.0.0', '>=2.0.0')).toBe(true);
    expect(clientBelowRange('2.0.0', '>=2.0.0')).toBe(false);
    expect(clientBelowRange('3.0.0', '1.0.0')).toBe(false);
  });
});

describe('AcquisitionService.checkUpdate', () => {
  const now = Date.now();
  const release = (over: Partial<any>) => ({
    id: 'r',
    label: 'v1',
    appVersion: '1.0.0',
    packageHash: 'hash-v1',
    blobId: 'blob-v1',
    size: 10,
    description: null,
    isMandatory: false,
    isDisabled: false,
    rollout: null,
    releasedAt: new Date(now),
    ...over,
  });

  async function build(deployment: any) {
    const prisma = {
      deployment: { findUnique: jest.fn().mockResolvedValue(deployment) },
    } as unknown as PrismaService;
    const moduleRef = await Test.createTestingModule({
      providers: [
        AcquisitionService,
        { provide: PrismaService, useValue: prisma },
        { provide: StorageService, useValue: {} },
      ],
    }).compile();
    return moduleRef.get(AcquisitionService);
  }

  it('404s on an unknown deployment key', async () => {
    const svc = await build(null);
    await expect(
      svc.checkUpdate({ deploymentKey: 'nope', appVersion: '1.0.0' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns the installed version after matching a legacy binary range', async () => {
    const svc = await build({ id: 'd', releases: [release({ appVersion: '1.x' })] });
    for (const appVersion of ['1.0', '1.2.3']) {
      const offer = await svc.checkUpdate({ deploymentKey: 'k', appVersion });
      expect(offer.isAvailable).toBe(true);
      expect(toSnakeEnvelope(offer).update_info.target_binary_range).toBe(appVersion);
      expect(toCamelEnvelope(offer).updateInfo.appVersion).toBe(appVersion);
    }
    const blocked = await svc.checkUpdate({ deploymentKey: 'k', appVersion: '2.0.0' });
    expect(blocked.isAvailable).toBe(false);
  });

  it('offers the newest applicable release', async () => {
    const svc = await build({
      id: 'd',
      releases: [
        release({ label: 'v2', packageHash: 'hash-v2', releasedAt: new Date(now + 1000) }),
        release({ label: 'v1' }),
      ],
    });
    const info = await svc.checkUpdate({
      deploymentKey: 'k',
      appVersion: '1.0.0',
      packageHash: 'hash-v1',
      label: 'v1',
    });
    expect(info.isAvailable).toBe(true);
    expect(info.label).toBe('v2');
    expect(info.downloadUrl).toContain('/download/blob-v1');
  });

  it('reports no update when the client already runs the latest hash', async () => {
    const svc = await build({ id: 'd', releases: [release({})] });
    const info = await svc.checkUpdate({
      deploymentKey: 'k',
      appVersion: '1.0.0',
      packageHash: 'hash-v1',
    });
    expect(info.isAvailable).toBe(false);
  });

  it('skips disabled releases', async () => {
    const svc = await build({
      id: 'd',
      releases: [release({ isDisabled: true })],
    });
    const info = await svc.checkUpdate({
      deploymentKey: 'k',
      appVersion: '1.0.0',
    });
    expect(info.isAvailable).toBe(false);
  });

  it('tells an old binary to update from the store', async () => {
    const svc = await build({
      id: 'd',
      releases: [release({ appVersion: '>=2.0.0' })],
    });
    const info = await svc.checkUpdate({
      deploymentKey: 'k',
      appVersion: '1.0.0',
    });
    expect(info.isAvailable).toBe(false);
    expect(info.updateAppVersion).toBe(true);
  });
});
