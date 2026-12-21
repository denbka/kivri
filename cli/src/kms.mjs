import { execFile } from 'node:child_process';
import { createHash, createPublicKey } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const algorithm = 'RSASSA_PKCS1_V1_5_SHA_256';
const keyArn =
  /^arn:aws(?:-[a-z]+)*:kms:([a-z][a-z0-9-]+-\d+):\d{12}:key\/(?:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|mrk-[a-f0-9]{32})$/;

export class SignerError extends Error {}

function decode(value) {
  if (
    typeof value !== 'string' ||
    !value ||
    Buffer.from(value, 'base64').toString('base64') !== value
  )
    throw new SignerError('Invalid binary response from AWS KMS.');
  return Buffer.from(value, 'base64');
}

async function aws(action, arn, region, args = []) {
  try {
    const { stdout } = await run(
      'aws',
      [
        'kms',
        action,
        '--key-id',
        arn,
        '--region',
        region,
        '--output',
        'json',
        '--no-cli-pager',
        ...args,
      ],
      {
        timeout: 30000,
        maxBuffer: 65536,
        shell: false,
        env: {
          ...process.env,
          AWS_CLI_AUTO_PROMPT: 'off',
          CODEPUSH_ACCESS_KEY: '',
          ADMIN_ACCESS_KEY: '',
          CI_ACCESS_KEY: '',
        },
      },
    );
    const data = JSON.parse(stdout);
    if (data.KeyId !== arn) throw new Error();
    return data;
  } catch {
    // AWS stderr can contain provider diagnostics and credential material.
    throw new SignerError(
      'AWS KMS ' + action + ' failed. Check AWS CLI v2, credentials, permissions and key ARN.',
    );
  }
}

export function kmsRegion(arn) {
  const match = keyArn.exec(arn);
  if (!match)
    throw new SignerError(
      'Use a full AWS KMS key ARN with a UUID or mrk- key ID. Aliases are unsupported.',
    );
  return match[1];
}

export async function kmsSigner(arn) {
  const region = kmsRegion(arn);
  const info = await aws('get-public-key', arn, region);
  let publicKey;
  try {
    publicKey = createPublicKey({ type: 'spki', format: 'der', key: decode(info.PublicKey) });
  } catch {
    throw new SignerError('AWS KMS returned an invalid public key.');
  }
  const bits = publicKey.asymmetricKeyDetails?.modulusLength;
  if (
    publicKey.asymmetricKeyType !== 'rsa' ||
    ![2048, 3072, 4096].includes(bits) ||
    (info.KeySpec ?? info.CustomerMasterKeySpec) !== 'RSA_' + bits ||
    info.KeyUsage !== 'SIGN_VERIFY' ||
    !Array.isArray(info.SigningAlgorithms) ||
    !info.SigningAlgorithms.includes(algorithm)
  )
    throw new SignerError(
      'Choose an AWS KMS RSA signing key with SIGN_VERIFY and ' + algorithm + '.',
    );
  return {
    publicKey,

    async sign(input) {
      const dir = await mkdtemp(join(tmpdir(), 'now-kms-'));
      try {
        const file = join(dir, 'digest');
        await writeFile(file, createHash('sha256').update(input).digest(), {
          mode: 0o600,
          flag: 'wx',
        });
        const response = await aws('sign', arn, region, [
          '--signing-algorithm',
          algorithm,
          '--message-type',
          'DIGEST',
          '--message',
          'fileb://' + file,
        ]);
        if (response.SigningAlgorithm !== algorithm)
          throw new SignerError('Unexpected AWS KMS signing algorithm.');
        return decode(response.Signature);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}
