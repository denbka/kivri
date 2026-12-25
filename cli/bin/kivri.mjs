#!/usr/bin/env node
import { HELP, helpFor, version } from '../src/help.mjs';
import { moduleCommand } from '../src/modules.mjs';
import { init } from '../src/init.mjs';
import { doctor } from '../src/doctor.mjs';
import { baseline, checkUpdate } from '../src/review.mjs';
import { fingerprint, FingerprintError } from '../src/fingerprint.mjs';
import { localInit, parseArgs, validateArgs } from '../src/options.mjs';
import { CheckError } from '../src/checks.mjs';
import { SignerError } from '../src/signing.mjs';
import { lastResult } from '../src/config.mjs';
import { controls, management } from '../src/management.mjs';
import { upload, releaseReact } from '../src/release.mjs';
import { push } from '../src/push.mjs';
import { deploy } from '../src/deploy.mjs';
import { status } from '../src/status.mjs';
import { trace } from '../src/trace.mjs';
import { bundle } from '../src/bundle.mjs';
import { link } from '../src/links.mjs';
import {
  login,
  whoami,
  appCmd,
  deploymentCmd,
  promote,
  rollback,
  patch,
  ls,
  metrics,
  keygen,
} from '../src/commands.mjs';

const COMMANDS = {
  deploy,
  status,
  trace,
  connect: async (pos, flags) => (await import('../src/connect.mjs')).connect(pos, flags),
  bundle,
  console: async (pos, flags, _cmd, json) =>
    (await import('../src/local/init.mjs')).initLocal(pos, flags, json, true),
  module: moduleCommand,
  init,
  doctor,
  fingerprint,
  baseline,
  check: checkUpdate,
  compare: controls,
  release: releaseReact,
  push,
  link,
  unlink: link,
  project: management,
  keys: management,
  audit: management,
  review: management,
  rollout: management,
  protection: management,
  integrations: management,
  deliveries: management,
  settings: controls,
  'setting-review': management,
  'setting-decide': management,
  'setting-history': management,
  'setting-disable': management,
  'setting-restore': management,
  experiment: controls,
  policy: controls,
  analytics: controls,
  upload,
  login,
  whoami,
  app: appCmd,
  deployment: deploymentCmd,
  'release-react': releaseReact,
  promote,
  rollback,
  patch,
  ls,
  metrics,
  keygen,
};

