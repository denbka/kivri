// Executed from the API image on the isolated Compose network.
const { S3Client, CreateBucketCommand, ListObjectsV2Command } = require('@aws-sdk/client-s3');
const { setTimeout: sleep } = require('node:timers/promises');
const probe = process.argv[2] === 'probe';
async function waitForBucket(endpoint, bucket) {
  const client = new S3Client({
    endpoint,
    forcePathStyle: true,
    maxAttempts: 1,
    requestHandler: { connectionTimeout: 2000, socketTimeout: 5000 },
  });
  try {
    for (let i = 0; i < 75; i++) {
      try {
        if (probe) {
          const result = await client.send(
            new ListObjectsV2Command({ Bucket: bucket, MaxKeys: 1 }),
          );
          if (!result.Contents?.length) throw new Error('Empty fixture bucket after restart');
        } else await client.send(new CreateBucketCommand({ Bucket: bucket }));
        return;
      } catch (error) {
        if (
          i === 74 ||
          ![
            'ECONNREFUSED',
            'ECONNRESET',
            'TimeoutError',
            'ServiceUnavailable',
            'EAI_AGAIN',
            'ENOTFOUND',
          ].includes(error.code ?? error.name)
        )
          throw error;
        await sleep(1000);
      }
    }
  } finally {
    client.destroy();
  }
}
Promise.all([
  waitForBucket(process.env.S3_ENDPOINT, process.env.S3_BUCKET),
  waitForBucket(process.env.S3_REPLICA_ENDPOINT, process.env.S3_REPLICA_BUCKET),
]).catch((error) => {
  console.error(error.code ?? error.name);
  process.exitCode = 1;
});
