import { ensure, object } from '../device/rules';

export interface Scope {
  app: string;
  deployments: string[];
  teams?: string[];
}

function named(input: unknown): input is string {
  return (
    typeof input === 'string' &&
    input.length <= 128 &&
    input.trim() === input &&
    !!input &&
    !/[\x00-\x1f/\\]/.test(input)
  );
}

export const teamName = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z][a-z0-9_-]{0,62}$/.test(value);

function names(list: unknown, valid: typeof named) {
  return (
    Array.isArray(list) &&
    list.length > 0 &&
    list.length <= 64 &&
    list.every(valid) &&
    new Set(list).size === list.length
  );
}

export function parseScope(value: unknown, role: string): Scope | undefined {
  if (value === undefined && role !== 'ci') return;
  ensure(role !== 'admin', 'Administrators cannot be scoped');
  ensure(
    object(value) &&
      named(value.app) &&
      names(value.deployments, named) &&
      (value.teams === undefined || names(value.teams, teamName)) &&
      Object.keys(value).every((k) => ['app', 'deployments', 'teams'].includes(k)),
    'Expected one app, a nonempty deployments list and optional teams',
  );
  return {
    app: value.app,
    deployments: [...value.deployments].sort(),
    teams: value.teams?.slice().sort(),
  };
}

export function readScope(raw: string | null, role: string) {
  return parseScope(raw === null ? undefined : JSON.parse(raw), role);
}
