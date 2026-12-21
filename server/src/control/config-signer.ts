import { initializeKeys } from '../modules/keys';
import { PrismaService } from '../prisma/prisma.service';
import { Injectable } from '@nestjs/common';
import { createPrivateKey, createPublicKey, KeyObject, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { keyFingerprint, normalizePublicKeyPem, parsePublicKey } from '../packages/signing.util';
import { ensure } from '../device/rules';

// The response key is online, unlike the offline release key. Bind evaluated
// values to the exact device request, including the client-generated challenge.
@Injectable()
export class ConfigSigner {
  private readonly key?: KeyObject;
  readonly configPublicKey: string | null = null;
  readonly configKeyId: string | null = null;

  constructor(private db: PrismaService) {
    const {
      CONFIG_SIGNING_KEY_FILE: file,
      CONFIG_SIGNING_KEY_BASE64: encoded,
      REQUIRE_SIGNED_CONFIG: strict,
    } = process.env;
    if (strict !== undefined && !['true', 'false'].includes(strict))
      throw new Error('REQUIRE_SIGNED_CONFIG must be true or false');
    if (file && encoded) throw new Error('Choose a single config signing key source');
    if (!file && !encoded) {
      if (strict === 'true') throw new Error('Missing configuration signing key');
      return;
    }
    const key = createPrivateKey(file ? readFileSync(file) : Buffer.from(encoded!, 'base64'));
    this.configPublicKey = normalizePublicKeyPem(createPublicKey(key));
    this.configKeyId = keyFingerprint(parsePublicKey(this.configPublicKey));
    this.key = key;
  }

  async onModuleInit() {
    await this.db.$transaction((tx) => initializeKeys(tx, this.configKeyId));
  }

  validate(request: any) {
    if (this.key && (process.env.REQUIRE_SIGNED_CONFIG === 'true' || request.nonce !== undefined))
      ensure(
        typeof request.nonce === 'string' && /^[a-zA-Z0-9._-]{16,128}$/.test(request.nonce),
        'Missing or invalid resolve nonce',
      );
  }

  proof(request: any, values: object, update: any) {
    if (!this.key) return undefined;
    const expires = Math.floor(Date.now() / 1000) + 300;
    const metadata = update && [
      update.label,
      update.proof,
      update.isMandatory,
      update.description,
    ];
    const message = JSON.stringify(['now-config-v1', expires, request, values, metadata]).replace(
      /[^\x20-\x7e]/g,
      (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
    );
    return {
      expires,
      signature: sign('sha256', Buffer.from(message), this.key).toString('base64'),
    };
  }
}
