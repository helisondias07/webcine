import React, { useEffect, useState } from "react";

import styles from "./UpdateNotice.module.css";

const DISMISS_KEY = "webcine-update-dismissed";

const readDismissed = () => {
  try {
    return window.sessionStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
};

/**
 * The worker installs a new build and claims the page right away. Instead of
 * reloading under a playing film, this bar offers the reload. It only appears
 * when a worker was already controlling the page, never on the first install.
 */
export const UpdateNotice = () => {
  const [ready, setReady] = useState(false);
  const [dismissed, setDismissed] = useState(readDismissed);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) {
      return;
    }
    if (!navigator.serviceWorker.controller) {
      return;
    }
    const onControllerChange = () => setReady(true);
    const onMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === "webcine:updated") {
        setReady(true);
      }
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => {
      navigator.serviceWorker.removeEventListener(
        "controllerchange",
        onControllerChange,
      );
      navigator.serviceWorker.removeEventListener("message", onMessage);
    };
  }, []);

  if (!ready || dismissed) {
    return null;
  }

  return (
    <div className={styles.bar} role="status" aria-live="polite">
      <span className={styles.text}>
        <strong>Nova vers&atilde;o dispon&iacute;vel.</strong> Atualize para carregar
        o player novo.
      </span>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.reload}
          onClick={() => window.location.reload()}
        >
          Atualizar agora
        </button>
        <button
          type="button"
          className={styles.later}
          onClick={() => {
            setDismissed(true);
            try {
              window.sessionStorage.setItem(DISMISS_KEY, "1");
            } catch {
              // Private mode: it comes back on the next visit, which is fine.
            }
          }}
        >
          Agora n&atilde;o
        </button>
      </div>
    </div>
  );
};
