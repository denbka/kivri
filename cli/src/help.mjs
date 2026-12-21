import { readFileSync } from 'node:fs';

const moduleUsage = `  rovi module build --entry-file screen.tsx --out screen.js [--project-dir .] [--shared pkg,pkg2]
  rovi module ls <app> <deployment>
  rovi module policy <app> <deployment> --runtime ID --policy @policy.json --revision 0
  rovi module status <app> <deployment> --runtime ID
  rovi module publish <app> <deployment> <module> --version X.Y.Z --runtime ID --policy @policy.json --file screen.js -k team.pem [--requires @dependencies.json] [--out artifact.json]
  rovi module upload <app> <deployment> --runtime ID --artifact @artifact.json [--policy @policy.json]
  rovi module plan <app> <deployment> --runtime ID --set '{"training":"1.0.0"}' --out lock.json
  rovi module plan <app> <deployment> --runtime ID --name training --label v4 --out rollback.json
  rovi module fetch <app> <deployment> --runtime ID --policy @policy.json --lock @lock.json --out artifacts
  rovi module release <app> <deployment> --runtime ID --policy @policy.json --lock @lock.json --input host -t 1.0.0 -k app.pem [--sources @paths.json] [--artifacts artifacts] [--out release.zip | --dry-run --preview]
  rovi module approve|reject <app> <deployment> <label> --runtime ID --team practice --revision 1`;

export const MODULE_HELP = `rovi module — independently versioned JS

Register owners once per deployment and runtime. A team signs its version.
The app signer checks the plan and signs the whole set. After each decision,
read the release revision again before the next owner or final review.

${moduleUsage}

  rovi ls <app> <deployment> --json
  rovi review <app> <deployment> <label> approve|reject --revision N

Use bundle for an existing signed runtime or split with the native module loader.
For offline signing, fetch artifacts first and supply --artifacts with --out.
`;

export const HELP = `Rovi — signed React Native updates

  rovi push Wallet 1.0.0          Build, sign and submit an update
  rovi push Wallet --dry-run      Check locally using the binary version
  rovi push Wallet -p ios         Choose a platform when both match

First use
  login --server URL --key-stdin          Save management credentials
  keygen Wallet-iOS                       Create a new app key outside the repo
  init --help                             Connect the native app and rebuild
  link Wallet -k /path/to/private.pem     Remember an existing key and project
  doctor                                  Check the current checkout

More commands
  ls, promote, rollback, patch, review, rollout, analytics
  project, app, deployment, settings, keys, audit, module release

  rovi push --help                Signing, previews and overrides
  rovi module --help              Independently versioned modules
  rovi help all                   Full command reference
  rovi --version [--json]
`;

const linkUsage = `  rovi link <project> [-p ios|android] [--project-dir .]
      [-k FILE | --kms-key-id ARN] [--entry-file FILE | --input DIR] [--rollout N] [--force]
  rovi link                       List local links without credentials
  rovi unlink <project> [-p ios|android]`;

const publishOptions = `  -p, --platform ios|android        Choose one platform
  -t, --target-binary-version RANGE  Match the installed binary
  --runtime ID                      Check the native runtime
  --input DIR | --entry-file FILE   Prepared bundle or Metro entry
  -k, --private-key-path FILE       Select a PEM for this run
  --kms-key-id ARN                  Select AWS KMS for this run
  --rollout 1..100                  Percentage of eligible installs (default 100)
  -m, --mandatory, -d, --description TEXT, --disabled, --audience JSON
  --sequence N, --ttl-hours 168, --allow-deployments Production,Canary
  --public-key PEM, --config-public-key PEM
  --expected-fingerprint SHA256, --expected-hash SHA256
  --out update.zip                  Export a ZIP and JSON sidecar without upload
  --dry-run [--offline | --preview [--devices @samples.json]] [--strict]
  --allow-kms-sign                  Allow a real KMS signature during a dry run
  --json                            Machine-readable result`;

