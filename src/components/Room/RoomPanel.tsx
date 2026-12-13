import React from "react";

import styles from "./RoomPanel.module.css";

type RoomPanelProps = {
  id: string;
  title: string;
  /** Short line under the title, for orientation. */
  hint?: string;
  count?: number;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
  className?: string;
  /** Stable hook for the preview and end-to-end checks. */
  testId?: string;
};

/**
 * A collapsible panel. Its content stays mounted while closed, so the chat
 * keeps its scroll, the queue keeps its items and no media is reloaded when the
 * panel opens again.
 */
export const RoomPanel = ({
  id,
  title,
  hint,
  count,
  open,
  onToggle,
  children,
  className,
  testId,
}: RoomPanelProps) => (
  <section
    className={`${styles.panel} ${open ? styles.open : ""} ${className ?? ""}`}
    aria-labelledby={`${id}-heading`}
    data-panel={id}
    data-testid={testId}
  >
    <h2 className={styles.heading}>
      <button
        type="button"
        id={`${id}-heading`}
        className={styles.toggle}
        aria-expanded={open}
        aria-controls={`${id}-body`}
        onClick={onToggle}
      >
        <span className={styles.titleGroup}>
          <span className={styles.titleText}>{title}</span>
          {hint ? <span className={styles.hint}>{hint}</span> : null}
        </span>
        {typeof count === "number" && count > 0 ? (
          <span className={styles.count} aria-label={`${count} itens`}>
            {count}
          </span>
        ) : null}
        <span className={styles.marker}>{open ? "Fechar" : "Abrir"}</span>
      </button>
    </h2>
    <div id={`${id}-body`} className={styles.body} hidden={!open}>
      {children}
    </div>
  </section>
);
