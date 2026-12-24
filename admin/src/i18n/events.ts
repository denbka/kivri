import type { formatters, Messages } from './format';

// These are API enum values. Never run app names, descriptions or arbitrary JSON through the catalog.
export function eventLabels(t: Messages, fmt: ReturnType<typeof formatters>) {
  const events: Record<string, string> = {
    test: t.testNotification,
    stageConfirmed: t.confirmedStage,
    Upload: t.uploadMethod,
    ownerApproved: t.ownerApproved,
    ownerRejected: t.ownerRejected,
    moduleLoaded: t.moduleLoaded,
    moduleError: t.moduleError,
    Promote: t.promoteMethod,
    Rollback: t.rollbackMethod,
    releaseEdited: t.eventEdited,
    approved: t.approved,
    rejectedReview: t.releaseRejected,
    autoStop: t.stopped,
    stageAdvanced: t.eventAdvanced,
    settingSaved: t.eventSettingSaved,
    settingProposed: t.eventProposed,
    settingApproved: t.eventApproved,
    settingRejected: t.eventRejected,
    settingDisabled: t.eventDisabled,
    settingReviewEnabled: t.eventReviewOn,
    settingReviewDisabled: t.eventReviewOff,
    settingDeleted: t.eventSettingDeleted,
    policy: t.eventPolicy,
    download: t.eventDownload,
    ready: t.eventLaunch,
    crash: t.eventCrash,
    runtimeFailure: t.recovery.step.runtimeFailure,
    rejected: t.rejected,
    deliveryWaiting: t.recovery.step.waiting,
    deliveryFailed: t.recovery.step.deliveryFailed,
    resolve: t.eventCheck,
    exposure: t.eventExposure,
    conversion: t.eventConversion,
  };
  const deliveries: Record<string, string> = {
    queued: t.queued,
    sending: t.sending,
    sent: t.sent,
    cancelled: t.cancelled,
    failed: t.failedColumn,
    retry: t.retrying,
  };

  function variant(type: string, value: string) {
    // The variant of a review is the identity that performed it.
    if (
      (type === 'deliveryWaiting' || type === 'deliveryFailed') &&
      Object.hasOwn(t.recovery.reason, value)
    )
      return t.recovery.reason[value as keyof typeof t.recovery.reason];
    if (type === 'approved' || type === 'rejectedReview') return value;
    if (type === 'exposure' || type === 'conversion') {
      const match = /^(value|fallback)(@\d+)?$/.exec(value);
      if (match) return (match[1] === 'value' ? t.value : t.fallback) + (match[2] ?? '');
    }
    if (value === 'current' && type === 'resolve') return t.eventCurrent;
    if (value === 'archived' && type === 'settingSaved') return t.archived;
    if (value === 'off') return t.disabled;
    if (/^\d+(\.\d+)?%$/.test(value)) return fmt.percent(parseFloat(value));
    return value;
  }

  return {
    event: (type: string) => (Object.hasOwn(events, type) ? events[type] : type),
    deliveryStatus: (status: string) =>
      Object.hasOwn(deliveries, status) ? deliveries[status] : status,
    roleName: (role: string) =>
      role === 'admin' || role === 'operator' || role === 'viewer' || role === 'approver'
        ? t[role]
        : role,
    variant,
  };
}
