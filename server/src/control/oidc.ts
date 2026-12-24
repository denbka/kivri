import { parseScope, readScope, Scope } from '../common/scope';
import {
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Injectable,
  NotFoundException,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import * as client from 'openid-client';
import { PrismaService } from '../prisma/prisma.service';
import type { Principal } from '../common/auth.guard';

const flowName = '__Host-now-flow';
const sessionName = '__Host-now-session';
const sessionLimit = 5 * 60 * 1000;
const cookieOpts = { httpOnly: true, secure: true, sameSite: 'lax' as const, path: '/' };
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const cookie = (req: Request, name: string) => {
  const parts = (req.headers.cookie ?? '')
    .split(';')
    .map((v) => v.trim())
    .filter((v) => v.startsWith(name + '='));
  if (parts.length !== 1) return;
  const token = parts[0].slice(name.length + 1);
  return /^[\w-]{43,128}$/.test(token) ? token : undefined;
};
const roles = new Set(['viewer', 'operator', 'approver', 'admin']);

type Grant = { role: string; scope?: Scope };

function readGrant(value: unknown): Grant {
  if (typeof value === 'string' && roles.has(value)) return { role: value };
  const item = value as Grant;
  if (
    !item ||
    !roles.has(item.role) ||
    !item.scope ||
    Object.keys(item).some((k) => !['role', 'scope'].includes(k))
  )
    throw new Error('Invalid scoped OIDC role');
  return { role: item.role, scope: parseScope(item.scope, item.role) };
}

function configuration() {
  const {
    OIDC_ISSUER: issuer,
    OIDC_CLIENT_ID: id,
    OIDC_CLIENT_SECRET: secret,
    OIDC_ADMIN_ORIGIN: admin,
    OIDC_GROUP_ROLES: mapping,
  } = process.env;
  if (![issuer, id, secret, admin, mapping].some(Boolean)) return null;
  if (!issuer || !id || !secret || !admin || !mapping)
    throw new Error('Provide all five OIDC settings or leave them all unset');
  let provider: URL, groups: Record<string, Grant>, origin: URL;
  try {
    provider = new URL(issuer);
    origin = new URL(admin);
    const raw = JSON.parse(mapping);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error();
    groups = Object.fromEntries(Object.entries(raw).map(([key, role]) => [key, readGrant(role)]));
  } catch {
    throw new Error('Invalid OIDC issuer, admin origin or group mapping');
  }
  const testing =
    process.env.NODE_ENV === 'test' &&
    provider.protocol === 'http:' &&
    ['127.0.0.1', '[::1]'].includes(provider.hostname);
  if (
    (provider.protocol !== 'https:' && !testing) ||
    provider.username ||
    provider.password ||
    provider.search ||
    provider.hash ||
    origin.protocol !== 'https:' ||
    origin.origin !== admin
  )
    throw new Error('Use an HTTPS issuer and an HTTPS admin origin without a trailing slash');
  if (
    !groups ||
    Array.isArray(groups) ||
    typeof groups !== 'object' ||
    !Object.keys(groups).length ||
    !Object.entries(groups).every(([key, grant]) => key.trim() && roles.has(grant.role))
  )
    throw new Error('Set OIDC_GROUP_ROLES to a JSON object mapping groups to roles');
  // Include session policy so a shorter lifetime also retires older cookies.
  const realm = createHmac('sha256', secret)
    .update(JSON.stringify([issuer, id, admin, groups, sessionLimit]))
    .digest('hex');
  return {
    provider,
    id,
    secret,
    groups,
    admin,
    testing,
    realm,
    redirect: admin + '/api/auth/oidc/callback',
  };
}

@Injectable()
export class Oidc {
  private readonly config = configuration();
  private discovery?: Promise<client.Configuration>;

  constructor(private db: PrismaService) {}
  get enabled() {
    return !!this.config;
  }

  private settings() {
    if (!this.config) throw new NotFoundException('SSO is disabled');
    return this.config;
  }

  private async provider() {
    const c = this.settings();
    if (!this.discovery) {
      this.discovery = client
        .discovery(
          c.provider,
          c.id,
          {
            id_token_signed_response_alg: 'RS256',
            redirect_uris: [c.redirect],
            response_types: ['code'],
          },
          client.ClientSecretBasic(c.secret),
          {
            timeout: 8,
            execute: c.testing ? [client.allowInsecureRequests] : [],
          },
        )
        .then((conf) => {
          const metadata = conf.serverMetadata();
          for (const endpoint of [
            metadata.authorization_endpoint,
            metadata.token_endpoint,
            metadata.jwks_uri,
          ]) {
            if (!endpoint) throw new Error('Incomplete provider metadata');
            const url = new URL(endpoint);
            if (
              url.username ||
              url.password ||
              url.hash ||
              (c.testing ? url.origin !== c.provider.origin : url.protocol !== 'https:')
            )
              throw new Error('Invalid provider endpoint');
          }
          if (metadata.issuer !== c.provider.href && metadata.issuer !== c.provider.origin)
            throw new Error('Unexpected issuer');
          if (
            metadata.code_challenge_methods_supported &&
            !metadata.code_challenge_methods_supported.includes('S256')
          )
            throw new Error('S256 required');
          client.enableNonRepudiationChecks(conf);
          return conf;
        });
    }
    try {
      return await this.discovery;
    } catch {
      this.discovery = undefined;
      throw new ServiceUnavailableException('SSO provider unavailable');
    }
  }

  // The verifier remains in an HTTP-only cookie. State and nonce are independently
  // derived from it so no reusable credentials are kept in the database.
  private bind(verifier: string, part: 'state' | 'nonce') {
    return createHmac('sha256', this.settings().secret)
      .update(part + '\0' + verifier)
      .digest('base64url');
  }

  async start(res: Response) {
    const c = this.settings();
    const provider = await this.provider();
    const verifier = client.randomPKCECodeVerifier();
    const state = this.bind(verifier, 'state');
    const nonce = this.bind(verifier, 'nonce');
    const url = client.buildAuthorizationUrl(provider, {
      redirect_uri: c.redirect,
      response_type: 'code',
      scope: 'openid',
      state,
      nonce,
      code_challenge: await client.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
    });
    const maxAge = 5 * 60 * 1000;
    await this.db.oidcSession.create({
      data: {
        hash: digest(state),
        actor: 'pending',
        role: 'pending',
        realm: c.realm,
        expiresAt: new Date(Date.now() + maxAge),
      },
    });
    res.cookie(flowName, verifier, { ...cookieOpts, maxAge });
    res.redirect(302, url.href);
  }

  async callback(req: Request, res: Response) {
    const c = this.settings();
    const verifier = cookie(req, flowName);
    res.clearCookie(flowName, cookieOpts);
    if (!verifier) throw new UnauthorizedException('Missing login session');
    const state = this.bind(verifier, 'state');
    const url = new URL(c.redirect);
    url.search = new URL(req.originalUrl, c.admin).search;
    if (
      url.searchParams.getAll('state').length !== 1 ||
      url.searchParams.get('state') !== state ||
      url.searchParams.getAll('code').length !== 1 ||
      url.searchParams.has('error')
    )
      throw new UnauthorizedException('Invalid login response');
    const used = await this.db.oidcSession.deleteMany({
      where: {
        hash: digest(state),
        role: 'pending',
        realm: c.realm,
        expiresAt: { gt: new Date() },
      },
    });
    if (!used.count) throw new UnauthorizedException('Login expired or already used');
    const provider = await this.provider();
    const result = await client
      .authorizationCodeGrant(provider, url, {
        expectedNonce: this.bind(verifier, 'nonce'),
        expectedState: state,
        pkceCodeVerifier: verifier,
        idTokenExpected: true,
      })
      .catch(() => {
        throw new UnauthorizedException('Could not validate identity');
      });
    const claims = result.claims();
    if (
      !claims?.sub ||
      typeof claims.sub !== 'string' ||
      !Number.isSafeInteger(claims.exp) ||
      claims.exp * 1000 <= Date.now() ||
      !Number.isSafeInteger(claims.iat) ||
      claims.iat * 1000 > Date.now() + 60000
    )
      throw new UnauthorizedException('Invalid or expired identity');
    const memberships = Array.isArray(claims.groups) ? claims.groups : [];
    const actor = 'oidc-' + digest(JSON.stringify([claims.iss, claims.sub])).slice(0, 32);
    const mapped = new Set<string>();
    for (const group of memberships) {
      if (typeof group === 'string' && Object.prototype.hasOwnProperty.call(c.groups, group))
        mapped.add(JSON.stringify(c.groups[group]));
    }
    if (mapped.size !== 1) {
      await this.db.oidcSession.deleteMany({ where: { actor, realm: c.realm } });
      throw new ForbiddenException('A single mapped role is required');
    }
    const [serialized] = mapped;
    const grant: Grant = JSON.parse(serialized);
    const role = grant.role;
    const scope = grant.scope ? JSON.stringify(grant.scope) : null;
    const token = randomBytes(32).toString('base64url');
    const maxAge = Math.min(sessionLimit, claims.exp * 1000 - Date.now());
    if (maxAge <= 0) throw new UnauthorizedException('Expired identity');
    const old = cookie(req, sessionName);
    await this.db.$transaction(async (tx) => {
      await tx.oidcSession.deleteMany({
        where: {
          actor,
          realm: c.realm,
          OR: [
            { role: { not: role } },
            { scope: { not: scope } },
            ...(scope ? [{ scope: null }] : []),
          ],
        },
      });
      if (old) await tx.oidcSession.deleteMany({ where: { hash: digest(old), realm: c.realm } });
      await tx.oidcSession.create({
        data: {
          hash: digest(token),
          scope,
          role,
          actor,
          realm: c.realm,
          expiresAt: new Date(Date.now() + maxAge),
        },
      });
      await tx.audit.create({
        data: { actor, role, method: 'GET', path: '/auth/oidc/callback', status: 302 },
      });
    });
    res.cookie(sessionName, token, { ...cookieOpts, maxAge });
    res.redirect(302, c.admin + '/#sso');
  }

  async identify(req: Request): Promise<Principal | null> {
    const c = this.config,
      token = cookie(req, sessionName);
    if (!c || !token || req.header('X-Now-Session') !== '1' || req.header('authorization'))
      return null;
    const origin = req.header('origin');
    if ((origin || !['GET', 'HEAD'].includes(req.method)) && origin !== c.admin) return null;
    const row = await this.db.oidcSession.findUnique({ where: { hash: digest(token) } });
    if (!row || row.realm !== c.realm || !roles.has(row.role) || row.expiresAt <= new Date())
      return null;
    // Cookies are shared across tabs. Bind subsequent requests to the identity
    // displayed by this tab so a new login cannot silently change the actor.
    const expected = req.header('X-Now-Actor');
    const bootstrap =
      req.method === 'GET' && req.path === '/management/me' && expected === undefined;
    const binding =
      row.actor + '.' + row.role + (row.scope ? '.' + digest(row.scope).slice(0, 16) : '');
    if (!bootstrap && expected !== binding) return null;
    return {
      id: row.actor,
      name: 'SSO ' + row.actor.slice(-8),
      role: row.role,
      binding,
      scope: readScope(row.scope, row.role),
    };
  }

  async logout(req: Request, res: Response) {
    this.settings();
    const me = await this.identify(req);
    if (!me) throw new UnauthorizedException('No active SSO session');
    await this.db.$transaction([
      this.db.oidcSession.deleteMany({ where: { hash: digest(cookie(req, sessionName)!) } }),
      this.db.audit.create({
        data: {
          actor: me.id,
          role: me.role,
          method: 'POST',
          path: '/auth/oidc/logout',
          status: 200,
        },
      }),
    ]);
    res.clearCookie(sessionName, cookieOpts);
    return { signedOut: true };
  }
}

@Controller('auth/oidc')
export class OidcController {
  constructor(private service: Oidc) {}

  @Get()
  discovery() {
    return { enabled: this.service.enabled };
  }

  @Get('start')
  @Header('Referrer-Policy', 'no-referrer')
  start(@Res() res: Response) {
    return this.service.start(res);
  }

  @Get('callback')
  @Header('Referrer-Policy', 'no-referrer')
  callback(@Req() req: Request, @Res() res: Response) {
    return this.service.callback(req, res);
  }

  @Post('logout')
  @HttpCode(200)
  logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.service.logout(req, res);
  }
}
