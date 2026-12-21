import { useSamples } from '../Samples';
import { useState } from 'react';
import { api } from '../api';
import type { ModulePolicy, Inventory } from '../delivery';
import { useI18n } from '../i18n';
import { Modal, useAction } from '../ui';
import { Icon } from '../Icon';

const blank = { name: '', team: '', publicKey: '' };
const defaults: ModulePolicy = {
  platform: 'ios',
  mode: 'bundle',
  contract: '1.0.0',
  hostTeam: 'platform',
  modules: {},
};

function rows(policy: ModulePolicy) {
  return Object.entries(policy.modules).map(([name, { team, publicKey }]) => ({
    name,
    team,
    publicKey,
  }));
}

function valid(policy: ModulePolicy) {
  if (
    !['bundle', 'split'].includes(policy.mode) ||
    !['ios', 'android'].includes(policy.platform) ||
    typeof policy.contract !== 'string' ||
    typeof policy.hostTeam !== 'string' ||
    !policy.modules ||
    Array.isArray(policy.modules) ||
    typeof policy.modules !== 'object'
  )
    return false;
  const owners = rows(policy);
  return (
    owners.length <= 32 &&
    owners.every(
      ({ name, team, publicKey }) =>
        /^[a-z][a-z0-9_-]{0,47}$/.test(name) &&
        name !== 'host' &&
        !(name in Object.prototype) &&
        typeof team === 'string' &&
        /^[a-z][a-z0-9_-]{0,62}$/.test(team) &&
        typeof publicKey === 'string' &&
        /^-----BEGIN (RSA )?PUBLIC KEY-----/.test(publicKey.trim()) &&
        !publicKey.includes('PRIVATE KEY'),
    )
  );
}

type Props = {
  app: string;
  dep: string;
  existing?: Inventory;
  close: () => void;
  saved: (runtime: string) => void;
};

