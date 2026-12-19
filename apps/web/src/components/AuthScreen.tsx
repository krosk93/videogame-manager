import { useState, type FormEvent } from "react";
import { api, type User } from "../api";
import { LogoMark } from "./Logo";

interface Props {
  onAuthenticated: (user: User) => void;
}

type Mode = "login" | "register";

export function AuthScreen({ onAuthenticated }: Props) {
  const [mode, setMode] = useState<Mode>("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function switchMode(next: Mode) {
    setMode(next);
    setError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res =
        mode === "login"
          ? await api.login({ email, password })
          : await api.register({ email, password, name: name.trim() || undefined });
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No s'ha pogut completar l'operació");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-brand">
        <div className="brand-mark">
          <LogoMark size={42} />
        </div>
        <div>
          <p className="eyebrow">Biblioteca unificada</p>
          <h1 className="auth-title">GameShelf</h1>
          <p className="auth-sub">
            Físics i digitals, totes les plataformes, una sola prestatgeria.
          </p>
        </div>
      </div>

      <div className="auth-card">
        <div className="segmented" role="tablist" aria-label="Autenticació">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "login"}
            className={`segment ${mode === "login" ? "active" : ""}`}
            onClick={() => switchMode("login")}
          >
            Inicia sessió
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "register"}
            className={`segment ${mode === "register" ? "active" : ""}`}
            onClick={() => switchMode("register")}
          >
            Crea un compte
          </button>
        </div>

        <form className="form" onSubmit={handleSubmit}>
          {mode === "register" ? (
            <div className="field">
              <label className="label" htmlFor="auth-name">
                Nom
              </label>
              <input
                id="auth-name"
                className="input"
                type="text"
                autoComplete="name"
                placeholder="Com vols que et diguem?"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={80}
              />
            </div>
          ) : null}

          <div className="field">
            <label className="label" htmlFor="auth-email">
              Correu electrònic
            </label>
            <input
              id="auth-email"
              className="input"
              type="email"
              autoComplete="email"
              required
              placeholder="tu@exemple.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="auth-password">
              Contrasenya
            </label>
            <input
              id="auth-password"
              className="input"
              type="password"
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              required
              minLength={mode === "register" ? 8 : undefined}
              placeholder={mode === "register" ? "Mínim 8 caràcters" : "La teva contrasenya"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>

          {error ? (
            <div className="error-banner" role="alert">
              {error}
            </div>
          ) : null}

          <button type="submit" className="btn primary full" disabled={submitting}>
            {submitting
              ? "Un moment…"
              : mode === "login"
                ? "Entra a la biblioteca"
                : "Crea el compte"}
          </button>
        </form>

        <p className="auth-foot">
          Cada usuari té la seva pròpia biblioteca. Les dades del catàleg (codis de barres,
          jocs) es comparteixen i es guarden a SQLite per evitar crides repetides a APIs
          externes.
        </p>
      </div>
    </div>
  );
}