export const PUSH_HELP = `rovi push <project> [version] [options]

  rovi link Wallet -p ios -k ~/.wallet-keys/codepush-private.pem
  rovi push Wallet --preview
  rovi push Wallet 1.0.0

Start in a trusted React Native checkout after init. The version is the installed
binary version. Omit it to use nowpush.config.json. The server assigns v1, v2, ...
An exact app name also works. A server project lookup requires app list access.
Use a link or the app name for scoped CI, offline checks and exports.
With push, --preview and --offline each imply --dry-run. Neither uploads a ZIP.

${linkUsage}

A link stores the checkout, target and optional signing reference in
~/.rovi/projects.json. Unlink leaves the key and checkout untouched.
Signing priority is explicit flags, environment, linked signer, then keygen <app>.

  --deployment NAME                 Check the deployment in the profile
  --project-dir DIR                 Choose the app checkout
  --dev, --bundle-name NAME         Metro options (signed bundles use standard names)
${publishOptions}
`;

const keyUsage = `  rovi keygen [<app> | --out DIR] [--bits 2048|3072|4096] [--force]
      Named keys live in ~/.rovi/keys/<app>/. Keep private PEMs off the server.
      Supply --public-key to init unless you generated a named pair on this machine.`;

const releaseHelp = `  rovi release <app> <deployment> [options]
  rovi release-react <app> <deployment> [options]

A matching profile supplies the platform, binary version, runtime and local signer.
Without a profile, pass -p and -t. Supply --runtime and a signer for signed OTA.
Omitting --runtime without a profile selects legacy CodePush compatibility.

  --project-dir DIR, --dev, --bundle-name NAME
${publishOptions}`;

