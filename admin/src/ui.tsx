import { useI18n } from './i18n';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';
import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';

// ---- toast ------------------------------------------------------------------

type Toast = { text: string; error?: boolean } | null;
const ToastCtx = createContext<(text: string, error?: boolean) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const { issue } = useI18n();

  const [toast, setToast] = useState<Toast>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const show = useCallback((text: string, error = false) => {
    window.clearTimeout(timer.current);
    setToast({ text, error });
    timer.current = window.setTimeout(() => setToast(null), error ? 6000 : 2600);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {toast &&
        createPortal(
          <div className={`toast${toast.error ? ' error' : ''}`} role="status">
            {toast.error ? issue(toast.text) : toast.text}
          </div>,
          document.body,
        )}
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx);

/** Run an action, toast its error, report success. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async <T,>(fn: () => Promise<T>, success?: string): Promise<T | undefined> => {
      setBusy(true);
      try {
        const out = await fn();
        if (success) toast(success);
        return out;
      } catch (e) {
        toast(
          e instanceof SyntaxError ? 'Fix the JSON syntax and try again.' : (e as Error).message,
          true,
        );
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [toast],
  );
  return { run, busy };
}

// ---- data loading -----------------------------------------------------------

export function useLoad<T>(load: () => Promise<T>, deps: unknown[], enabled = true) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    setError(null);
    if (!enabled) {
      setData(null);
      return;
    }
    load()
      .then((d) => live && setData(d))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick, enabled]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, reload, setData };
}

export function useRefresh(reload: () => void) {
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) reload();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [reload]);
}

// ---- modal ------------------------------------------------------------------

function visibleControl(el: HTMLElement) {
  return (
    el.getClientRects().length > 0 &&
    el.checkVisibility?.() !== false &&
    (!el.closest('details:not([open])') || el.matches('summary'))
  );
}

export function Modal({
  title,
  onClose,
  children,
  locked = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  locked?: boolean;
}) {
  const { t } = useI18n();

  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = document.getElementById('root')!;
    const prior = document.activeElement as HTMLElement | null;
    root.inert = true;
    const fields = dialog.current?.querySelectorAll<HTMLElement>(
      'input:enabled:not([type=checkbox]),textarea:enabled,select:enabled',
    );
    const target = Array.from(fields ?? []).find(visibleControl) ?? dialog.current;
    target?.focus({ preventScroll: true });
    return () => {
      root.inert = false;
      prior?.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <div
      className="scrim"
      onMouseDown={(e) => {
        if (!locked && e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (!locked && e.key === 'Escape') onClose();
        if (e.key !== 'Tab' || !dialog.current) return;
        const controls = [
          ...dialog.current.querySelectorAll<HTMLElement>(
            'button:enabled,input:enabled,select:enabled,textarea:enabled,a[href],summary,[tabindex="0"]',
          ),
        ].filter(visibleControl);
        const first = controls[0];
        const last = controls.at(-1);
        if (!first || !last) {
          e.preventDefault();
          return;
        }
        const current = document.activeElement;
        if (e.shiftKey && (current === first || current === dialog.current)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && current === last) {
          e.preventDefault();
          first.focus();
        }
      }}
    >
      <div
        className="modal"
        ref={dialog}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="row modal-title">
          <h2>{title}</h2>
          <span className="spacer" />
          {!locked && (
            <button className="btn ghost sm" aria-label={t.closeDialog} onClick={onClose}>
              <Icon name="close" />
            </button>
          )}
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function Copy({ text, label }: { text: string; label?: string }) {
  const { t } = useI18n();

  const { run } = useAction();
  return (
    <button className="btn sm" type="button" onClick={() => run(() => copy(text), t.copied)}>
      <Icon name="copy" size={14} />
      {label ?? t.copy}
    </button>
  );
}

export function Confirm({
  title,
  body,
  confirm,
  typed,
  onConfirm,
  onClose,
}: {
  title: string;
  body: ReactNode;
  confirm: string;
  /** Require the user to type this word before confirming. */
  typed?: string;
  onConfirm: () => Promise<unknown> | void;
  onClose: () => void;
}) {
  const { t } = useI18n();

  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const ok = !typed || value === typed;
  return (
    <Modal title={title} onClose={onClose} locked={busy}>
      <div className="muted" style={{ marginBottom: 16 }}>
        {body}
      </div>
      {typed && (
        <div className="field">
          <span className="caps">{t.confirmName(typed)}</span>
          <input
            aria-label={t.confirmation}
            className="input mono"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </div>
      )}
      <div className="actions">
        <button className="btn ghost" disabled={busy} onClick={onClose}>
          {t.cancel}
        </button>
        <button
          className="btn primary"
          disabled={!ok || busy}
          onClick={async () => {
            setBusy(true);
            try {
              if ((await onConfirm()) !== undefined) onClose();
            } finally {
              setBusy(false);
            }
          }}
        >
          {confirm}
        </button>
      </div>
    </Modal>
  );
}

export function Prompt({
  title,
  label,
  placeholder,
  submit,
  onSubmit,
  onClose,
}: {
  title: string;
  label: string;
  placeholder?: string;
  submit: string;
  onSubmit: (value: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const { t } = useI18n();

  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onClose} locked={busy}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!value.trim()) return;
          setBusy(true);
          try {
            if ((await onSubmit(value.trim())) !== undefined) onClose();
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="field">
          <span className="caps">{label}</span>
          <input
            className="input"
            placeholder={placeholder}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
        <div className="actions">
          <button type="button" className="btn ghost" onClick={onClose}>
            {t.cancel}
          </button>
          <button className="btn primary" disabled={busy || !value.trim()}>
            {submit}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export async function copy(text: string) {
  await navigator.clipboard.writeText(text);
}
