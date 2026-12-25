import { useSamples } from './Samples';
import { useI18n } from './i18n';
import { useRef, useState } from 'react';
import { api, Policy, Audience, Release } from './api';
import { useAccess } from './access';
import { Preflight } from './Preflight';
import { Modal, Confirm, Copy, useLoad, useAction } from './ui';
import { timer } from './timer';
import { quote } from './FirstRelease';

type Props = { app: string; dep: string };
const pretty = (value: unknown) => JSON.stringify(value, null, 2);

export function parseAudience(text: string): Audience {
  return text.trim() ? JSON.parse(text) : null;
}

export function Target({ text, set }: { text: string; set: (s: string) => void }) {
  const { t } = useI18n();

  return (
    <label className="field">
      <span className="caps">{t.audienceJson}</span>
      <textarea
        data-json
        rows={2}
        className="textarea mono"
        value={text}
        placeholder={'{"tier":["pro"],"country":["FR","IT"]}'}
        onChange={(e) => set(e.target.value)}
      />
      <small className="muted">{t.matching}</small>
    </label>
  );
}

export function Guard({ app, dep }: Props) {
  const { t, issue } = useI18n();

  const { operate } = useAccess();
  const query = useLoad(() => api.policy(app, dep), [app, dep]);
  const { run, busy } = useAction();
  const s = query.data;
  if (!s) return <p>{issue(query.error) || t.loading}</p>;
  const number = (field: keyof Policy, label: string, max: number) => (
    <label className="field">
      <span className="caps">{label}</span>
      <input
        type="number"
        className="input"
        required
        min={1}
        max={max}
        value={Number(s[field])}
        onChange={(e) => query.setData({ ...s, [field]: +e.target.value })}
      />
    </label>
  );
  return (
    <form
      className="guard"
      onSubmit={(e) => {
        e.preventDefault();
        void run(() => api.savePolicy(app, dep, s), t.policySaved);
      }}
    >
      <h3>{t.autoStop}</h3>
      <p>{t.stopPolicy}</p>
      <div className="notice">{t.reportWarning}</div>
      <fieldset disabled={!operate}>
        <label className="check section">
          <input
            type="checkbox"
            checked={s.enabled}
            onChange={() => query.setData({ ...s, enabled: !s.enabled })}
          />
          {t.enableStop(dep)}
        </label>
        {number('minDevices', t.minReporting, 1000000)}
        {number('failurePercent', t.failurePercent, 100)}
        {number('windowHours', t.windowHours, 720)}
        {operate && (
          <button className="btn primary" disabled={busy}>
            {t.savePolicy}
          </button>
        )}
      </fieldset>
    </form>
  );
}

function packageMetadata(info: string) {
  const metadata = JSON.parse(info);
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata))
    throw Error('Use a JSON object for package metadata.');
  if (/-----BEGIN [^-]*PRIVATE KEY-----/.test(JSON.stringify(metadata)))
    throw Error('Remove the private key from package metadata.');
  metadata.appVersion ??= metadata.targetBinaryVersion;
  for (const key of ['proof', 'platform', 'sequence', 'packageHash']) {
    if (metadata[key] === null) delete metadata[key];
  }
  return metadata;
}

