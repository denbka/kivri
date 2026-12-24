import { useState } from 'react';
import { useI18n } from './i18n';
import { Automation, Release } from './api';

const guardLabels = {
  healthy: 'withinLimit',
  no_baseline: 'waitingBaseline',
  low_sample: 'waitingReports',
  watching: 'watching',
  stopped: 'regressionStopped',
} as const;

export function Regression({ r }: { r: Release }) {
  const { t, fmt } = useI18n();

  const rule = r.automation?.regression;
  const state = r.guardState;
  if (!rule && !state) return null;
  const running =
    r.automation?.enabled &&
    (r.approval === 'none' || r.approval === 'approved') &&
    !r.isDisabled &&
    !r.stoppedAt;
  return (
    <div className="regression" aria-label={t.guard} role="group">
      <div className="row">
        <strong>
          {state ? t[guardLabels[state.status]] : running ? t.waitingCheck : t.guard}
        </strong>
        {state?.failurePp != null && (
          <b title={fmt.pp(state.failurePp)}>
            {state.baseline
              ? t.versus(fmt.pp(state.failurePp), state.baseline)
              : fmt.pp(state.failurePp)}
          </b>
        )}
        {state && <time dateTime={state.since}>{t.since(fmt.date(state.since))}</time>}
      </div>
      {state && (
        <div>
          {t.reportsFor(r.label, fmt.devices(state.devices))}
          {state.baseline && t.baselineSample(state.baseline, fmt.devices(state.baselineDevices))}
        </div>
      )}
      {state?.status === 'no_baseline' && <div>{t.waitCompatible}</div>}
      {state?.status === 'low_sample' && (
        <div>{t.waitDevices(r.automation ? fmt.devices(r.automation.minDevices) : '—')}</div>
      )}
      {rule && (
        <small>
          {t.regressionRule(
            fmt.pp(rule.maxFailurePp).replace(/^\+/, ''),
            fmt.number(rule.sustainMinutes),
            fmt.number(rule.windowHours),
          )}
        </small>
      )}
    </div>
  );
}

export const automatic: Automation = {
  steps: [1, 5, 25, 50, 100],
  enabled: true,
  intervalMinutes: 30,
  minDevices: 50,
  failurePercent: 2,
};

export function validStages(steps: number[]) {
  return (
    steps.length >= 2 &&
    steps.length <= 20 &&
    steps.at(-1) === 100 &&
    steps.every((n, i) => Number.isInteger(n) && n > (steps[i - 1] ?? 0))
  );
}

export function RolloutPlan({
  plan,
  setPlan,
  changed,
  prior,
}: {
  plan: Automation;
  setPlan: (plan: Automation) => void;
  changed: boolean;
  prior: Automation | null;
}) {
  const { t, fmt } = useI18n();

  const [steps, setSteps] = useState(plan.steps.join(', '));
  const valid = validStages(plan.steps);
  const number = (
    field:
      | 'intervalMinutes'
      | 'minDevices'
      | 'failurePercent'
      | keyof NonNullable<Automation['regression']>,
    label: string,
    max: number,
  ) => {
    const decimal = field === 'failurePercent' || field === 'maxFailurePp';
    const nested =
      field === 'maxFailurePp' || field === 'sustainMinutes' || field === 'windowHours';
    return (
      <label className="field">
        {label}
        <input
          required
          className="input"
          type="number"
          step={decimal ? 'any' : 1}
          min={decimal ? Number.MIN_VALUE : 1}
          max={max}
          value={(nested ? plan.regression?.[field] : plan[field]) || ''}
          onChange={(e) => {
            const value = +e.target.value;
            setPlan(
              nested
                ? { ...plan, regression: { ...plan.regression!, [field]: value } }
                : { ...plan, [field]: value },
            );
          }}
        />
      </label>
    );
  };

  return (
    <div className="plan">
      <label className="field">
        {t.stageShares}
        <input
          required
          className="input"
          value={steps}
          aria-invalid={!valid}
          onChange={(event) => {
            const value = event.target.value;
            setSteps(value);
            setPlan({
              ...plan,
              steps: value
                .split(',')
                .map((step) => (/^\d+$/.test(step.trim()) ? Number(step) : 0)),
            });
          }}
        />
        <small>{valid ? plan.steps.map(fmt.percent).join(' → ') : t.stageHelp}</small>
      </label>
      <small>{changed ? t.restartPlan : t.continuePlan}</small>
      <div className="pair">
        {number('intervalMinutes', t.minutesPerStage, 10080)}
        {number('minDevices', t.minDevices, 1000000)}
      </div>
      <small>{t.observationHelp}</small>
      {number('failurePercent', t.failureLimit, 100)}
      <label className="field">
        {t.autoLimit}
        <input
          className="input"
          type="number"
          min={plan.steps[0] || 1}
          max={100}
          required
          value={plan.autoLimit ?? plan.steps[0] ?? 1}
          onChange={(e) => setPlan({ ...plan, autoLimit: +e.target.value })}
        />
        <small>{t.autoLimitHelp}</small>
      </label>
      <label className="check regression-toggle">
        <input
          type="checkbox"
          checked={!!plan.regression}
          onChange={(e) =>
            setPlan({
              ...plan,
              regression: e.target.checked
                ? (prior?.regression ?? {
                    maxFailurePp: 2,
                    sustainMinutes: 15,
                    windowHours: 24,
                  })
                : undefined,
            })
          }
        />
        {t.stopRegression}
      </label>
      {plan.regression && (
        <>
          <small>{t.stopHint}</small>
          <div className="pair">
            {number('maxFailurePp', t.increase, 100)}
            {number('sustainMinutes', t.sustain, 1440)}
          </div>
          {number('windowHours', t.compareWindow, 720)}
        </>
      )}
    </div>
  );
}
