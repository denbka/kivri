import { useState } from 'react';
import { api, ApiError, type Automation, type Deployment, type Release } from './api';
import { useI18n } from './i18n';
import { automatic, RolloutPlan, validStages } from './RolloutPlan';
import { approved } from './releaseStatus';
import { screenLink } from './routes';
import { afterReadyDrill, recoveryDrill } from './timer';
import { Modal, useAction, useLoad } from './ui';

type Props = { app: string; deployment: Deployment; release: Release; refresh: () => void };

function drill(r: Release, dep: string) {
  return recoveryDrill && dep === 'Staging' && (r.label === 'v1' || r.label === 'v2');
}

function initialPlan(r: Release, dep: string): Automation {
  const first = r.rollout && r.rollout < 100 ? r.rollout : 1;
  if (drill(r, dep) && first === 5) {
    const healthy = r.label === 'v1';
    return {
      enabled: true,
      steps: healthy ? [5, 100] : [5, 25, 100],
      autoLimit: healthy ? 100 : 25,
      intervalMinutes: 1,
      minDevices: 1,
      failurePercent: 25,
    };
  }
  // With no explicit ceiling the worker stays on the first step.
  return { ...automatic, steps: [first, ...automatic.steps.filter((n) => n > first)] };
}

export function StartAutomatic(props: Props) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn sm start-plan" type="button" onClick={() => setOpen(true)}>
        {t.startWithPlan}
      </button>
      {open && <Plan {...props} close={() => setOpen(false)} />}
    </>
  );
}

