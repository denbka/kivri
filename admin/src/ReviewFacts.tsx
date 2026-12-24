import { approved } from './releaseStatus';
import type { ReactNode } from 'react';
import type { Release } from './api';
import { useI18n } from './i18n';
import { Copy } from './ui';

export function ReviewFacts({ r, stageAction }: { r: Release; stageAction: ReactNode }) {
  const { t, fmt, event } = useI18n();
  const method = (
    <>
      <dt>{t.method}</dt>
      <dd>
        {event(r.releaseMethod)}
        {r.originalLabel &&
          t.fromSource(
            (r.originalDeployment ? r.originalDeployment + '/' : '') + r.originalLabel,
          )}
      </dd>
    </>
  );

  return (
    <div className="review-facts">
      <div className="review-columns">
        <dl className="kv">
          <dt>{t.review}</dt>
          <dd>
            {r.approval === 'none'
              ? t.notRequired
              : r.approval === 'approved'
                ? t.reviewApproved
                : r.approval === 'pending'
                  ? t.reviewPending
                  : t.reviewRejected}{' '}
            ({t.revision} {r.revision})
          </dd>
          {r.submittedBy && r.submittedBy !== r.requestedBy && (
            <>
              <dt>{t.submittedBy}</dt>
              <dd className="mono">{r.submittedBy}</dd>
            </>
          )}
          {r.requestedBy && (
            <>
              <dt>{t.requestedBy}</dt>
              <dd className="mono">{r.requestedBy}</dd>
            </>
          )}
          {r.reviewedBy && (
            <>
              <dt>{t.reviewedBy}</dt>
              <dd className="mono">{r.reviewedBy}</dd>
            </>
          )}
          <dt>{t.target}</dt>
          <dd>
            {r.appVersion} / {r.runtime || t.legacy}
          </dd>
          {r.scope && (
            <>
              <dt>{t.sequence}</dt>
              <dd>{r.scope.sequence}</dd>
              <dt>{t.authorized}</dt>
              <dd>
                {r.scope.platform} / {r.scope.deployments.join(', ')}
              </dd>
              <dt>{t.expires}</dt>
              <dd>{fmt.date(r.scope.expires * 1000)}</dd>
            </>
          )}
          {r.originalLabel && method}
        </dl>
        <dl className="kv">
          <dt>{t.rollout}</dt>
          <dd>
            {fmt.percent(r.rollout ?? 100)} {r.isMandatory ? t.mandatoryShort : t.optional}{' '}
            {r.isDisabled && t.disabledShort}
          </dd>
          <dt>{t.audience}</dt>
          <dd>{r.audience ? <code>{JSON.stringify(r.audience)}</code> : t.everyone}</dd>
          {r.automation?.enabled && (
            <>
              <dt>{t.stages}</dt>
              <dd>{r.automation.steps.map(fmt.percent).join(' / ')}</dd>
              <dt>{t.autoLimitDisplay}</dt>
              <dd>
                {fmt.percent(r.automation.autoLimit ?? r.automation.steps[0])}
                {stageAction}
              </dd>
              <dt>{t.advanceAfter}</dt>
              <dd>
                {t.advanceCriteria(
                  fmt.number(r.automation.intervalMinutes),
                  fmt.devices(r.automation.minDevices),
                  fmt.percent(r.automation.failurePercent),
                )}
              </dd>
              {r.stageStartedAt && approved(r) && (
                <>
                  <dt>{t.stageStarted}</dt>
                  <dd>{fmt.date(r.stageStartedAt)}</dd>
                </>
              )}
            </>
          )}
          <dt>{t.signature}</dt>
          <dd>{r.signed ? <code>RS256 {r.signingKeyId}</code> : t.unsigned}</dd>
        </dl>
      </div>
      <dl className="review-hash">
        <dt>{t.packageHash}</dt>
        <dd>
          <code>{r.packageHash}</code>
          <Copy text={r.packageHash} label={t.copyHash} />
        </dd>
      </dl>
      <details className="review-archive">
        <summary>{t.archiveDetails}</summary>
        <dl className="kv">
          <dt>{t.archiveHash}</dt>
          <dd className="mono">{r.blobSha256 ?? '—'}</dd>
          <dt>{t.size}</dt>
          <dd>{fmt.bytes(r.size)}</dd>
          {!r.originalLabel && method}
          <dt>{t.released}</dt>
          <dd>{fmt.date(r.releasedAt)}</dd>
        </dl>
      </details>
    </div>
  );
}