export function PolicyForm({ app, dep, existing, close, saved }: Props) {
  const { t } = useI18n();
  const samples = useSamples();
  const emptyOwner = samples ? { ...blank, publicKey: samples.publicKey } : blank;
  const [runtime, setRuntime] = useState(existing?.runtime ?? '');
  const [policy, setPolicy] = useState(existing?.config ?? defaults);
  const [owners, setOwners] = useState(existing ? rows(existing.config) : [emptyOwner]);
  const [confirmed, confirm] = useState(false);
  const { run, busy } = useAction();
  const update = (patch: Partial<ModulePolicy>) => {
    setPolicy({ ...policy, ...patch });
    confirm(false);
  };
  const change = (i: number, patch: Partial<typeof blank>) => {
    setOwners(owners.map((row, index) => (index === i ? { ...row, ...patch } : row)));
    confirm(false);
  };
  const importPolicy = async (file: File) => {
    if (file.size > 100000) throw Error(t.moduleInvalid);
    const raw = await file.text();
    if (raw.includes('PRIVATE KEY')) throw Error(t.moduleInvalid);
    const data = JSON.parse(raw);
    if (
      !data ||
      !valid(data) ||
      (existing &&
        (data.mode !== policy.mode ||
          data.contract !== policy.contract ||
          data.platform !== policy.platform))
    )
      throw Error(t.moduleInvalid);
    setPolicy(data);
    setOwners(rows(data));
    confirm(false);
  };
  const submit = async () => {
    const modules = Object.fromEntries(
      owners.map(({ name, team, publicKey }) => [name, { team, publicKey: publicKey.trim() }]),
    );
    const config = {
      mode: policy.mode,
      platform: policy.platform,
      hostTeam: policy.hostTeam,
      contract: policy.contract,
      modules,
    };
    if (Object.keys(modules).length !== owners.length || !valid(config))
      throw Error(t.moduleInvalid);
    await api.modulePolicy(app, dep, runtime, config, existing?.revision ?? 0);
    saved(runtime);
  };
  return (
    <Modal title={existing ? t.editOwners : t.newTrack} locked={busy} onClose={close}>
      <form
        className="policy-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (confirmed && !busy) void run(submit, t.policyUpdated);
        }}
      >
        <p className="muted">{existing ? t.ownerTransfer : t.initialVersion}</p>
        {samples ? (
          <p>{samples.notice}</p>
        ) : (
          <label className="field">
            {t.usePolicyFile}
            <input
              type="file"
              accept=".json"
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void run(() => importPolicy(file));
              }}
            />
          </label>
        )}
        <fieldset disabled={!!existing || busy}>
          <label className="field">
            {t.runtime}
            <input
              required
              className="input mono"
              pattern="[A-Za-z0-9_\-][A-Za-z0-9._\-]{0,99}"
              placeholder="ios-2026-01"
              value={runtime}
              onChange={(event) => {
                setRuntime(event.target.value);
                confirm(false);
              }}
            />
          </label>
          <div className="pair">
            <label className="field">
              {t.platform}
              <select
                className="select"
                value={policy.platform}
                onChange={(event) =>
                  update({ platform: event.target.value as ModulePolicy['platform'] })
                }
              >
                <option value="ios">iOS</option>
                <option value="android">Android</option>
              </select>
            </label>
            <label className="field">
              {t.hostContract}
              <input
                className="input"
                value={policy.contract}
                required
                maxLength={80}
                onChange={(event) => update({ contract: event.target.value })}
              />
            </label>
          </div>
          <label className="field">
            {t.deliveryMode}
            <select
              className="select"
              value={policy.mode}
              onChange={(event) => update({ mode: event.target.value as ModulePolicy['mode'] })}
            >
              <option value="bundle">{t.bundleMode}</option>
              <option value="split">{t.splitMode}</option>
            </select>
            <small>{policy.mode === 'bundle' ? t.bundleHint : t.splitHint}</small>
          </label>
        </fieldset>
        <label className="field">
          {t.hostTeam}
          <input
            className="input"
            required
            maxLength={63}
            value={policy.hostTeam}
            onChange={(event) => update({ hostTeam: event.target.value })}
          />
        </label>
        {owners.map(({ name, team, publicKey }, index) => (
          <fieldset className="owner-fields" key={index}>
            <div className="pair">
              <label className="field">
                {t.moduleId}
                <input
                  className="input"
                  value={name}
                  placeholder="training"
                  required
                  maxLength={48}
                  onChange={(event) => change(index, { name: event.target.value })}
                />
              </label>
              <label className="field">
                {t.team}
                <input
                  className="input"
                  value={team}
                  placeholder="practice"
                  required
                  maxLength={63}
                  onChange={(event) => change(index, { team: event.target.value })}
                />
              </label>
            </div>
            <label className="field">
              {t.moduleKey}
              <textarea
                required
                value={publicKey}
                rows={3}
                className="textarea mono"
                spellCheck={false}
                maxLength={2000}
                onChange={(event) => change(index, { publicKey: event.target.value })}
                placeholder="-----BEGIN PUBLIC KEY-----"
              />
            </label>
            <button
              type="button"
              className="btn sm ghost"
              onClick={() => {
                setOwners(owners.filter((_, i) => i !== index));
                confirm(false);
              }}
            >
              {t.removeModule}
            </button>
          </fieldset>
        ))}
        <button
          type="button"
          className="btn sm"
          disabled={owners.length >= 32}
          onClick={() => {
            setOwners([...owners, emptyOwner]);
            confirm(false);
          }}
        >
          <Icon name="plus" />
          {t.addModule}
        </button>
        <p>{t.modulePolicyHint}</p>
        <label className="check">
          <input
            type="checkbox"
            checked={confirmed}
            required
            onChange={(event) => confirm(event.target.checked)}
          />
          {t.policyConfirm}
        </label>
        <div className="actions">
          <button type="button" className="btn ghost" onClick={close}>
            {t.cancel}
          </button>
          <button className="btn primary" disabled={!confirmed || busy}>
            {t.save}
          </button>
        </div>
      </form>
    </Modal>
  );
}
