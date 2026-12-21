import { useI18n } from './i18n';
import { useState } from 'react';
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

  const [s, set] = useState(initial);
  const [value, setValue] = useState(pretty(s.value));
  const [fallback, setFallback] = useState(pretty(s.fallback));
  const [target, setTarget] = useState(s.audience ? pretty(s.audience) : '');
  const [expiry, setExpiry] = useState(localInput(s.expiresAt));
  const [goal, setGoal] = useState(s.experiment?.goal ?? '');
  const [minimum, setMinimum] = useState(s.experiment?.minDevices ?? 20);
  const [measure, setMeasure] = useState(!!s.experiment);
  const validSplit = value !== fallback && s.rollout > 0 && s.rollout < 100;
  const { run, busy } = useAction();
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
    <Modal
      title={
        s.kind === 'flag'
          ? s.revision
            ? t.editFlag
            : t.newFlag
          : s.revision
            ? t.editConfig
            : t.newConfig
      }
      onClose={close}
      locked={busy}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (busy || (measure && !validSplit)) return;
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
        }}
      >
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
        {(s.archived || (expiry && Date.parse(expiry) <= Date.now())) && (
          <p className="notice">{s.archived ? t.archivedFallback : t.expiredFallback}</p>
        )}
        <div className="pair">
          {field(t.valueJson, value, setValue)}
          {field(t.fallbackJson, fallback, setFallback)}
        </div>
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
        <div className="row">
          <label className="check">
            <input
              type="checkbox"
              checked={s.enabled}
              onChange={() => set({ ...s, enabled: !s.enabled })}
            />
            {t.enabled}
          </label>
          {s.kind === 'flag' && (
            <label className="check">
              <input
                type="checkbox"
                checked={measure}
                onChange={(e) => setMeasure(e.target.checked)}
              />
              {t.trackExperiment}
            </label>
          )}
        </div>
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
            {!validSplit && <p role="alert">{t.differentValues}</p>}
            <small>{t.resetComparisonHint}</small>
          </div>
        )}
        {governed && <p className="muted">{t.reviewChanges}</p>}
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
