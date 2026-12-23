import { useI18n } from './i18n';
import { useId, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { SettingInput } from './api';
import { parseAudience, Target } from './Controls';
import { Modal, useAction } from './ui';

function localInput(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

const pretty = (value: unknown) => JSON.stringify(value, null, 2);
const keyPattern = '[A-Za-z][A-Za-z0-9_.\\-]{0,79}';

// Every panel belongs to one draft. Bring the first invalid input into
// view before asking the browser to explain the problem.
function firstInvalid(form: HTMLFormElement, fixJson: string) {
  for (const field of form.querySelectorAll<HTMLTextAreaElement>('textarea[data-json]')) {
    field.setCustomValidity('');
    if (!field.value.trim() && !field.required) continue;
    try {
      JSON.parse(field.value);
    } catch {
      field.setCustomValidity(fixJson);
    }
  }
  return form.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
    'input:invalid,textarea:invalid,select:invalid',
  );
}

export function SettingForm({
  initial,
  governed,
  close,
  save,
}: {
  initial: SettingInput;
  governed: boolean;
  close: () => void;
  save: (s: SettingInput) => Promise<void>;
}) {
  const { t, fmt } = useI18n();

  const panelId = useId();
  const [panel, show] = useState('values');
  const [s, set] = useState(initial);
  const [value, setValue] = useState(pretty(s.value));
  const [fallback, setFallback] = useState(pretty(s.fallback));
  const [target, setTarget] = useState(s.audience ? pretty(s.audience) : '');
  const [expiry, setExpiry] = useState(localInput(s.expiresAt));
  const [goal, setGoal] = useState(s.experiment?.goal ?? '');
  const [minimum, setMinimum] = useState(s.experiment?.minDevices ?? 20);
  const [measure, setMeasure] = useState(!!s.experiment);
  // Match device/rules.ts. An empty object also reaches every eligible device.
  const scoped = !/^(?:null|\{\s*\})?$/.test(target.trim());
  const validSplit = value !== fallback && s.rollout > 0 && s.rollout < 100;
  const { run, busy } = useAction();
  const flag = s.kind === 'flag';
  const unavailable =
    !s.enabled || s.archived || s.rollout === 0 || (expiry && Date.parse(expiry) <= Date.now());
  const title = flag
    ? s.revision
      ? t.editFlag
      : t.newFlag
    : s.revision
      ? t.editConfig
      : t.newConfig;

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || (measure && !validSplit)) return;

    const invalid = firstInvalid(e.currentTarget, t.fixJson);
    if (invalid) {
      const section = invalid.closest<HTMLElement>('[data-panel]')?.dataset.panel;
      if (section) flushSync(() => show(section));
      invalid.focus();
      invalid.reportValidity();
      return;
    }

    void run(
      () =>
        save({
          ...s,
          owner: s.owner?.trim() || null,
          // Preserve sub-minute precision when editing unrelated fields.
          expiresAt:
            expiry === localInput(s.expiresAt)
              ? s.expiresAt
              : expiry
                ? new Date(expiry).toISOString()
                : null,
          value: JSON.parse(value),
          fallback: JSON.parse(fallback),
          audience: parseAudience(target),
          experiment: measure ? { goal, minDevices: minimum } : null,
        }),
      governed ? t.submittedChange : t.saved(s.key),
    );
  }

  const field = (label: string, v: string, fn: (v: string) => void) => (
    <label className="field">
      <span>{label}</span>
      {s.kind === 'flag' ? (
        <select className="select" value={v} onChange={(e) => fn(e.target.value)}>
          <option>true</option>
          <option>false</option>
        </select>
      ) : (
        <textarea
          data-json
          required
          className="textarea mono"
          rows={3}
          value={v}
          onChange={(e) => fn(e.target.value)}
        />
      )}
    </label>
  );
  return (
    <Modal title={title} onClose={close} locked={busy}>
      <form className="setting-editor" noValidate onSubmit={submit}>
        <div className="editor-panels" role="group" aria-label={title}>
          {[
            ['values', t.valuePanel],
            ['delivery', t.deliveryPanel],
            ['properties', t.propertyPanel],
          ].map(([id, name]) => (
            <button
              type="button"
              key={id}
              aria-pressed={panel === id}
              aria-controls={panelId + id}
              onClick={() => show(id)}
            >
              {name}
            </button>
          ))}
        </div>
        <div data-panel="values" id={panelId + 'values'} hidden={panel !== 'values'}>
          <label className="field">
            {t.key}
            <input
              className="input mono"
              required
              pattern={keyPattern}
              maxLength={80}
              disabled={!!s.revision}
              value={s.key}
              onChange={(e) => set({ ...s, key: e.target.value })}
            />
          </label>
          <div className="pair">
            {field(flag ? t.value : t.valueJson, value, setValue)}
            {field(flag ? t.fallback : t.fallbackJson, fallback, setFallback)}
          </div>
        </div>
        <div data-panel="delivery" id={panelId + 'delivery'} hidden={panel !== 'delivery'}>
          <div className="pair">
            <label className="field">
              {t.binaryRange}
              <input
                className="input"
                required
                value={s.appVersion}
                onChange={(e) => set({ ...s, appVersion: e.target.value })}
              />
            </label>
            <label className="field">
              {t.rollout} · {fmt.percent(s.rollout)}
              <input
                type="range"
                min={0}
                max={100}
                value={s.rollout}
                onChange={(e) => set({ ...s, rollout: +e.target.value })}
              />
            </label>
          </div>
          <Target text={target} set={setTarget} />
          {flag && (
            <label className="check">
              <input
                type="checkbox"
                checked={measure}
                onChange={(e) => setMeasure(e.target.checked)}
              />
              {t.trackExperiment}
            </label>
          )}
          {measure && (
            <div className="plan experiment-plan">
              <div className="pair">
                <label className="field">
                  {t.goalKey}
                  <input
                    className="input mono"
                    placeholder="lesson_completed"
                    maxLength={80}
                    required
                    pattern={keyPattern}
                    value={goal}
                    onChange={(e) => setGoal(e.target.value)}
                  />
                </label>
                <label className="field">
                  {t.perVariant}
                  <input
                    type="number"
                    className="input"
                    required
                    min={5}
                    max={1000000}
                    value={minimum || ''}
                    onChange={(e) => setMinimum(+e.target.value)}
                  />
                </label>
              </div>
              <small>{t.resetComparisonHint}</small>
            </div>
          )}
        </div>
        <div data-panel="properties" id={panelId + 'properties'} hidden={panel !== 'properties'}>
          <label className="field">
            {t.description}
            <input
              className="input"
              maxLength={500}
              value={s.description}
              onChange={(e) => set({ ...s, description: e.target.value })}
            />
          </label>
          <div className="pair setting-ownership">
            <label className="field">
              {t.owner}
              <input
                className="input"
                value={s.owner ?? ''}
                maxLength={80}
                placeholder={t.ownerPlaceholder}
                onChange={(e) => set({ ...s, owner: e.target.value })}
              />
            </label>
            <label className="field">
              {t.expiryLocal}
              <input
                type="datetime-local"
                className="input"
                value={expiry}
                onChange={(e) => setExpiry(e.target.value)}
              />
            </label>
          </div>
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={s.enabled}
            onChange={() => set({ ...s, enabled: !s.enabled })}
          />
          {t.enabled}
        </label>
        <div className="setting-scope">
          <div className="row">
            <strong>
              {unavailable ? t.fallbackOnly : t.flagRollout(fmt.percent(s.rollout))}
            </strong>
            <span>{s.appVersion === '*' ? t.allVersions : s.appVersion}</span>
            <span>{scoped ? t.targeted : t.everyone}</span>
          </div>
          {panel !== 'delivery' && scoped && <code>{target.trim()}</code>}
          {measure && (
            <span>
              {t.experiment} · {goal || '—'} · {t.perVariant} ≥ {fmt.number(minimum)}
            </span>
          )}
          {expiry && (
            <span>
              {t.expires} · {fmt.date(expiry)}
            </span>
          )}
        </div>
        {(s.archived || (expiry && Date.parse(expiry) <= Date.now())) && (
          <p className="notice">{s.archived ? t.archivedFallback : t.expiredFallback}</p>
        )}
        {measure && !validSplit && (
          <p className="notice" role="alert">
            {t.differentValues}
          </p>
        )}
        <p className="muted">{governed ? t.reviewNote : t.unprotectedSettings}</p>
        <div className="actions">
          <button type="button" className="btn ghost" onClick={close}>
            {t.cancel}
          </button>
          <button className="btn primary" disabled={busy || (measure && !validSplit)}>
            {governed ? t.submitChange : t.save}
          </button>
        </div>
      </form>
    </Modal>
  );
}
