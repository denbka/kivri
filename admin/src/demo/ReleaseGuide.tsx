import { useAccess } from '../access';
import { useI18n } from '../i18n';
import { useSamples, type GuideProps } from '../Samples';
import { demoText } from './messages';
import { canSimulateLaunch, simulateLaunch, simulateStage } from './releases';

export function ReleaseGuide({ app, release: r, refresh, analytics }: GuideProps) {
  const { me } = useAccess();
  const { language, t, fmt } = useI18n();
  const text = demoText[language];
  const { switchUser } = useSamples()!;

  const pending = r.approval === 'pending';
  const team =
    pending &&
    r.composition?.requiredTeams.find(
      (name) => !r.composition?.approvals.some((v) => v.team === name),
    );

  const next = r.automation?.steps.find((n) => n > (r.rollout ?? 100));
  const held = next && next > (r.automation?.autoLimit ?? r.automation?.steps[0] ?? 1);
  const self = [r.requestedBy, r.submittedBy].includes(me.id);
  const needsReviewer = !team && (pending || held) && (self || me.scope);
  const active = !pending && !r.isDisabled && r.approval !== 'rejected';

  const waiting = canSimulateLaunch(app, r);
  function instruction() {
    if (team) return text.owner;
    if (needsReviewer) return text.independent;
    if (pending) return text.review;
    if (r.approval === 'rejected') return text.rejected;
    if (r.stoppedAt && r.runtimeFailures) return text.stopped;
    if (r.isDisabled) return text.paused;
    if (waiting) return text.waiting;
    if (held) return text.hold;
    return r.releaseMethod === 'Rollback' ? text.rollback : text.ready;
  }

  function advance() {
    simulateStage(app, r.deployment, r.label);
    refresh();
  }

  return (
    <aside className="demo-guide" aria-live="polite">
      <span>{instruction()}</span>
      {waiting ? (
        <button
          className="btn sm"
          onClick={() => {
            simulateLaunch(app, r);
            refresh();
          }}
        >
          {text.openApp}
        </button>
      ) : team && !me.scope?.teams?.includes(team) ? (
        <button className="btn sm" onClick={() => switchUser(team, team)}>
          {text.switch} · {team}
        </button>
      ) : needsReviewer ? (
        <button className="btn sm" onClick={() => switchUser('Sam')}>
          Sam · {t.approver}
        </button>
      ) : me.role !== 'admin' && !pending && !held ? (
        <button className="btn sm" onClick={() => switchUser('Alex')}>
          Alex · {t.admin}
        </button>
      ) : (
        active && (
          <button className="btn sm" onClick={analytics}>
            {t.analytics}
          </button>
        )
      )}
      {active && next && !held && (
        <button className="btn sm" onClick={advance}>
          {text.advance} · {fmt.percent(next)}
        </button>
      )}
    </aside>
  );
}
