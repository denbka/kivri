import {
  CallHandler,
  Controller,
  ExecutionContext,
  Get,
  Header,
  Headers,
  Injectable,
  Module,
  NestInterceptor,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { Counter, Gauge, Histogram, Registry } from '@prometheus-io/client';
import { timingSafeEqual } from 'node:crypto';
import type { Response } from 'express';
import { PackagesModule } from '../packages/packages.module';
import { StorageService } from '../packages/storage.service';
import { PrismaService } from '../prisma/prisma.service';

const deviceOperations = new Map([
  ['DeviceController.resolve', 'resolve'],
  ['DeviceController.chunk', 'chunk'],
  ['DeviceController.track', 'events'],
]);

@Injectable()
class Metrics implements NestInterceptor {
  readonly token = process.env.METRICS_TOKEN;
  readonly registry = new Registry();
  readonly latency = new Histogram({
    name: 'codepush_http_request_duration_seconds',
    help: 'Time to complete an API response.',
    labelNames: ['handler', 'status'] as const,
    registers: [this.registry],
    buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30],
  });
  readonly serverTime = new Gauge({
    name: 'codepush_server_time_seconds',
    help: 'API Unix time at the start of the metrics read. Compare with an independent collector.',
    registers: [this.registry],
  });
  private readonly body = new Histogram({
    name: 'codepush_device_response_bytes',
    help: 'Declared body bytes of completed HTTP 200 device responses before the proxy.',
    labelNames: ['operation'] as const,
    buckets: [512, 1024, 2048, 8192, 16384, 65536, 262144, 1048576],
    registers: [this.registry],
  });
  private readonly unmeasured = new Counter({
    name: 'codepush_device_unmeasured_responses_total',
    help: 'Completed HTTP 200 device responses without a usable Content-Length.',
    labelNames: ['operation'] as const,
    registers: [this.registry],
  });
  readonly reports = new Gauge({
    name: 'codepush_reports_15m',
    help: 'Device reports in the last fifteen minutes.',
    labelNames: ['status'] as const,
    registers: [this.registry],
  });
  readonly storage = new Gauge({
    name: 'codepush_storage_events',
    help: 'Storage events since process start.',
    labelNames: ['event'] as const,
    registers: [this.registry],
  });
  readonly storageLast = new Gauge({
    name: 'codepush_storage_last_event_timestamp_seconds',
    help: 'Time of the last storage event in this process, zero if none.',
    labelNames: ['event'] as const,
    registers: [this.registry],
  });
  readonly backlog = new Gauge({
    name: 'codepush_delivery_oldest_seconds',
    help: 'Age of oldest pending notification by channel.',
    labelNames: ['channel'] as const,
    registers: [this.registry],
  });
  readonly failed = new Gauge({
    name: 'codepush_delivery_failed',
    help: 'Notifications awaiting manual retry.',
    labelNames: ['channel'] as const,
    registers: [this.registry],
  });
  readonly stops = new Gauge({
    name: 'codepush_auto_stops_15m',
    help: 'Releases stopped by policy in the last fifteen minutes.',
    registers: [this.registry],
  });

  constructor() {
    if (
      this.token &&
      (this.token.length < 32 ||
        [process.env.ADMIN_ACCESS_KEY, process.env.CI_ACCESS_KEY].includes(this.token))
    )
      throw new Error('METRICS_TOKEN must be a separate secret of at least 32 characters');
    for (const operation of deviceOperations.values()) {
      this.body.zero({ operation });
      this.unmeasured.inc({ operation }, 0);
    }
  }

  private measureBody(operation: string, response: Response) {
    if (!response.writableFinished || response.statusCode !== 200) return;
    // No payload buffering, device IDs or device-supplied byte counters.
    const length = response.getHeader('content-length');
    const bytes = Number(length);
    if (
      (typeof length === 'number' || (typeof length === 'string' && /^\d+$/.test(length))) &&
      Number.isSafeInteger(bytes) &&
      bytes >= 0
    )
      this.body.observe({ operation }, bytes);
    else this.unmeasured.inc({ operation });
  }

  intercept(ctx: ExecutionContext, next: CallHandler) {
    if (this.token && ctx.getClass() !== MetricsController) {
      // Only code-defined labels. URLs, paths and parameters can contain secrets.
      const handler = ctx.getClass().name + '.' + ctx.getHandler().name;
      const response = ctx.switchToHttp().getResponse<Response>();
      const operation =
        response.req.method === 'HEAD' ? undefined : deviceOperations.get(handler);
      const end = this.latency.startTimer({ handler });
      response.once('close', () => {
        end({ status: response.writableFinished ? String(response.statusCode) : 'aborted' });
        if (operation) this.measureBody(operation, response);
      });
    }
    return next.handle();
  }
}

@Controller()
class MetricsController {
  constructor(
    private readonly metrics: Metrics,
    private readonly db: PrismaService,
    private readonly storage: StorageService,
  ) {}

  @Get('metrics')
  @Header('Content-Type', Registry.PROMETHEUS_CONTENT_TYPE)
  async read(@Headers('authorization') authorization?: string) {
    if (!this.metrics.token) throw new NotFoundException();
    const expected = Buffer.from('Bearer ' + this.metrics.token);
    const supplied = Buffer.from(authorization ?? '');
    if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied))
      throw new UnauthorizedException();

    const now = Date.now();
    const statuses = ['Downloaded', 'DeploymentSucceeded', 'DeploymentFailed'];
    const createdAt = { gte: new Date(now - 15 * 60 * 1000) };
    const [reports, stops, queued, failed] = await Promise.all([
      this.db.statusReport.groupBy({
        by: ['status'],
        where: { createdAt, status: { in: statuses } },
        _count: { _all: true },
      }),
      this.db.event.count({ where: { type: 'autoStop', createdAt } }),
      this.db.delivery.groupBy({
        by: ['channel'],
        where: { status: { in: ['queued', 'sending', 'retry'] } },
        _min: { createdAt: true },
      }),
      this.db.delivery.groupBy({
        by: ['channel'],
        where: { status: 'failed' },
        _count: { _all: true },
      }),
    ]);
    this.metrics.backlog.reset();
    this.metrics.failed.reset();
    for (const row of queued)
      this.metrics.backlog.set(
        { channel: row.channel },
        Math.max(0, (Date.now() - row._min.createdAt!.getTime()) / 1000),
      );
    for (const row of failed) this.metrics.failed.set({ channel: row.channel }, row._count._all);
    for (const status of statuses) {
      this.metrics.reports.set(
        { status },
        reports.find((r) => r.status === status)?._count._all ?? 0,
      );
    }
    this.metrics.serverTime.set(now / 1000);
    this.metrics.stops.set(stops);
    for (const [event, count] of Object.entries(this.storage.stats))
      this.metrics.storage.set({ event }, count);
    for (const [event, time] of Object.entries(this.storage.lastEvent))
      this.metrics.storageLast.set({ event }, time);
    return this.metrics.registry.metrics();
  }
}

@Module({
  imports: [PackagesModule],
  controllers: [MetricsController],
  providers: [Metrics, { provide: APP_INTERCEPTOR, useExisting: Metrics }],
})
export class MetricsModule {}
