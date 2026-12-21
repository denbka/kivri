import { EmptyObjectError } from '../packages/directory';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

/** Shared by the server and backup job. Keys never include app names or customer data. */
export class Bucket {
  private readonly client: S3Client;
  private readonly prefix: string;

  constructor(
    private readonly bucket: string,
    replica = false,
  ) {
    const option = (name: string) => process.env[(replica ? 'S3_REPLICA_' : 'S3_') + name];
    const endpoint = option('ENDPOINT') || undefined;
    if (endpoint) {
      const url = new URL(endpoint);
      const devHttp =
        url.protocol === 'http:' &&
        process.env.S3_ALLOW_HTTP === 'true' &&
        process.env.STRICT_DELIVERY !== 'true';
      if (
        (!devHttp && url.protocol !== 'https:') ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      )
        throw new Error('S3_ENDPOINT must use HTTPS and contain no credentials');
    }
    const prefix = option('PREFIX') || 'packages';
    if (!/^[\w-]+(\/[\w-]+)*$/.test(prefix)) throw new Error('Invalid S3_PREFIX');
    this.prefix = prefix + '/';
    this.client = new S3Client({
      region: (replica ? option('REGION') : process.env.AWS_REGION) || 'us-east-1',
      endpoint,
      ignoreConfiguredEndpointUrls: true,
      forcePathStyle: option('PATH_STYLE') ? option('PATH_STYLE') === 'true' : !!endpoint,
      requestHandler: { connectionTimeout: 5000, socketTimeout: 60000 },
    });
  }

  private key(name: string) {
    return { Bucket: this.bucket, Key: this.prefix + name };
  }

  async put(name: string, data: Buffer) {
    await this.client.send(new PutObjectCommand({ ...this.key(name), Body: data }));
  }

  async get(name: string, signal?: AbortSignal): Promise<Buffer> {
    const { Body, ContentLength } = await this.client.send(new GetObjectCommand(this.key(name)), {
      abortSignal: signal,
    });
    if (!Body) throw new Error('Empty S3 response');
    if (!ContentLength || ContentLength > 251 * 1024 * 1024) {
      if ('destroy' in Body) Body.destroy();
      if (ContentLength === 0) throw new EmptyObjectError();
      throw new Error('Invalid object length');
    }
    const bytes = Buffer.from(await Body.transformToByteArray());
    if (bytes.length !== ContentLength) throw new Error('Incomplete storage response');
    return bytes;
  }

  async remove(name: string) {
    await this.client.send(new DeleteObjectCommand(this.key(name)));
  }

  async *list() {
    for await (const item of this.inventory()) yield item.name;
  }

  async *inventory() {
    let token: string | undefined;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: this.prefix,
          ContinuationToken: token,
        }),
      );
      for (const item of page.Contents ?? []) {
        if (item.Key?.startsWith(this.prefix))
          yield {
            name: item.Key.slice(this.prefix.length),
            modified: item.LastModified,
            size: item.Size,
          };
      }
      token = page.NextContinuationToken;
    } while (token);
  }

  close() {
    this.client.destroy();
  }
}
