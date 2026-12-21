import {
  useEffect,
  useId,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../i18n";
import { IconAlert, IconCheck, IconClose, IconRetry } from "./Icons";

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface ModalProps {
  open?: boolean;
  onClose: () => void;
  busy?: boolean;
  labelledBy: string;
  describedBy?: string;
  variant?: "dialog" | "compact" | "fullscreen";
  initialFocusRef?: RefObject<HTMLElement | null>;
  children: ReactNode;
}

export function Modal({
  open = true,
  onClose,
  busy = false,
  labelledBy,
  describedBy,
  variant = "dialog",
  initialFocusRef,
  children,
}: ModalProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  const busyRef = useRef(busy);
  onCloseRef.current = onClose;
  busyRef.current = busy;

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (!panel) return;

    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusables = () =>
      Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (element) => !element.hasAttribute("disabled") && element.offsetParent !== null,
      );

    const target = initialFocusRef?.current ?? focusables()[0] ?? panel;
    target.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (!busyRef.current) {
          event.preventDefault();
          onCloseRef.current();
        }
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (items.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      if (!panel.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus();
    };
  }, [open, initialFocusRef]);

  if (!open) return null;

  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        ref={panelRef}
        className={`modal-panel modal-panel--${variant}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        aria-busy={busy || undefined}
        tabIndex={-1}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

interface ConfirmDialogProps {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  busy?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  cancelLabel,
  busy = false,
  error,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  const { t } = useI18n();
  const titleId = useId();
  const messageId = useId();
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  return (
    <Modal
      open
      onClose={onClose}
      busy={busy}
      labelledBy={titleId}
      describedBy={messageId}
      variant="compact"
      initialFocusRef={cancelRef}
    >
      <div className="modal-header">
        <div>
          <p className="page-eyebrow">{t("Confirmació")}</p>
          <h2 id={titleId} className="modal-title">
            {title}
          </h2>
        </div>
      </div>
      <div className="modal-body">
        <p id={messageId} className="confirm-message">
          {message}
        </p>
        {error ? (
          <div className="error-banner" role="alert">
            {error}
          </div>
        ) : null}
      </div>
      <div className="modal-footer">
        <button
          ref={cancelRef}
          type="button"
          className="btn btn-ghost"
          onClick={onClose}
          disabled={busy}
        >
          {cancelLabel}
        </button>
        <button
          type="button"
          className="btn btn-danger"
          onClick={onConfirm}
          disabled={busy}
          aria-busy={busy || undefined}
        >
          {busy ? <span className="button-spinner" aria-hidden="true" /> : null}
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

interface PageHeaderProps {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
  titleId?: string;
}

export function PageHeader({ eyebrow, title, description, actions, titleId }: PageHeaderProps) {
  return (
    <header className="page-header">
      <div className="page-header-copy">
        {eyebrow ? <p className="page-eyebrow">{eyebrow}</p> : null}
        <h1 id={titleId} className="page-title" tabIndex={-1}>
          {title}
        </h1>
        {description ? <p className="page-description">{description}</p> : null}
      </div>
      {actions ? <div className="page-header-actions">{actions}</div> : null}
    </header>
  );
}

interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
}

interface SegmentedControlProps<T extends string> {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: SegmentedControlProps<T>) {
  return (
    <div className="segmented" role="group" aria-label={ariaLabel}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={`segment ${value === option.value ? "is-active" : ""}`}
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
        >
          {option.icon}
          {option.label}
        </button>
      ))}
    </div>
  );
}

interface ChipFilterProps {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  count?: string | number;
  title?: string;
}

export function ChipFilter({ active, onClick, children, count, title }: ChipFilterProps) {
  return (
    <button
      type="button"
      className={`chip ${active ? "is-active" : ""}`}
      aria-pressed={active}
      onClick={onClick}
      title={title}
    >
      {children}
      {count !== undefined ? <span className="chip-count">{count}</span> : null}
    </button>
  );
}

export function EmptyState({
  icon,
  title,
  text,
  action,
}: {
  icon?: ReactNode;
  title: string;
  text?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      {icon ? <div className="empty-icon">{icon}</div> : null}
      <h2 className="empty-title">{title}</h2>
      {text ? <p className="empty-text">{text}</p> : null}
      {action ? <div className="empty-action">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  title,
  message,
  retryLabel,
  onRetry,
}: {
  title: string;
  message: string;
  retryLabel: string;
  onRetry?: () => void;
}) {
  return (
    <div className="error-state" role="alert">
      <IconAlert size={28} />
      <h2 className="error-title">{title}</h2>
      <p className="error-text">{message}</p>
      {onRetry ? (
        <button type="button" className="btn btn-secondary" onClick={onRetry}>
          <IconRetry size={16} />
          {retryLabel}
        </button>
      ) : null}
    </div>
  );
}

export function InlineLoading({ label }: { label: string }) {
  return (
    <div className="loading-row" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

export function SkeletonCard() {
  return (
    <div className="game-card skeleton-card" aria-hidden="true">
      <div className="skeleton skeleton-cover" />
      <div className="game-card__body">
        <div className="skeleton skeleton-line" />
        <div className="skeleton skeleton-line short" />
        <div className="skeleton skeleton-line tiny" />
      </div>
    </div>
  );
}

export function Toast({
  message,
  tone = "success",
  onClose,
}: {
  message: string;
  tone?: "success" | "error";
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <div
      className={`toast toast--${tone}`}
      role={tone === "error" ? "alert" : "status"}
      aria-live={tone === "error" ? "assertive" : "polite"}
      aria-atomic="true"
    >
      <span className="toast-icon" aria-hidden="true">
        {tone === "success" ? <IconCheck size={16} /> : <IconAlert size={16} />}
      </span>
      <span className="toast-message">{message}</span>
      <button
        type="button"
        className="btn-icon btn-icon--ghost toast-close"
        onClick={onClose}
        aria-label={t("Tancar la notificació")}
        title={t("Tancar la notificació")}
      >
        <IconClose size={14} />
      </button>
    </div>
  );
}

export function ModalCloseButton({
  onClose,
  disabled,
  label,
}: {
  onClose: () => void;
  disabled?: boolean;
  label?: string;
}) {
  const { t } = useI18n();
  const text = label ?? t("Tancar");
  return (
    <button
      type="button"
      className="btn-icon btn-icon--ghost modal-close"
      onClick={onClose}
      disabled={disabled}
      aria-label={text}
      title={text}
    >
      <IconClose size={18} />
    </button>
  );
}

