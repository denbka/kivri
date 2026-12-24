import { useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from './i18n';
import { Icon } from './Icon';
import { screenLink, tabs, type Tab, type Screen } from './routes';
import { Modal } from './ui';
import type { AppSummary, Platform } from './api';

export const platforms = { ios: 'iOS', android: 'Android' };
export type Target = {
  id: string;
  name: string;
  platform: Platform | null;
  deployments: { name: string }[];
};

export function PlatformLabel({ platform }: { platform: Platform }) {
  return (
    <span className="platform-label">
      <Icon name={platform} size={16} />
      {platforms[platform]}
    </span>
  );
}

export function TargetPicker({
  title,
  apps,
  screen,
  close,
}: {
  title: string;
  apps: Target[];
  screen: Screen;
  close: () => void;
}) {
  const { t } = useI18n();
  return (
    <Modal title={title} onClose={close}>
      <p className="muted">{t.chooseDeployment}</p>
      {apps.map((app) => (
        <div className="pick-app" key={app.id}>
          <div className="row">
            {app.platform && <PlatformLabel platform={app.platform} />}
            <b>{app.name}</b>
          </div>
          {app.deployments.map((dep) => (
            <a
              className="pick-target"
              key={dep.name}
              href={screenLink(app.name, dep.name, screen)}
              onClick={close}
            >
              {dep.name}
              <Icon name="caret" />
            </a>
          ))}
          {!app.deployments.length && (
            <a className="pick-target" href={'#/' + encodeURIComponent(app.name)} onClick={close}>
              {t.noDeployments}
              <Icon name="caret" />
            </a>
          )}
        </div>
      ))}
    </Modal>
  );
}

// Overview and settings share the same tools. Keep the chosen scope visible
// in the picker and skip it entirely for an unambiguous destination.
export function ProjectTools({ slot, apps }: { slot: HTMLElement | null; apps: Target[] }) {
  const { t } = useI18n();
  const [target, setTarget] = useState<Tab>();
  if (!slot || !apps.length) return null;
  const open = (tab: Tab) => {
    if (apps.length === 1 && apps[0].deployments.length === 1) {
      window.location.hash = screenLink(apps[0].name, apps[0].deployments[0].name, tab);
      return;
    }
    setTarget(tab);
  };
  return (
    <>
      <DeliveryNavigation slot={slot} open={open} />
      {target && (
        <TargetPicker
          title={target === 'flags' ? t.flagsConfig : t[target]}
          apps={apps}
          screen={target}
          close={() => setTarget(undefined)}
        />
      )}
    </>
  );
}

export function ProjectTitle({
  app,
  apps,
  dep,
  screen,
}: {
  app: AppSummary;
  apps: AppSummary[];
  dep?: string;
  screen: Screen;
}) {
  const { t } = useI18n();
  const [choose, setChoose] = useState<Target>();
  const membership = app.membership!;
  const targets = apps
    .filter((a) => a.membership?.projectId === membership.projectId)
    .map((a) => ({ ...a, platform: a.membership!.platform }))
    .sort((a, b) => b.platform.localeCompare(a.platform));
  // Keep only the section when changing scope. A review, draft or destructive action never follows.
  const destination = screen === 'danger' ? 'safety' : screen;
  return (
    <div className="project-title">
      <h1>
        <a href={'#projects/' + membership.projectId}>{membership.project.name}</a>
      </h1>
      <div className="row platform-pills" role="group" aria-label={t.platform}>
        {targets.map((target) => {
          const active = target.id === app.id;
          const match = dep && target.deployments.some((d) => d.name === dep);
          return (
            <button
              key={target.id}
              className="platform-pill"
              aria-pressed={active}
              title={target.name}
              onClick={() => {
                if (active) return;
                if (match) window.location.hash = screenLink(target.name, dep, destination);
                else setChoose(target);
              }}
            >
              <PlatformLabel platform={target.platform} />
            </button>
          );
        })}
      </div>
      <span className="app-identity">{app.name}</span>
      {choose && (
        <TargetPicker
          title={t.platform}
          apps={[choose]}
          screen={destination}
          close={() => setChoose(undefined)}
        />
      )}
    </div>
  );
}

const narrow = window.matchMedia('(max-width: 810px)');
function subscribe(listener: () => void) {
  narrow.addEventListener('change', listener);
  return () => narrow.removeEventListener('change', listener);
}

export function DeliveryNavigation({
  slot,
  active,
  open,
}: {
  slot: HTMLElement | null;
  active?: Tab;
  open: (tab: Tab) => void;
}) {
  const { t } = useI18n();
  const mobile = useSyncExternalStore(subscribe, () => narrow.matches);
  const side = slot && (!active || !mobile);
  const links = (
    <nav className={side ? 'tabs project-tools' : 'tabs'} aria-label={t.deployment}>
      {tabs.map((tab) => (
        <button
          key={tab}
          className={side ? 'nav-item' : 'tab'}
          aria-label={tab === 'flags' ? t.flagsConfig : t[tab]}
          aria-current={active === tab}
          onClick={() => open(tab)}
        >
          {side && <Icon name={tab} />}
          <span className={side ? 'nav-label' : undefined}>
            {tab === 'flags' ? (
              <>
                <span className="tab-long">{t.flagsConfig}</span>
                <span className="tab-short">{t.flagsShort}</span>
              </>
            ) : (
              t[tab]
            )}
          </span>
        </button>
      ))}
    </nav>
  );
  if (!side) return links;
  return createPortal(
    <>
      <div className="nav-title">{t.deliveryPanel}</div>
      {links}
    </>,
    slot,
  );
}
