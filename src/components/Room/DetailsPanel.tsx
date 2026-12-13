import React from "react";

import { buildDetails, type DetailTone, type RoomDetails } from "./details";
import styles from "./DetailsPanel.module.css";

const toneWord: Record<DetailTone, string> = {
  ok: "Em ordem",
  warn: "Precisa de atenção",
  quiet: "Sem atividade",
  unknown: "Sem medida",
};

/**
 * Where the film comes from, what is sent, what arrives here and how it plays.
 * Used inside the details panel; no protocol or codec names on screen.
 */
export const DetailsPanel = ({ details }: { details: RoomDetails }) => {
  const sections = buildDetails(details);
  return (
    <div className={styles.wrap}>
      {sections.map((section) => (
        <section
          key={section.id}
          className={styles.section}
          data-tone={section.tone}
          aria-labelledby={`details-${section.id}`}
        >
          <div className={styles.header}>
            <h3 id={`details-${section.id}`} className={styles.title}>
              {section.title}
            </h3>
            <span className={styles.status}>{toneWord[section.tone]}</span>
          </div>
          <dl className={styles.rows}>
            {section.rows.map((row) => (
              <div key={row.label} className={styles.row}>
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
          {section.note ? <p className={styles.note}>{section.note}</p> : null}
        </section>
      ))}
    </div>
  );
};