async function main() {
  const [, , cmd, ...rest] = process.argv;
  if (['--version', '-v', 'version'].includes(cmd)) return version(rest);
  const help = ['help', '--help', '-h'];
  if (
    !cmd ||
    help.includes(cmd) ||
    rest.includes('--help') ||
    rest.includes('-h') ||
    (['module', 'bundle'].includes(cmd) && rest[0] === 'help')
  ) {
    const topic = help.includes(cmd) ? rest[0] : cmd;
    console.log(helpFor(topic));
    if (!cmd) process.exitCode = 1;
    return;
  }
  const handler = Object.hasOwn(COMMANDS, cmd) ? COMMANDS[cmd] : null;
  if (!handler) {
    console.error(`unknown command: ${cmd}\n`);
    console.log(HELP);
    process.exit(1);
  }
  const json = rest.includes('--json');
  const args = parseArgs(
    rest.filter((arg) => arg !== '--json'),
    cmd,
  );
  const { positionals, flags } = args;
  const local = localInit(cmd, positionals, flags);
  const composing = handler === moduleCommand && positionals[0] === 'release';
  const release = handler === releaseReact || handler === push || handler === deploy || composing;
  const checking =
    handler === doctor ||
    handler === status ||
    handler === trace ||
    handler === fingerprint ||
    handler === baseline ||
    handler === checkUpdate ||
    (handler === deploy && Object.hasOwn(flags, 'plan')) ||
    (release &&
      ['dry-run', 'preview', 'devices', 'offline', 'allow-kms-sign', 'strict'].some((name) =>
        Object.hasOwn(flags, name),
      ));
  const log = console.log;
  try {
    if (json) console.log = () => {};
    validateArgs(cmd, args);
    if (handler === rollback && json && flags.interactive)
      throw new CheckError('Interactive rollback needs a terminal without --json.');
    if (handler === deploy && json && flags.interactive)
      throw new CheckError('Use --interactive without --json.');
    if ((handler === push || handler === deploy) && (flags.preview || flags.offline))
      flags['dry-run'] ??= true;
    if (Object.hasOwn(flags, 'id') && cmd !== 'setting-history')
      throw new CheckError('Use --id with setting-history');
    if (Object.hasOwn(flags, 'key-stdin') && handler !== login)
      throw new CheckError('Use --key-stdin with login only.');
    if (
      Object.hasOwn(flags, 'dry-run') &&
      handler !== init &&
      cmd !== 'connect' &&
      cmd !== 'console' &&
      handler !== bundle &&
      (!release || !flags['dry-run'])
    )
      throw new CheckError(
        'Use --dry-run with deploy, push, release, release-react, bundle changes, console --upgrade, connect or init.',
      );
    if (
      ['preview', 'devices', 'offline', 'allow-kms-sign'].some((name) =>
        Object.hasOwn(flags, name),
      ) &&
      (!release || !flags['dry-run'])
    )
      throw new CheckError(
        '--preview, --devices, --offline and --allow-kms-sign require release --dry-run.',
      );
    if (flags.offline && (flags.preview || flags['allow-kms-sign']))
      throw new CheckError('--offline cannot be combined with --preview or --allow-kms-sign.');
    if (Object.hasOwn(flags, 'strict') && handler !== doctor && (!release || !flags['dry-run']))
      throw new CheckError('--strict is available for doctor and release --dry-run.');
    if (flags.artifacts && !composing)
      throw new CheckError('Use --artifacts with module release.');
    if (composing && flags.offline && !flags.artifacts)
      throw new CheckError('Supply --artifacts with verified inputs for offline signing.');
    if (
      flags['kms-key-id'] &&
      !release &&
      handler !== link &&
      handler !== rollback &&
      !(handler === moduleCommand && positionals[0] === 'publish')
    )
      throw new CheckError('Use --kms-key-id with release or rollback.');
    if (handler !== init && (flags['previous-policy'] || flags['previous-config-public-key']))
      throw new CheckError('Use --previous-policy or --previous-config-public-key with init.');
    if (flags['module-contract'] && handler !== init && handler !== doctor)
      throw new CheckError('Use --module-contract with init or doctor.');
    if (flags.delivery && cmd !== 'connect' && (handler !== init || flags.disabled))
      throw new CheckError('Use --delivery only with init on an enabled platform.');
    if (flags.policy && ![moduleCommand, init, doctor].includes(handler))
      throw new CheckError('Use --policy with init, doctor or a module command.');
    if (flags.record && handler !== fingerprint)
      throw new CheckError('Use --record only with fingerprint.');
    if (flags.fingerprint && handler !== init)
      throw new CheckError('Use --fingerprint only with init.');
    if (
      flags['expected-fingerprint'] &&
      !release &&
      handler !== doctor &&
      handler !== fingerprint
    )
      throw new CheckError('Use --expected-fingerprint with fingerprint, doctor or release.');
    if (
      (flags.stale || flags['due-soon']) &&
      (cmd !== 'settings' || positionals.length !== 2 || flags.set || flags.remove)
    )
      throw new CheckError('Use --stale or --due-soon when listing settings.');
    const result = local
      ? await (await import('../src/local/init.mjs')).initLocal(positionals, flags, json)
      : await handler(positionals, flags, cmd, json);
    if (json) log(JSON.stringify(result ?? lastResult ?? { ok: true }));
    if (checking && !result?.ok) process.exitCode = 1;
  } catch (e) {
    if (checking || e instanceof FingerprintError) {
      const message =
        e instanceof CheckError ||
        e instanceof FingerprintError ||
        e instanceof SignerError ||
        /^(Invalid runtime|Invalid sequence or ttl-hours|Expected rollout 1\.\.100|Signed delivery requires a private key|Invalid bundle name|Use the standard bundle name for signed delivery|--platform must be|usage: kivri release-react)/.test(
          e.message,
        )
          ? e.message
          : /^Refusing to package/.test(e.message)
            ? 'Remove secrets, dependency sources or linked files from the bundle input.'
            : 'Check project files, bundle input and signing options.';
      if (json)
        log(
          JSON.stringify({
            ok: false,
            dryRun: !!flags['dry-run'],
            errors: [message],
            warnings: [],
          }),
        );
      else console.error('error: ' + message);
    } else {
      const message = e instanceof SyntaxError ? 'Invalid JSON or module syntax' : e.message;
      if (
        json &&
        (local ||
          ['deploy', 'bundle', 'console'].includes(cmd) ||
          (e instanceof CheckError && e.integration) ||
          handler === rollback ||
          handler === push ||
          handler === link ||
          handler === keygen)
      )
        log(
          JSON.stringify({
            ok: false,
            errors: [message],
            integration: e instanceof CheckError ? e.integration : undefined,
          }),
        );
      else console.error('error: ' + message);
    }
    process.exitCode = 1;
  }
}

main();
