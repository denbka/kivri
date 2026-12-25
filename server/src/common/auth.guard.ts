import { readScope, Scope } from './scope';
import { Oidc } from '../control/oidc';
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ForbiddenException,
  UnauthorizedException,
  createParamDecorator,
  Logger,
} from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';

export type Principal = {
  id: string;
  name: string;
  role: string;
  scope?: Scope;
  binding?: string;
};
export const Actor = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): Principal => ctx.switchToHttp().getRequest().actor,
);
export const tokenHash = (value: string) => createHash('sha256').update(value).digest('hex');
const operations = [
  'preview',
  'publishModule',
  'release',
  'patchRelease',
  'promote',
  'rollback',
  'save',
  'remove',
  'disableSetting',
  'restoreSetting',
  'setPolicy',
  'setIntegrations',
  'testNotification',
  'retryDelivery',
];
const ciActions = [
  // CI can submit signed artifacts, never edit a live rollout or its safeguards.
  'preview',
  'publishModule',
  'release',
  'history',
  'metrics',
  'list',
  'getPolicy',
  'stats',
  'comparison',
  'recovery',
  'experiment',
  'getIntegrations',
  'deliveries',
  'moduleStatus',
  'planModules',
  'moduleTracks',
  'moduleFile',
  'settingHistory',
  'settingChange',
  'getSettingReview',
];
const adminOnly = [
  'createProject',
  'registerProjectKeys',
  'renameProject',
  'addPlatform',
  'detachPlatform',
  'removeProject',
  'keys',
  'createKey',
  'rotateAccessKey',
  'revokeKey',
  'setSettingReview',
];

@Injectable()
export class AdminAuthGuard implements CanActivate {
  constructor(
    private db: PrismaService,
    private oidc: Oidc,
  ) {}

  private async identify(req: Request): Promise<Principal | null> {
    if (req.header('X-Now-Session')) return this.oidc.identify(req);
    const token = /^Bearer\s+([^\s]+)$/i.exec(req.header('authorization')?.trim() ?? '')?.[1];
    const bootstrap = process.env.ADMIN_ACCESS_KEY;
    const disabled = process.env.DISABLE_BOOTSTRAP_KEY === 'true';
    if (!token || (!disabled && !bootstrap)) return null;
    const hash = tokenHash(token);
    const matches = (value: string) =>
      timingSafeEqual(Buffer.from(hash), Buffer.from(tokenHash(value)));
    if (!disabled && bootstrap && matches(bootstrap))
      return { id: 'bootstrap', name: 'Bootstrap', role: 'admin' };
    if (process.env.CI_ACCESS_KEY && matches(process.env.CI_ACCESS_KEY))
      return { id: 'ci', name: 'CI', role: 'ci' };
    const row = await this.db.accessKey.findUnique({ where: { hash } });
    if (!row || row.revokedAt || (row.expiresAt && row.expiresAt <= new Date())) return null;
    return { id: row.id, name: row.name, role: row.role, scope: readScope(row.scope, row.role) };
  }

  private allowed(actor: Principal, req: Request, action: string) {
    if (actor.role === 'admin') return true;
    if (adminOnly.includes(action)) return false;
    if (actor.scope) {
      const { app, dep, target } = req.params;
      const { deployments, teams } = actor.scope;
      const read = ['GET', 'HEAD'].includes(req.method) || action === 'planModules';
      if (action === 'me') return true;
      if (
        read &&
        ['listApps', 'projects', 'projectCoverage'].includes(action) &&
        actor.role !== 'ci'
      )
        return true;
      if (app !== actor.scope.app) return false;
      if (!dep)
        return read && actor.role !== 'ci' && ['listDeployments', 'getSigning'].includes(action);
      if (
        typeof dep !== 'string' ||
        !deployments.includes(dep) ||
        (target && (typeof target !== 'string' || !deployments.includes(target)))
      )
        return false;

      // Team credentials can submit or endorse a component but never ship the whole app.
      if (teams && !read) {
        if (actor.role === 'approver') return action === 'endorseModule';
        return ['operator', 'ci'].includes(actor.role) && action === 'publishModule';
      }
      if (actor.role === 'ci') return ciActions.includes(action);
    }
    if (actor.role === 'ci') {
      const { app, dep, target } = req.params;
      const scope = (process.env.CI_DEPLOYMENTS ?? '')
        .split(',')
        .map((d) => d.trim())
        .filter(Boolean);
      return (
        action === 'me' ||
        (app === process.env.CI_APP &&
          typeof dep === 'string' &&
          scope.includes(dep) &&
          (!target || (typeof target === 'string' && scope.includes(target))) &&
          ciActions.includes(action))
      );
    }
    if (['GET', 'HEAD'].includes(req.method) || action === 'planModules')
      return ['operator', 'approver', 'viewer'].includes(actor.role);
    if (actor.role === 'approver')
      return ['review', 'reviewSetting', 'confirmStage'].includes(action);
    return actor.role === 'operator' && operations.includes(action);
  }

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<Request & { actor: Principal }>();
    const actor = await this.identify(req);
    const action = context.getHandler().name;
    const allowed = actor && this.allowed(actor, req, action);
    const readOnly =
      ['GET', 'HEAD'].includes(req.method) || action === 'preview' || action === 'planModules';
    if (!allowed || !readOnly || adminOnly.includes(action)) {
      // Write the intent before accepting the mutation. Never retain a query, header or body.
      const audit = await this.db.audit.create({
        data: {
          actor: actor?.id ?? 'anonymous',
          role: actor?.role ?? 'anonymous',
          method: req.method,
          path: req.path.slice(0, 512),
          status: allowed ? 0 : actor ? 403 : 401,
        },
      });
      if (allowed)
        req.res?.once('finish', () => {
          void this.db.audit
            .update({ where: { id: audit.id }, data: { status: req.res!.statusCode } })
            .catch(() => Logger.error('Could not finalize management audit ' + audit.id));
        });
    }
    if (!actor) throw new UnauthorizedException('invalid or missing access key');
    if (!allowed) throw new ForbiddenException('Outside access key scope');
    req.actor = actor;
    return true;
  }
}
