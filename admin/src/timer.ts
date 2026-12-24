// Only the isolated example server adds this marker. It changes hints and defaults, never permissions.
const meta = document.querySelector('meta[name="kivri-sample"][content="timer"]');
export const timer = !!meta;
export const recoveryDrill = !!meta?.hasAttribute('data-recovery');
export const afterReadyDrill = !!meta?.hasAttribute('data-after-ready');
