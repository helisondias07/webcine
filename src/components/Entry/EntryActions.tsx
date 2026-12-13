import React, { useEffect, useRef, useState } from "react";
import { useHistory, useLocation } from "react-router-dom";
import { IconLogin2, IconTicket } from "@tabler/icons-react";

import { NewRoomButton } from "../TopBar/TopBar";
import { parseInvite } from "./inviteCode";
import styles from "./EntryActions.module.css";

/**
 * The two things a visitor can do, visible without a menu: create a room or
 * open an invitation. Arriving through an invite link never asks for the code
 * again and never asks for an account.
 */
export const EntryActions = () => {
  const history = useHistory();
  const location = useLocation();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get("entrar") === "1") {
      inputRef.current?.focus();
    }
  }, [location.search]);

  const join = (event: React.FormEvent) => {
    event.preventDefault();
    const result = parseInvite(code);
    if (!result.ok) {
      setError(result.error);
      inputRef.current?.focus();
      return;
    }
    setError("");
    history.push(result.path);
  };

  return (
    <div className={styles.grid} id="entrar">
      <section className={styles.card} aria-labelledby="entry-create-title">
        <span className={styles.cardIcon} aria-hidden="true">
          <IconTicket size={28} stroke={1.6} />
        </span>
        <div className={styles.cardText}>
          <h2 id="entry-create-title" className={styles.cardTitle}>
            Criar sala
          </h2>
          <p className={styles.cardTextBody}>
            Você escolhe o filme, compartilha o link uma vez e assiste junto. Sem
            criar conta.
          </p>
        </div>
        <div className={styles.cardAction}>
          <NewRoomButton size="xl" roomTitle="" />
        </div>
      </section>

      <section className={styles.card} aria-labelledby="entry-join-title">
        <span className={styles.cardIcon} aria-hidden="true">
          <IconLogin2 size={28} stroke={1.6} />
        </span>
        <div className={styles.cardText}>
          <h2 id="entry-join-title" className={styles.cardTitle}>
            Entrar com código
          </h2>
          <p className={styles.cardTextBody}>
            Recebeu um convite? Cole o link ou o código da sala. O chat da
            sessão é por texto.
          </p>
        </div>
        <form className={styles.form} onSubmit={join} noValidate>
          <label className={styles.label} htmlFor="entry-code">
            Código ou link do convite
          </label>
          <div className={styles.inputRow}>
            <input
              id="entry-code"
              ref={inputRef}
              className={styles.input}
              value={code}
              onChange={(event) => {
                setCode(event.target.value);
                if (error) {
                  setError("");
                }
              }}
              placeholder="Ex.: cinema-ana ou o link completo"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              inputMode="text"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "entry-code-error" : undefined}
            />
            <button type="submit" className={styles.submit}>
              Entrar na sala
            </button>
          </div>
          {error && (
            <p id="entry-code-error" className={styles.error} role="alert">
              {error}
            </p>
          )}
        </form>
      </section>
    </div>
  );
};