function Plan({ app, deployment, release: r, refresh, close }: Props & { close: () => void }) {
  const { t, fmt } = useI18n();
  const [plan, setPlan] = useState(() => initialPlan(r, deployment.name));
  const [stale, setStale] = useState(false);
  const { run, busy } = useAction();
  const review = deployment.protected || !approved(r);
  const valid = validStages(plan.steps);
  function done() {
    close();
    refresh();
  }
  async function submit() {
    if (!valid || busy || stale) return;
    // Activation and scheduling share one revision and one review.
    const updated = await run(
      () =>
        api.patchRelease(app, deployment.name, r.label, {
          revision: r.revision,
          isDisabled: false,
          automation: plan,
        }),
      t.planApplied,
      (error) => {
        if (!(error instanceof ApiError) || error.status !== 409) return false;
        setStale(true);
        return true;
      },
    );
    if (updated) done();
  }
  return (
    <Modal title={t.reviewPlan} onClose={close} locked={busy}>
      <form
        className="plan-start"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <strong>
          {app} / {deployment.name} · {r.label}
        </strong>
        <div className="plan-fields">
          {drill(r, deployment.name) && <p className="notice">{t.drillHint}</p>}
          <RolloutPlan plan={plan} prior={null} changed setPlan={setPlan} />
          <p>
            {t.stopScope} {r.audience && t.targeted} {review && t.reviewNeeded}
          </p>
        </div>
        {stale && (
          <div role="alert" className="notice">
            {t.reviewUnavailable}
          </div>
        )}
        <div className="actions">
          <button type="button" className="btn ghost" onClick={close} disabled={busy}>
            {t.cancel}
          </button>
          {stale ? (
            <button type="button" className="btn primary" onClick={done}>
              {t.refresh}
            </button>
          ) : (
            <button type="submit" className="btn primary" disabled={!valid || busy}>
              {review
                ? t.startProtected
                : valid
                  ? t.startShare + ' ' + fmt.percent(plan.steps[0])
                  : t.startAuto}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}

function Stopped({ app, dep, r }: { app: string; dep: string; r: Release }) {
  const { t, fmt } = useI18n();
  // A stopped release may already be running. Never infer recovery from its predecessor.
  const show = !!r.signed && !!r.runtime && approved(r) && !r.composition;
  const report = useLoad(
    () => api.recovery(app, dep, r.label, 7, 'affected', 1),
    [app, dep, r],
    show,
  );
  const data = report.data;
  return (
    <section className="auto-status stopped-release">
      <strong>
        {t.trialFailed} · {r.label} · {fmt.date(r.stoppedAt!)}
      </strong>
      {r.stageReport && (
        <div>
          {t.atStop} · {t.failedOn}{' '}
          <b>
            {fmt.number(r.stageReport.failed)} / {fmt.number(r.stageReport.devices)}
          </b>
        </div>
      )}
      <p>{t.onRestart}</p>
      {show && (
        <div className="row">
          {data && !report.error && data.label === r.label && (
            <span>
              {t.reportedEarlier} <b>{fmt.number(data.previous)}</b>
            </span>
          )}
          <a className="btn sm" href={screenLink(app, dep, 'recovery')}>
            {t.recovery.title}
          </a>
        </div>
      )}
      {drill(r, dep) && r.label === 'v2' && (
        <p>{!report.error && data?.previous ? t.verifyRestored : t.drillRestore}</p>
      )}
    </section>
  );
}

function DrillHint({ release, next }: { release: Release; next?: number }) {
  const { t } = useI18n();
  const confirmed = !!release.stageReport?.devices && !release.stageReport.failed;
  if (release.label === 'v1') {
    if (!next) return <p>{t.drillNext}</p>;
    return confirmed ? null : <p>{t.drillHealthy}</p>;
  }
  if (!afterReadyDrill) return <p>{t.drillOpen}</p>;
  return <p>{confirmed ? t.lateWatching : t.lateDrill}</p>;
}

export function StageStatus({
  app,
  dep,
  r,
  live,
}: {
  app: string;
  dep: string;
  r: Release;
  live: boolean;
}) {
  const { t, fmt } = useI18n();
  if (r.stoppedAt && r.runtimeFailures && !r.composition) return null;
  if (r.stoppedAt) return <Stopped app={app} dep={dep} r={r} />;
  const plan = r.automation;
  if (!live || !plan?.enabled || r.isDisabled) return null;
  const next = plan.steps.find((n) => n > (r.rollout ?? 100));
  const limit = plan.autoLimit ?? plan.steps[0];
  const sample = r.stageReport;
  const observing =
    next &&
    sample &&
    sample.devices >= plan.minDevices &&
    sample.observed !== undefined &&
    sample.observed < plan.minDevices;
  const due = r.stageStartedAt && Date.parse(r.stageStartedAt) + 60000 * plan.intervalMinutes;
  return (
    <section className="auto-status">
      <div className="row auto-steps" role="group" aria-label={t.stageAt}>
        {plan.steps.map((step) => (
          <span key={step} aria-current={step === (r.rollout ?? 100) ? 'step' : undefined}>
            {fmt.percent(step)}
          </span>
        ))}
      </div>
      <div className="stage-facts">
        {sample ? (
          <span>
            {t.stageSample}{' '}
            <b>
              {fmt.number(sample.devices)} / {fmt.number(plan.minDevices)}
            </b>
          </span>
        ) : (
          <span>
            {t.beforeAdvance} <b>{fmt.number(plan.minDevices)}</b>
          </span>
        )}
        {next && sample?.observed !== undefined && (
          <span>
            {t.observedFor(fmt.number(plan.intervalMinutes))}{' '}
            <b>
              {fmt.number(sample.observed)} / {fmt.number(plan.minDevices)}
            </b>
          </span>
        )}
        {sample && (
          <span>
            {t.affectedDevices} <b>{fmt.number(sample.failed)}</b>
          </span>
        )}
        <span>
          {t.stopThreshold} <b>{fmt.percent(plan.failurePercent)}</b>
        </span>
      </div>
      {next && (
        <p>
          {sample && sample.devices < plan.minDevices && <strong>{t.waitingForSample}. </strong>}
          {observing && next <= limit && <strong>{t.watchingStage} </strong>}
          {next > limit ? (
            t.firstStageOnly
          ) : (
            <>
              {t.stepLimit} {fmt.percent(limit)}.{' '}
              {sample?.observed === undefined && due && due > Date.now() && (
                <>
                  {t.checkAfter} {fmt.date(due)}.
                </>
              )}
            </>
          )}
        </p>
      )}
      {drill(r, dep) && !r.runtimeFailures && <DrillHint release={r} next={next} />}
    </section>
  );
}
