import { useSamples } from '../Samples';
import { useState } from 'react';
import { useI18n } from '../i18n';
import { api } from '../api';
import type { Inventory } from '../delivery';
import { Modal, useAction } from '../ui';

const decode = (data: string) =>
  Uint8Array.from(atob(data.replaceAll('-', '+').replaceAll('_', '/')), (char) =>
    char.charCodeAt(0),
  );
const text = (data: string) => new TextDecoder('utf-8', { fatal: true }).decode(decode(data));

type Props = {
  app: string;
  dep: string;
  name: string;
  track: Inventory;
  close: () => void;
  done: () => void;
};

// Validate the file locally before it leaves the browser. The registry performs
// its own verification. No JavaScript from an artifact runs in the console.
async function inspect(file: File, { app, name, track }: Props) {
  if (file.size > 12 * 1024 * 1024) throw Error();
  const raw = await file.text();
  if (raw.includes('PRIVATE KEY')) throw Error();
  const item = JSON.parse(raw);
  const [header, data, sig, ...extra] = item.proof.split('.');
  const { contentHash, ota } = JSON.parse(text(data));
  if (
    item.name !== name ||
    contentHash !== item.hash ||
    extra.length ||
    JSON.parse(text(header)).alg !== 'RS256' ||
    ota.kind !== 'now-module-v1' ||
    ota.app !== app ||
    ota.platform !== track.config.platform ||
    ota.mode !== track.config.mode ||
    ota.runtime !== track.runtime ||
    ota.name !== name
  )
    throw Error();
  const pem = track.config.modules[name].publicKey.replace(/-----[^-]+-----|\s+/g, '');
  const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('spki', decode(pem), algorithm, false, ['verify']);
  if (
    !(await crypto.subtle.verify(
      algorithm,
      key,
      decode(sig),
      new TextEncoder().encode(header + '.' + data),
    ))
  )
    throw Error();
  const form = new FormData();
  form.set('proof', item.proof);
  if (track.config.mode === 'split') {
    const source = decode(item.source);
    const digest = await crypto.subtle.digest('SHA-256', source);
    const hex = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    if (hex !== contentHash || text(item.source).includes('PRIVATE KEY')) throw Error();
    form.set('file', new Blob([source]), 'module.js');
  } else if (item.source !== undefined) throw Error();
  return { version: String(ota.version), hash: String(contentHash), form };
}

export function ArtifactUpload(props: Props) {
  const { app, dep, name, track, close, done } = props;
  const { t } = useI18n();
  const { run, busy } = useAction();
  const samples = useSamples();
  const [artifact, setArtifact] = useState<Awaited<ReturnType<typeof inspect>> | undefined>(() =>
    samples?.artifact(track, name),
  );
  const [error, setError] = useState(false);
  return (
    <Modal title={t.uploadArtifact} onClose={close} locked={busy}>
      <p>{samples?.notice ?? t.artifactHint}</p>
      <p className="mono">
        {track.runtime} / {name} · {track.config.modules[name].team}
      </p>
      {!samples && (
        <label className="field">
          {t.artifactJSON}
          <input
            type="file"
            accept=".json"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              setArtifact(undefined);
              setError(false);
              if (file)
                void run(async () => {
                  try {
                    setArtifact(await inspect(file, props));
                  } catch {
                    setError(true);
                  }
                });
            }}
          />
        </label>
      )}
      {error && (
        <p role="alert" className="notice">
          {t.invalidArtifact}
        </p>
      )}
      {artifact && (
        <p>
          <b>
            {name} {artifact.version}
          </b>
          <br />
          <code>SHA-256 · {artifact.hash}</code>
        </p>
      )}
      <div className="actions">
        <button className="btn ghost" onClick={close} disabled={busy}>
          {t.cancel}
        </button>
        <button
          className="btn primary"
          disabled={!artifact || busy}
          onClick={() =>
            artifact &&
            void run(async () => {
              await api.publishModule(app, dep, track.runtime, name, artifact.form);
              done();
            }, t.versionRegistered)
          }
        >
          {t.uploadArtifact}
        </button>
      </div>
    </Modal>
  );
}
