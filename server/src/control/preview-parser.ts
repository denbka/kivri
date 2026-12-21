import { INestApplication } from '@nestjs/common';
import { json, RequestHandler } from 'express';

// Allow a 1 MiB CLI profile file plus signed metadata. Nest recognizes its
// default parser by function name, so keep this route's wrapper distinct.
export function configurePreviewParser(app: INestApplication) {
  const parse = json({ limit: '2mb' });
  const previewBody: RequestHandler = (req, res, next) => parse(req, res, next);
  app.use('/management/apps/:app/deployments/:dep/preview', previewBody);
}