export function Upload({
  expectedRollout,
  expectPaused,
  app,
  dep,
  close,
  done,
}: Props & {
  expectPaused?: boolean;
  expectedRollout?: number;
  close: () => void;
  done: () => void;
}) {
  const { t, fmt } = useI18n();

  const samples = useSamples();
  const [file, setFile] = useState<File | undefined>(() =>
    samples ? new File([], 'demo.zip') : undefined,
  );
  const [info, setInfo] = useState(() => samples?.release(app, dep) ?? '');
  const { run, busy } = useAction();
  const editor = useRef<HTMLDetailsElement>(null);
  const readInfo = () => {
    try {
      const metadata = packageMetadata(info);
      if (expectPaused && metadata.isDisabled !== true) throw Error(t.pausedMismatch);
      if (expectedRollout !== undefined && (metadata.rollout ?? 100) !== expectedRollout)
        throw Error(t.shareMismatch + ' ' + fmt.percent(expectedRollout));
      return metadata;
    } catch (error) {
      // Keep invalid metadata visible and editable without discarding the ZIP.
      if (editor.current) {
        editor.current.open = true;
        editor.current.querySelector('textarea')?.focus();
      }
      throw error;
    }
  };
  return (
    <Modal title={t.uploadTo(app + ' / ' + dep)} onClose={close} locked={busy}>
      {!samples && <p className="muted">{t.previewPrivacy}</p>}
      <Preflight
        app={app}
        dep={dep}
        disabled={!file || !info.trim() || busy}
        submitting={busy}
        action={t.uploadRelease}
        close={close}
        metadata={readInfo}
        submit={async () => {
          if (!file) return false;
          const release = await run(async () => {
            const form = new FormData();
            const info = readInfo();
            delete info.modulePlan;
            form.append('packageInfo', JSON.stringify(info));
            form.append('package', file);
            return api.upload(app, dep, form);
          }, t.uploaded);
          if (!release) return false;
          done();
          close();
          return true;
        }}
      >
        {samples ? (
          <p>
            {samples.notice} <code>demo.zip</code>
          </p>
        ) : (
          <>
            <p>{t.prepareFiles()}</p>
            <label className="field">
              {t.zipPackage}
              <input type="file" accept=".zip" onChange={(e) => setFile(e.target.files?.[0])} />
            </label>
            <label className="field">
              {t.metadata}
              <input
                type="file"
                accept=".json"
                disabled={busy}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  setInfo('');
                  if (f) await run(async () => setInfo(await f.text()));
                }}
              />
            </label>
          </>
        )}
        <details ref={editor} className="upload-editor">
          <summary>{t.editMetadata}</summary>
          <label className="field">
            {t.packageInfo}
            <textarea
              rows={7}
              className="textarea mono"
              placeholder={pretty({
                appVersion: '1.0.0',
                runtime: 'ios-1',
                rollout: 10,
                isDisabled: true,
              })}
              spellCheck={false}
              disabled={busy}
              value={info}
              onChange={(e) => setInfo(e.target.value)}
            />
          </label>
        </details>
      </Preflight>
    </Modal>
  );
}

