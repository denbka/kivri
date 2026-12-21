import { Contents } from './modules/Contents';
import { useI18n } from './i18n';
import { ReactNode, useEffect, useRef, useState } from 'react';
import { api, Preview, PreviewMetadata } from './api';
import { Copy } from './ui';
import { Icon } from './Icon';

// Keep the form mounted so a File selection survives the preview. Only an
// explicit second action transfers the archive or promotes the source.
export function Preflight({
  app,
  dep,
  metadata,
  disabled,
  submitting,
  close,
  submit,
  action,
  children,
}: {
  app: string;
  dep: string;
  metadata: () => PreviewMetadata;
  disabled: boolean;
  submitting: boolean;
  close: () => void;
  submit: () => Promise<boolean>;
  action: string;
  children: ReactNode;
}) {
  const { t, fmt, issue } = useI18n();

  const [preview, setPreview] = useState<{ result: Preview; meta: PreviewMetadata }>();
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const opensDelivery =
    preview?.result.ok && !preview.result.requiresApproval && !preview.meta.isDisabled;

  async function check() {
    setError('');
    setConfirmed(false);
    setChecking(true);
    try {
      const meta = metadata();
      const result = await api.preview(app, dep, meta);
      setPreview({ meta, result });
    } catch (e) {
      setError(e instanceof SyntaxError ? t.fixJson : (e as Error).message);
    } finally {
      setChecking(false);
    }
  }
  return (
    <>
      <fieldset hidden={!!preview} disabled={checking || submitting}>
        {children}
      </fieldset>
      {error && (
        <div className="notice" role="alert">
          {issue(error)}
        </div>
      )}
      {preview && <Summary {...preview} dep={dep} />}
      {preview && opensDelivery && (
        <label className="check confirm-delivery">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          <span>{t.allowRollout(fmt.percent(preview.result.rollout), dep)}</span>
        </label>
      )}
      <div className="actions">
        {preview ? (
          <button
            className="btn ghost"
            disabled={submitting}
            onClick={() => setPreview(undefined)}
          >
            {t.editDetails}
          </button>
        ) : (
          <button className="btn ghost" onClick={close}>
            {t.cancel}
          </button>
        )}
        {preview ? (
          <button
            className="btn primary"
            key="confirm"
            disabled={
              !preview.result.ok || disabled || submitting || (opensDelivery && !confirmed)
            }
            onClick={async () => {
              if (!(await submit())) setPreview(undefined);
            }}
          >
            {action}
          </button>
        ) : (
          <button
            key="preview"
            className="btn primary"
            disabled={checking || disabled}
            onClick={check}
          >
            {checking ? t.checking : t.previewRelease}
          </button>
        )}
      </div>
    </>
  );
}

function Summary({ result, meta, dep }: { result: Preview; meta: PreviewMetadata; dep: string }) {
  const { t, fmt, issue } = useI18n();

  const {
    ok,
    nextLabel,
    reach,
    requiresApproval,
    errors,
    warnings,
    signature,
    rollout,
    signingKeyId,
  } = result;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <div className="preview" aria-live="polite">
      <div className="row">
        <h3 ref={heading} tabIndex={-1}>
          {ok ? t.previewLabel(nextLabel) : t.blocked}
        </h3>
        <span className="spacer" />
        <span className="tag">
          {requiresApproval && <Icon name="lock" size={13} />}
          {requiresApproval ? t.approvalRequired : t.noApproval}
        </span>
      </div>
      {result.composition && <Contents graph={result.composition} />}
      {errors.length > 0 && (
        <div className="notice" role="alert">
          <ul>
            {errors.map((error, i) => (
              <li key={i}>{issue(error)}</li>
            ))}
          </ul>
        </div>
      )}
      <dl className="kv">
        <dt>{t.destination}</dt>
        <dd>{dep}</dd>
        <dt>{t.binary}</dt>
        <dd>{[meta.appVersion, meta.runtime, meta.platform].filter(Boolean).join(' / ')}</dd>
        {meta.packageHash && (
          <>
            <dt>{t.packageHash}</dt>
            <dd>
              <code>{meta.packageHash}</code> <Copy text={meta.packageHash} label={t.copyHash} />
            </dd>
          </>
        )}
        <dt>{t.audience}</dt>
        <dd>{meta.audience ? <code>{JSON.stringify(meta.audience)}</code> : t.everyone}</dd>
        <dt>{t.signature}</dt>
        <dd>
          {signature === 'verified'
            ? t.proofVerified
            : signature === 'invalid'
              ? t.proofInvalid
              : t.proofUnchecked}
          {signingKeyId && (
            <>
              {' '}
              <code>{signingKeyId}</code>
            </>
          )}
        </dd>
        <dt>{t.rollout}</dt>
        <dd>
          {fmt.percent(rollout)} {reach.targeted && t.targetAudience}{' '}
          {meta.isDisabled && t.startsDisabled}
        </dd>
      </dl>
      <div className="reach-estimate">
        <div className="row">
          <b>{t.reach}</b>
          <span className="spacer" />
          <strong>
            {!ok || reach.estimated === null
              ? t.unavailable
              : '≈ ' + fmt.devices(reach.estimated)}
          </strong>
        </div>
        {reach.observed > 0 && (
          <small>
            {t.reachSample(
              fmt.number(reach.compatible),
              fmt.devices(reach.observed),
              fmt.days(reach.days),
            )}
          </small>
        )}
      </div>
      {warnings.length > 0 && (
        <ul className="preview-warnings">
          {warnings.map((warning, i) => (
            <li key={i}>{issue(warning)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
