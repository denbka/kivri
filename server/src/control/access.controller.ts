import { parseScope } from '../common/scope';
import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { Actor, AdminAuthGuard, Principal, tokenHash } from '../common/auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { ensure } from '../device/rules';
import { ConfigSigner } from './config-signer';
import { available } from './notifications';

const day = 86400000;
const fields = {
  id: true,
  name: true,
  role: true,
  scope: true,
  createdAt: true,
  expiresAt: true,
  revokedAt: true,
} as const;
function keyView<T extends { scope: string | null }>({ scope, ...record }: T) {
  return { ...record, scope: scope ? JSON.parse(scope) : undefined };
}
const issue = () => 'ncp_' + randomBytes(32).toString('base64url');

@Controller('management')
@UseGuards(AdminAuthGuard)
export class AccessController {
  constructor(
    private db: PrismaService,
    private signer: ConfigSigner,
  ) {}

  @Get('me')
  me(@Actor() actor: Principal) {
    const { configKeyId, configPublicKey } = this.signer;
    return {
      ...actor,
      serverVersion: require('../../package.json').version,
      configKeyId,
      configPublicKey,
      deviceServer: process.env.PUBLIC_BASE_URL || null,
      integrations: available(),
    };
  }

  @Get('audit')
  async audit(
    @Query('limit') n = '100',
    @Query('before') before?: string,
    @Query('after') after?: string,
  ) {
    const take = Number(n);
    ensure(
      typeof n === 'string' && Number.isInteger(take) && take > 0 && take <= 500,
      'limit must be 1..500',
    );
    const read = async (id?: string) => {
      if (id === undefined) return null;
      ensure(typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id), 'Invalid audit cursor');
      const row = await this.db.audit.findUnique({ where: { id } });
      ensure(row, 'Unknown audit cursor');
      return row;
    };
    const [upper, lower] = await Promise.all([read(before), read(after)]);
    return this.db.audit.findMany({
      where: {
        AND: [
          upper
            ? {
                OR: [
                  { createdAt: { lt: upper.createdAt } },
                  { createdAt: upper.createdAt, id: { lt: upper.id } },
                ],
              }
            : {},
          lower
            ? {
                OR: [
                  { createdAt: { gt: lower.createdAt } },
                  { createdAt: lower.createdAt, id: { gt: lower.id } },
                ],
              }
            : {},
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
    });
  }

  @Get('keys')
  async keys() {
    const rows = await this.db.accessKey.findMany({
      select: fields,
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(keyView);
  }

  @Post('keys')
  async createKey(@Body() body: any) {
    const { name, role, expiresAt } = body;
    ensure(
      typeof name === 'string' &&
        /^[a-zA-Z0-9_][a-zA-Z0-9 ._@-]{0,79}$/.test(name) &&
        name.trim() === name,
      'Invalid key name',
    );
    ensure(['admin', 'operator', 'approver', 'viewer', 'ci'].includes(role), 'Invalid role');
    const scope = parseScope(body.scope, role);
    const now = Date.now();
    const expiry = expiresAt == null ? new Date(now + 30 * day) : new Date(expiresAt);
    ensure(
      (expiresAt == null || typeof expiresAt === 'string') &&
        expiry.getTime() > now &&
        expiry.getTime() <= now + 90 * day,
      'Expiry must be a future date within 90 days',
    );
    const token = issue();
    try {
      const row = await this.db.accessKey.create({
        data: {
          name,
          role,
          scope: JSON.stringify(scope),
          hash: tokenHash(token),
          expiresAt: expiry,
        },
        select: fields,
      });
      return { ...keyView(row), token };
    } catch (e: any) {
      if (e.code === 'P2002') throw new ConflictException('Key name already used');
      throw e;
    }
  }

  @Post('keys/:id/rotate')
  async rotateAccessKey(@Param('id') id: string) {
    const token = issue();
    return this.db.$transaction(async (tx) => {
      const previous = await tx.accessKey.findUnique({
        where: { id },
        select: { hash: true, expiresAt: true },
      });
      if (!previous) throw new NotFoundException('Active key not found');
      const now = Date.now();
      const expiresAt = new Date(
        Math.min(previous.expiresAt?.getTime() ?? now + 30 * day, now + 90 * day),
      );
      const changed = await tx.accessKey.updateMany({
        where: {
          id,
          hash: previous.hash,
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        },
        data: { hash: tokenHash(token), expiresAt },
      });
      if (!changed.count) throw new NotFoundException('Active key not found');
      return {
        ...keyView(await tx.accessKey.findUniqueOrThrow({ where: { id }, select: fields })),
        token,
      };
    });
  }

  @Delete('keys/:id')
  async revokeKey(@Param('id') id: string) {
    const changed = await this.db.accessKey.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (!changed.count) throw new NotFoundException('Active key not found');
    return { revoked: true };
  }
}