export function Rollback({
  app,
  dep,
  release: r,
  current,
  fix,
  protectedDeployment,
  close,
  done,
}: Props & {
  release: Release;
  current?: string;
  fix: () => void;
  protectedDeployment: boolean;
  close: () => void;
  done: () => void;
}) {
  const { t } = useI18n();
  const samples = useSamples();
  const { run, busy } = useAction();
  const [upload, setUpload] = useState(false);
  const [checked, setChecked] = useState(false);
  const [file, setFile] = useState<File>();
  const [invalid, setInvalid] = useState(false);

  async function submit(proof?: string) {
    return run(async () => {
      await api.rollback(app, dep, r.label, proof, current);
      done();
      return true;
    }, t.rollbackSubmitted);
  }

  if (!r.runtime || samples)
    return (
      <Confirm
        title={t.rollbackQuestion(r.label)}
        body={
          <>
            <p>{t.republish(r.label, dep)}</p>
            {samples && <p>{samples.notice}</p>}
            {!r.signed && <strong>{t.unsignedRelease}</strong>}
          </>
        }
        confirm={t.rollBack}
        onClose={close}
        onConfirm={() => submit(samples ? 'demo-only' : undefined)}
      />
    );

  const { state = 'manual', low, high } = r.rollbackData ?? {};
  const data = r.scope?.data;
  const compatible = state === 'compatible' && !!data;
  const blocked = state === 'incompatible';
  const canSign = !blocked && (compatible || checked);
  const platform = r.scope?.platform;
  const command = [
    'npx --no-install kivri rollback',
    quote(app),
    quote(dep),
    '--target',
    quote(r.label),
    ...(platform ? ['-p', quote(platform)] : []),
    '--expected-label',
    quote(current ?? ''),
    '--expected-hash',
    quote(r.packageHash),
    ...(upload && !compatible ? ['--data-compatible'] : []),
    upload
      ? '-k "$KEY_FILE" --out ' +
        quote('rollback-' + (platform ?? 'app') + '-' + current + '.jwt')
      : '--interactive',
  ].join(' ');

  async function authorize() {
    if (!canSign || !file || busy || !current) return;
    const proof = file.size <= 65536 ? await file.text().catch(() => '') : '';
    if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(proof.trim())) {
      setInvalid(true);
      return;
    }
    if (await submit(proof.trim())) close();
  }
  return (
    <Modal title={t.rollbackQuestion(r.label)} onClose={close} locked={busy}>
      <div className="rollback-help">
        <strong>
          {app} / {dep} · {current} → {t.rollbackSource} {r.label}
        </strong>
        {data && low !== undefined && high !== undefined && (
          <p className="rollback-range">
            {t.savedData} <b>{low === high ? low : low + '–' + high}</b>
            <span>
              {r.label} · {t.readableData}{' '}
              <b>{data.min === data.max ? data.min : data.min + '–' + data.max}</b>
            </span>
          </p>
        )}
        {blocked ? (
          <p className="notice" role="alert">
            {t.incompatibleData}
          </p>
        ) : (
          !compatible && (
            <label className="confirm-delivery row">
              <input
                type="checkbox"
                checked={checked}
                disabled={busy}
                onChange={(e) => {
                  setChecked(e.target.checked);
                  setFile(undefined);
                  setInvalid(false);
                }}
              />
              <span>{t.checkedData(r.label)}</span>
            </label>
          )
        )}
        {!blocked && (
          <p>
            {t.rollbackEffect} {protectedDeployment && t.reviewNeeded}
          </p>
        )}
        {canSign && (
          <>
            {timer && r.label === 'v1' && <p>{t.timerReturn}</p>}
            <div className="row rollout-choices" role="group" aria-label={t.signature}>
              <button
                type="button"
                className="btn sm"
                aria-pressed={!upload}
                disabled={busy}
                onClick={() => {
                  setUpload(false);
                  setFile(undefined);
                  setInvalid(false);
                }}
              >
                {t.rollbackConnected}
              </button>
              <button
                type="button"
                className="btn sm"
                aria-pressed={upload}
                disabled={busy}
                onClick={() => setUpload(true)}
              >
                {t.rollbackUpload}
              </button>
            </div>
            <p className="muted">{upload ? t.newSequence : t.rollbackTerminal}</p>
            {current && (
              <div className="release-command">
                <code>{command}</code>
                <Copy text={command} primary={!upload} />
              </div>
            )}
            {upload && (
              <label className="field">
                <span>{t.signedProof}</span>
                <input
                  type="file"
                  accept=".jwt"
                  disabled={busy}
                  onChange={(e) => {
                    setFile(e.target.files?.[0]);
                    setInvalid(false);
                  }}
                />
              </label>
            )}
            {upload && invalid && (
              <p role="alert" className="notice">
                {t.invalidAuthorization}
              </p>
            )}
          </>
        )}
      </div>
      <div className="actions">
        <button type="button" className="btn ghost" onClick={close} disabled={busy}>
          {t.cancel}
        </button>
        {blocked ? (
          <button type="button" className="btn primary" onClick={fix}>
            {t.newBundle}
          </button>
        ) : (
          canSign &&
          (upload ? (
            <button
              type="button"
              className="btn primary"
              disabled={!current || !file || busy || invalid}
              onClick={authorize}
            >
              {t.rollBack}
            </button>
          ) : (
            <button
              type="button"
              className="btn"
              onClick={() => {
                close();
                done();
              }}
            >
              {t.refresh}
            </button>
          ))
        )}
      </div>
    </Modal>
  );
}
