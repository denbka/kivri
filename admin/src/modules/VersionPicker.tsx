import { useState } from 'react';
import { useI18n } from '../i18n';
import { useAccess } from '../access';
import { api, type Release } from '../api';
import { type Inventory, type Artifact, type ModuleLock } from '../delivery';
import { Modal, useAction } from '../ui';
import { Icon } from '../Icon';
import { useItemView } from '../useItemView';
import { downloadJSON } from '../download';
import { ArtifactUpload } from './ArtifactUpload';

type Props = {
  visible: boolean;
  track: Inventory;
  app: string;
  dep: string;
  releases: Release[];
  refresh: () => void;
};
type Pins = Record<string, string>;

export function VersionPicker({ app, dep, track, releases, refresh, visible }: Props) {
  const { t, fmt, issue } = useI18n();
  const { teams, publish } = useAccess();
  const { run, busy } = useAction();
  const itemView = useItemView();
  const [upload, setUpload] = useState(false);
  const [lock, setLock] = useState<ModuleLock>();
  const [versions, setVersions] = useState<Pins>({});
  const [validation, setValidation] = useState('');
  const [older, setOlder] = useState<{ rows: Artifact[]; next: string | null }>();
  const { runtime, config, current } = track;
  const previous = Object.fromEntries(
    (current?.modules ?? []).map((item) => [item.name, item.version]),
  );
  const names = [...new Set([...Object.keys(config.modules), ...Object.keys(previous)])].sort();
  const name = itemView.selected;
  const owner = config.modules[name];
  const base = (id: string) => previous[id] || '';
  const pin = (id: string) => (config.modules[id] ? (versions[id] ?? base(id)) : '');
  const changes = names.filter((id) => base(id) !== pin(id));
  const next = older ? older.next : track.next;
  const all = [...track.artifacts, ...(older?.rows ?? [])];
  const copies = Array.from(
    new Map(all.filter((item) => item.name === name).map((item) => [item.id, item])).values(),
  );
  const selected = copies.find((item) => item.version === pin(name));
  const approved = releases.filter(
    (r) => r.approval === 'approved' && r.composition && r.label !== track.label,
  );
  const choose = (version: string) => {
    setVersions({ ...versions, [name]: version });
    setValidation('');
  };

  const more = () =>
    run(async () => {
      if (!next) return;
      const page = await api.inventory(app, dep, runtime, next);
      if (track.head !== page.head || track.revision !== page.revision) {
        refresh();
        return;
      }
      setOlder({ rows: [...(older?.rows ?? []), ...page.artifacts], next: page.next });
    });

  async function check() {
    setValidation('');
    const pins = Object.fromEntries(names.filter(pin).map((id) => [id, pin(id)]));
    try {
      setLock(await api.modulePlan(app, dep, track, pins));
    } catch (error) {
      setValidation((error as Error).message);
    }
  }
  async function exportVersion(item: Artifact) {
    const { name, hash, proof, source } = await api.moduleFile(app, dep, runtime, item);
    downloadJSON(name + '-' + item.version + '.json', { name, hash, proof, source });
  }

  // Keep the draft pins when inspecting the policy for the same runtime.
  if (!visible) return null;
  return (
    <>
      <div className="version-board">
        {!name && (
          <div className="pin-sheet">
            <div className="pin-grid pin-labels muted">
              <span>{t.moduleId}</span>
              <span id="pin-approved">{t.approvedVersion}</span>
              <span id="pin-selected">{t.selectedVersion}</span>
            </div>
            {names.map((id, index) => (
              <div className="pin-grid pin-line" key={id}>
                <span>
                  <button
                    type="button"
                    className="row-trigger"
                    aria-describedby={`pin-team-${index} pin-approved pin-base-${index} pin-selected pin-pick-${index}`}
                    {...itemView.itemProps(id)}
                  >
                    {id}
                  </button>
                  <small id={'pin-team-' + index}>{config.modules[id]?.team ?? t.absent}</small>
                </span>
                <span className="mono" id={'pin-base-' + index}>
                  {base(id) || t.builtIn}
                </span>
                <span className="mono" id={'pin-pick-' + index}>
                  {changes.includes(id) && <Icon name="forward" size={14} />}
                  {pin(id) || t.builtIn}
                  <Icon name="caret" size={15} />
                </span>
              </div>
            ))}
            {!names.length && <p>{t.noVersions}</p>}
          </div>
        )}
        {name && (
          <div className="pin-panel" aria-label={name} role="region">
            <button className="btn ghost" {...itemView.backProps}>
              <Icon name="back" />
              {t.moduleList}
            </button>
            <div className="row">
              <h3>{name}</h3>
              <span className="spacer" />
              {owner && publish(owner.team) && (
                <button className="btn sm" onClick={() => setUpload(true)}>
                  <Icon name="upload" size={14} />
                  {t.uploadArtifact}
                </button>
              )}
            </div>
            {owner ? (
              <details className="module-inspect">
                <summary>
                  {owner.team} · {t.keyVisible}
                </summary>
                <code>{owner.publicKey}</code>
              </details>
            ) : (
              <p>{t.ownerTransfer}</p>
            )}
            {owner && (
              <>
                <label className="field">
                  {t.pinVersion}
                  <select
                    className="select"
                    value={pin(name)}
                    disabled={!!track.pending}
                    onChange={(event) => choose(event.target.value)}
                  >
                    <option value="">{t.builtIn}</option>
                    {pin(name) && !selected && <option>{pin(name)}</option>}
                    {copies.map((item) => (
                      <option key={item.id} value={item.version}>
                        {item.version}
                      </option>
                    ))}
                  </select>
                </label>
                {selected && (
                  <div className="requirements">
                    <strong>{t.requirements}</strong>
                    {Object.entries(selected.requires).map(([id, range]) => (
                      <div key={id} className="row">
                        <span>{id}</span>
                        <code>{range}</code>
                        <span className="spacer" />
                        <b>{id === 'host' ? config.contract : pin(id) || t.builtIn}</b>
                      </div>
                    ))}
                  </div>
                )}
                {!!approved.length && (
                  <label className="field">
                    {t.selectFromRelease}
                    <select
                      className="select"
                      value=""
                      disabled={!!track.pending}
                      onChange={(event) => {
                        const source = approved.find((r) => r.label === event.target.value);
                        if (source)
                          choose(
                            source.composition?.modules.find((item) => item.name === name)
                              ?.version ?? '',
                          );
                      }}
                    >
                      <option value="" disabled>
                        —
                      </option>
                      {approved.map((r) => (
                        <option key={r.label} value={r.label}>
                          {r.label} ·{' '}
                          {r.composition?.modules.find((item) => item.name === name)?.version ??
                            t.builtIn}
                        </option>
                      ))}
                    </select>
                    <small>{t.keepModules}</small>
                  </label>
                )}
              </>
            )}
            <h4>{t.signedVersions}</h4>
            {!copies.length && <small>{t.noVersions}</small>}
            {copies.map((item) => (
              <details key={item.id} className="module-inspect">
                <summary>
                  <b className="mono">{item.version}</b> · {fmt.date(item.createdAt)}
                </summary>
                <p>
                  SHA-256 · <code>{item.hash}</code>
                </p>
                <p>
                  {t.keyVisible} · <code>{item.keyId}</code>
                </p>
                <p>
                  {t.actor} · <code>{item.actor}</code>
                  {item.size > 0 ? ' · ' + fmt.bytes(item.size) : ''}
                </p>
                {(!teams || teams.includes(owner?.team)) && (
                  <button
                    className="btn sm"
                    disabled={busy}
                    onClick={() => void run(() => exportVersion(item))}
                  >
                    {t.artifactDownload}
                  </button>
                )}
              </details>
            ))}
            {next && (
              <button className="btn sm" disabled={busy} onClick={more}>
                {t.older}
              </button>
            )}
          </div>
        )}
        <div className="lock-actions">
          <small>{t.checkCompatibility}</small>
          {validation && (
            <p role="alert" className="notice">
              {issue(validation)}
            </p>
          )}
          <div className="row">
            <button
              className={track.pending ? 'btn' : 'btn primary'}
              disabled={busy || !!track.pending}
              onClick={() => void run(check)}
            >
              {t.reviewLock}
            </button>
            {changes.length > 0 && (
              <button
                className="btn ghost sm"
                onClick={() => {
                  setVersions({});
                  setValidation('');
                }}
              >
                {t.resetVersions}
              </button>
            )}
          </div>
        </div>
      </div>
      {upload && (
        <ArtifactUpload
          app={app}
          dep={dep}
          name={name}
          track={track}
          close={() => setUpload(false)}
          done={() => {
            setUpload(false);
            setOlder(undefined);
            refresh();
          }}
        />
      )}
      {lock && (
        <Modal title={t.versionLock} onClose={() => setLock(undefined)}>
          <p>{t.newLockHint}</p>
          <p className="mono">
            {app} / {dep} · {runtime} · {t.modulePolicy} r{lock.policyRevision} · {t.sequence}{' '}
            {lock.base}
          </p>
          {names.map((id) => (
            <div className="lock-version" key={id}>
              <strong>{id}</strong> · {base(id) || t.builtIn} →{' '}
              {lock.modules[id]?.version ?? t.builtIn}
              {lock.modules[id] && (
                <div>
                  <code>{lock.modules[id].hash}</code>
                </div>
              )}
            </div>
          ))}
          <div className="actions">
            <button className="btn ghost" onClick={() => setLock(undefined)}>
              {t.cancel}
            </button>
            <button
              className="btn primary"
              onClick={() => {
                downloadJSON('lock.json', lock);
                setLock(undefined);
              }}
            >
              {t.downloadLock}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