export const ALL_HELP = `rovi — full command reference

${PUSH_HELP}

  rovi --version [--json]
  rovi login --server <url> --key-stdin  (or --key <token>)
  rovi whoami
  rovi doctor [app deployment] [-p ios|android] [--runtime id] [-t version]
      [--project-dir .] [--public-key PEM] [--config-public-key PEM] [--policy @policy.json] [-k PEM] [--strict] [--json]
  rovi fingerprint -p ios|android [--project-dir .] [--record] [--json]
      Pin a binary digest in CI with --expected-fingerprint SHA256 for fingerprint, doctor or release.
  rovi compare <app> <deployment> [--label v42] [--baseline v41] [--days 7]
  rovi init [<admin-dir> <app-dir>] [-p ios|android] [-t <version>] [--name Wallet]
      [--admin-dir <dir>] [--project-dir <dir>] [--port <admin>] [--device-port <devices>]
      [--dry-run | --check | --stop | --undo]
      Use Node 24 and the full CLI archive in a clean npm React Native app.
      Run --dry-run before installing a loopback console and signed Staging profiles.
      Rebuild in Release. --check verifies the connection. --stop preserves the installation.
      --undo restores unchanged app files and stops the server. Run npm install afterwards.
      Keep the local keys and database outside the app. Never ship this profile to users.
  rovi init <app> <deployment> -p ios|android -t <version> --runtime <id>
      --server <https-url> --deployment-key <key> [--public-key <PEM>]
      [--config-public-key <PEM>] [--previous-config-public-key <PEM>]
      [--module-contract X.Y.Z | --policy @policy.json [--previous-policy @previous.json]]
      [--delivery push,startup,foreground | --delivery none]
      [--sdk <tgz>] [--project-dir .] [--fingerprint] [--dry-run]
      Choose any subset of push, startup (2s wait) and foreground. The first opt-in needs a new runtime and binary.
      Keep the same runtime to change modes. Omit --delivery to keep its configuration.
  rovi keys [ls|create <name> --role admin|operator|approver|viewer|ci [--scope @scope.json] [--expires-at ISO]|rotate <id>|revoke <id>]
  rovi setting-review <app> <deployment> [--set true|false]
  rovi setting-history <app> <deployment> [key] [--status pending] [--before ID]
  rovi setting-history <app> <deployment> --id CHANGE_ID
  rovi setting-decide <app> <deployment> <id> approve|reject --revision N
  rovi setting-disable <app> <deployment> <key> --revision N
  rovi setting-restore <app> <deployment> <key> <id> [--side before|after] [--require-review] --revision N
  rovi audit [--limit 100] [--before <id>] [--after <id>] [--export events.ndjson [--resume]]
${moduleUsage}
  rovi protection <app> <deployment> [--set true|false]
  rovi review <app> <deployment> <label> approve|reject --revision N
  rovi rollout <app> <deployment> <label> --set '<json|@file|null>'
  rovi integrations <app> <deployment> [--set <json|@file>]
  rovi integrations <app> <deployment> test <channel>
  rovi deliveries <app> <deployment> [retry <id>]
  rovi rollout <app> <deployment> <label> confirm --revision N
  Use --revision N with patch or rollout --set to reject stale edits.

  rovi project ls [--days 1|7|30]
  rovi project add <name> [--set '[{"platform":"ios","name":"Wallet-iOS"}]']
  rovi project attach <project-id> <ios|android> <app-id> --revision N
  rovi project create-app <project-id> <ios|android> <app-name> --revision N
  rovi project detach <project-id> <app-id> --revision N
  rovi project rename <project-id> <name> --revision N
  rovi project rm <empty-project-id> --revision N

  rovi app add <name>
  rovi app ls
  rovi app rm <name>
  rovi app signing <name> [--public-key codepush-public.pem [--keep-previous] | --retire-previous | --remove]

  rovi deployment add <app> <name>
  rovi deployment ls <app>
  rovi deployment rm <app> <name>
  rovi deployment rotate-key <app> <name>

${keyUsage}

${releaseHelp}

  rovi promote <app> <source> <target> [--expected-hash SHA256] [--expected-label vN] [--rollout N] [--mandatory] [--description "..."]
  rovi rollback <app> <deployment> [--target vN] [--expected-hash SHA256]
      [-k <pem> | --kms-key-id ARN] [--project-dir .] [-p ios|android]
      [--sequence N] [--ttl-hours N] [--out proof.jwt] [--source-public-key prior.pem]
      For signed releases, use the app checkout to reuse its key. Verify the source hash first.
  rovi patch <app> <deployment> <label> [--disabled|--enabled] [--mandatory|--optional] [--rollout N]

  rovi upload <app> <deployment> <zip> [--info @package.json] [--expected-hash SHA256]
  rovi settings <app> <deployment> [<key> --set <json|@file> | <key> --remove] [--revision N] [--require-review]
  rovi settings <app> <deployment> [--stale | --due-soon]
  rovi experiment <app> <deployment> <key> [--json]
  rovi policy <app> <deployment> [--set <json|@file>]
  rovi analytics <app> <deployment> [--days 30]

  rovi ls <app> <deployment>
  rovi metrics <app> <deployment>

Use --json for machine-readable management responses.
Config is read from ~/.rovi.json or the CODEPUSH_SERVER_URL and CODEPUSH_ACCESS_KEY pair.
`;

export function helpFor(topic) {
  if (topic === 'module') return MODULE_HELP;
  if (['push', 'link', 'unlink'].includes(topic)) return PUSH_HELP;
  if (['release', 'release-react'].includes(topic)) return releaseHelp;
  if (topic === 'keygen') return keyUsage;
  if (!topic) return HELP;
  if (topic === 'all') return ALL_HELP;
  const lines = ALL_HELP.split(/\n(?=  rovi )/).filter(
    (line) =>
      line.startsWith('  rovi ' + topic + ' ') || line.startsWith('  rovi ' + topic + '\n'),
  );
  return lines.length ? lines.join('\n').trimEnd() : HELP;
}

export function version(args) {
  if (args.some((value) => value !== '--json')) {
    console.error('Use rovi --version [--json]');
    process.exitCode = 1;
    return;
  }
  const { name, version } = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  );
  console.log(args.includes('--json') ? JSON.stringify({ name, version }) : version);
}
