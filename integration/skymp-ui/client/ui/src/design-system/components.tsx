import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from "react";

export function CrowsScreen({
  children,
  testId,
  label,
  zIndex,
}: {
  children: ReactNode;
  testId?: string;
  label: string;
  zIndex?: number;
}) {
  return (
    <div
      className="crows-screen"
      data-testid={testId}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      style={zIndex ? ({ zIndex } as CSSProperties) : undefined}
    >
      <div className="crows-screen__vignette" aria-hidden="true" />
      {children}
    </div>
  );
}

export function CrowsWindow({
  children,
  variant = "screen",
}: {
  children: ReactNode;
  variant?: "screen" | "compact";
}) {
  return <div className={`crows-window crows-window--${variant}`}>{children}</div>;
}

export function CrowsHeader({ children }: { children: ReactNode }) {
  return <header className="crows-window__header">{children}</header>;
}

export function CrowsTitle({
  children,
  size = "xl",
  as: Tag = "h2",
}: {
  children: ReactNode;
  size?: "xl" | "lg" | "md";
  as?: "h1" | "h2" | "h3";
}) {
  return <Tag className={`crows-title crows-title--${size}`}>{children}</Tag>;
}

export function CrowsDivider() {
  return (
    <div className="crows-divider" role="separator">
      <span className="crows-divider__gem">◆</span>
    </div>
  );
}

export function CrowsEmptyState({ children }: { children: ReactNode }) {
  return <div className="crows-empty">{children}</div>;
}

export function CrowsNotice({
  children,
  tone = "info",
}: {
  children: ReactNode;
  tone?: "info" | "error" | "success";
}) {
  return <p className={`crows-notice${tone === "info" ? "" : ` crows-notice--${tone}`}`}>{children}</p>;
}

export function CrowsButton({
  children,
  kbd,
  variant = "ghost",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  kbd?: string;
  variant?: "ghost" | "primary" | "danger";
}) {
  return (
    <button type="button" className={`crows-btn crows-btn--${variant}`} {...rest}>
      {kbd ? <span className="crows-btn__key">{kbd}</span> : null}
      <span>{children}</span>
    </button>
  );
}

export function CrowsTabs({
  tabs,
  value,
  onChange,
}: {
  tabs: { id: string; label: string }[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="crows-tabs" role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={tab.id === value}
          className={`crows-tab${tab.id === value ? " is-active" : ""}`}
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function CrowsModal({
  children,
  testId,
  title,
}: {
  children: ReactNode;
  testId?: string;
  title: string;
}) {
  return (
    <div className="crows-modal" data-testid={testId} role="dialog" aria-label={title}>
      <div className="crows-modal__card">
        <h3 className="crows-modal__title">{title}</h3>
        {children}
      </div>
    </div>
  );
}

export function CrowsConfirmDialog({
  title,
  children,
  onBack,
  onConfirm,
  confirmLabel = "Confirmar",
  backLabel = "Voltar",
  busy,
  testId,
}: {
  title: string;
  children?: ReactNode;
  onBack: () => void;
  onConfirm: () => void;
  confirmLabel?: string;
  backLabel?: string;
  busy?: boolean;
  testId?: string;
}) {
  return (
    <CrowsModal testId={testId} title={title}>
      {children}
      <div className="crows-modal__actions">
        <CrowsButton onClick={onBack}>{backLabel}</CrowsButton>
        <CrowsButton variant="primary" disabled={busy} onClick={onConfirm}>
          {confirmLabel}
        </CrowsButton>
      </div>
    </CrowsModal>
  );
}
