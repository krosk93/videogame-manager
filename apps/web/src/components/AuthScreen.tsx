import { useEffect, useState, type FormEvent } from "react";
import { api, type RegistrationMode, type User } from "../api";
import { LanguageSwitcher, useI18n } from "../i18n";
import { IconLibrary, IconSearch, IconShare } from "./Icons";
import { LogoMark } from "./Logo";

interface Props {
  onAuthenticated: (user: User) => void;
  initialRegister?: boolean;
  initialInviteToken?: string | null;
}

type Mode = "login" | "register";

export function AuthScreen({
  onAuthenticated,
  initialRegister = false,
  initialInviteToken = null,
}: Props) {
  const { t } = useI18n();
  const [mode, setMode] = useState<Mode>(
    initialInviteToken || initialRegister ? "register" : "login",
  );
  const [registrationMode, setRegistrationMode] = useState<RegistrationMode>("open");
  const [registrationLoaded, setRegistrationLoaded] = useState(false);
  const [invite, setInvite] = useState(initialInviteToken ?? "");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .registrationMode()
      .then((res) => {
        if (cancelled) return;
        setRegistrationMode(res.mode);
        if (res.mode === "closed") setMode("login");
      })
      .catch(() => {
        // Keep the default open mode; the register endpoint still validates.
      })
      .finally(() => {
        if (!cancelled) setRegistrationLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const registrationClosed = registrationLoaded && registrationMode === "closed";
  const registrationBlocked = registrationClosed || !registrationLoaded;

  function switchMode(next: Mode) {
    if (next === "register" && registrationBlocked) return;
    setMode(next);
    setError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode === "register" && registrationBlocked) return;
    setError(null);
    setSubmitting(true);
    try {
      const res =
        mode === "login"
          ? await api.login({ email, password })
          : await api.register({
              email,
              password,
              name: name.trim() || undefined,
              invite: invite.trim() || undefined,
            });
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("No s'ha pogut completar l'operació"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="auth-shell">
      <div className="auth-topbar">
        <div className="brand">
          <LogoMark size={34} />
          <span className="brand-copy">
            <span className="brand-title">GameShelf</span>
            <span className="brand-subtitle">{t("Prestatgeria arcade")}</span>
          </span>
        </div>
        <LanguageSwitcher />
      </div>

      <div className="auth-grid">
        <section className="auth-intro" aria-labelledby="auth-title">
          <div className="auth-brand">
            <div className="brand-mark">
              <LogoMark size={56} />
            </div>
            <div>
              <p className="page-eyebrow">{t("Biblioteca unificada")}</p>
              <h1 id="auth-title" className="auth-title">
                GameShelf
              </h1>
              <p className="auth-sub">
                {t("Físics i digitals, totes les plataformes, una sola prestatgeria.")}
              </p>
            </div>
          </div>

          <ul className="auth-features" aria-label={t("Què pots fer amb GameShelf")}>
            <li>
              <span className="feature-icon" aria-hidden="true">
                <IconSearch size={18} />
              </span>
              <span>
                <strong>{t("Troba els teus jocs")}</strong>
                <small>{t("Cerca per codi de barres o per nom.")}</small>
              </span>
            </li>
            <li>
              <span className="feature-icon" aria-hidden="true">
                <IconLibrary size={18} />
              </span>
              <span>
                <strong>{t("Ordena la col·lecció")}</strong>
                <small>{t("Filtra per plataforma, format i condició.")}</small>
              </span>
            </li>
            <li>
              <span className="feature-icon" aria-hidden="true">
                <IconShare size={18} />
              </span>
              <span>
                <strong>{t("Comparteix a la teva manera")}</strong>
                <small>{t("La biblioteca és privada fins que la facis pública.")}</small>
              </span>
            </li>
          </ul>
        </section>

        <section className="auth-card panel" aria-labelledby="auth-card-title">
          <div className="auth-card-head">
            <p className="page-eyebrow">{t("El teu espai")}</p>
            <h2 id="auth-card-title" className="section-title">
              {mode === "login" ? t("Benvingut de nou") : t("Comença la teva col·lecció")}
            </h2>
            <p className="page-description">
              {mode === "login"
                ? t("Entra per continuar gestionant la teva biblioteca.")
                : t("Crea un compte per guardar i organitzar els teus jocs.")}
            </p>
          </div>

          <div className="segmented" role="group" aria-label={t("Autenticació")}>
            <button
              type="button"
              className={`segment ${mode === "login" ? "is-active" : ""}`}
              aria-pressed={mode === "login"}
              onClick={() => switchMode("login")}
            >
              {t("Inicia sessió")}
            </button>
            <button
              type="button"
              className={`segment ${mode === "register" ? "is-active" : ""}`}
              aria-pressed={mode === "register"}
              onClick={() => switchMode("register")}
              disabled={registrationBlocked}
              aria-describedby={
                !registrationLoaded || registrationClosed ? "auth-registration-status" : undefined
              }
              title={registrationClosed ? t("El registre està tancat") : undefined}
            >
              {t("Crea un compte")}
            </button>
          </div>

          {!registrationLoaded ? (
            <p id="auth-registration-status" className="hint" role="status">
              {t("Comprovant el mode de registre…")}
            </p>
          ) : registrationClosed ? (
            <p id="auth-registration-status" className="hint" role="status">
              {t("El registre de nous comptes està tancat en aquest moment.")}
            </p>
          ) : null}

          <form className="form" onSubmit={handleSubmit} aria-busy={submitting}>
            {mode === "register" && registrationMode === "invite" ? (
              <div className="field">
                <label className="label" htmlFor="auth-invite">
                  {t("Codi d'invitació")}
                </label>
                <input
                  id="auth-invite"
                  className="input mono"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  placeholder={t("Enganxa aquí el codi de la invitació")}
                  value={invite}
                  onChange={(event) => setInvite(event.target.value)}
                />
                <p className="hint">
                  {t(
                    "El registre és només per invitació. Cada enllaç només es pot fer servir un cop.",
                  )}
                </p>
              </div>
            ) : null}

            {mode === "register" ? (
              <div className="field">
                <label className="label" htmlFor="auth-name">
                  {t("Nom")}
                </label>
                <input
                  id="auth-name"
                  className="input"
                  type="text"
                  autoComplete="name"
                  placeholder={t("Com vols que et diguem?")}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={80}
                />
              </div>
            ) : null}

            <div className="field">
              <label className="label" htmlFor="auth-email">
                {t("Correu electrònic")}
              </label>
              <input
                id="auth-email"
                className="input"
                type="email"
                autoComplete="email"
                required
                placeholder={t("tu@exemple.com")}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>

            <div className="field">
              <label className="label" htmlFor="auth-password">
                {t("Contrasenya")}
              </label>
              <input
                id="auth-password"
                className="input"
                type="password"
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                required
                minLength={mode === "register" ? 8 : undefined}
                placeholder={
                  mode === "register" ? t("Mínim 8 caràcters") : t("La teva contrasenya")
                }
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>

            {error ? (
              <div className="error-banner" role="alert">
                {error}
              </div>
            ) : null}

            <button
              type="submit"
              className="btn btn-primary btn-full"
              disabled={submitting || (mode === "register" && registrationBlocked)}
              aria-busy={submitting || undefined}
            >
              {submitting ? <span className="button-spinner" aria-hidden="true" /> : null}
              {submitting
                ? t("Un moment…")
                : mode === "login"
                  ? t("Entra a la biblioteca")
                  : t("Crea el compte")}
            </button>
          </form>

          <p className="auth-foot">
            {t(
              "Cada usuari té la seva pròpia biblioteca. Les dades del catàleg (codis de barres, jocs) es comparteixen i es guarden a SQLite per evitar crides repetides a APIs externes.",
            )}
          </p>
        </section>
      </div>
    </main>
  );
}
