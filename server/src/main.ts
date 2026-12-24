import { startupProblems } from './infra/environment';
import { configurePreviewParser } from './control/preview-parser';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { AppModule } from './app.module';

async function bootstrap() {
  // Compose and direct Node launches share the same fail-closed defaults.
  process.env.STRICT_DELIVERY ??= 'true';
  process.env.REQUIRE_SIGNED_CONFIG ??= 'true';
  process.env.REQUIRE_SETTING_REVIEW ??= 'true';
  const problems = startupProblems(process.env);
  if (problems.length) throw new Error(problems.join('\n'));

  const app = await NestFactory.create(AppModule, { bodyParser: true });
  configurePreviewParser(app);
  app.getHttpAdapter().getInstance().disable('x-powered-by');
  app.use((_req: any, res: any, next: any) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  const port = parseInt(process.env.PORT || '3000', 10);
  await app.listen(port, process.env.LISTEN_HOST || '127.0.0.1');

  const publicUrl = process.env.PUBLIC_BASE_URL || `http://localhost:${port}`;
  const log = new Logger('Bootstrap');
  log.log(`Kivri server listening on port ${port}`);

  if (process.env.NODE_ENV === 'production') {
    if (!publicUrl.startsWith('https://')) {
      log.warn(
        'PUBLIC_BASE_URL is not https:// — update checks and downloads travel in clear text',
      );
    }
    if (!process.env.STORAGE_ENCRYPTION_KEY) {
      log.warn('STORAGE_ENCRYPTION_KEY is not set — release archives are stored unencrypted');
    }
  }
}

bootstrap();
