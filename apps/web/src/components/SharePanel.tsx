import { useEffect, useState, type FormEvent } from "react";
import { api, type ShareSettings } from "../api";
import { useI18n } from "../i18n";

export function SharePanel() {
  const { t } = useI18n();
  const [settings, setSettings] = useState<ShareSettings | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [slug, setSlug] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await api.getShare();
        if (cancelled) return;
        setSettings(res);
        setEnabled(res.public);
        setSlug(res.slug ?? "");
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : t("No s'ha pogut carregar la configuració"),
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 3500);
    return () => window.clearTimeout(timer);
  }, [saved]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setCopied(false);
    setSaved(false);
    try {
      const res = await api.updateShare({
        public: enabled,
        slug: slug.trim() || undefined,
      });
      setSettings(res);
      setEnabled(res.public);
      setSlug(res.slug ?? "");
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("No s'ha pogut desar la configuració"));
    } finally {
      setSaving(false);
    }
  }

  const publicUrl =
    settings?.slug && enabled ? `${window.location.origin}/u/${settings.slug}` : null;

  async function copyLink() {
    if (!publicUrl) return;
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setError(t("No s'ha pogut copiar l'enllaç al porta-retalls"));
    }
  }

  return (
    <section className="panel share-panel" aria-labelledby="share-title">
      <div className="panel-head">
        <div className="panel-copy">
          <p className="eyebrow">{t("Compartir")}</p>
          <h2 id="share-title" className="panel-title">
            {t("Biblioteca pública")}
          </h2>
          <p className="panel-description">
            {t("Tria una adreça fàcil de recordar i controla la visibilitat de la col·lecció.")}
          </p>
        </div>
      </div>

      {loading ? (
        <div className="loading-row" role="status">
          <div className="spinner" aria-hidden="true" />
          <span>{t("Carregant la configuració…")}</span>
        </div>
      ) : (
        <form className="form" onSubmit={handleSubmit} aria-busy={saving}>
          <label className="toggle-row">
            <input
              type="checkbox"
              role="switch"
              checked={enabled}
              aria-describedby="share-visibility-hint"
              onChange={(event) => {
                setEnabled(event.target.checked);
                setSaved(false);
              }}
            />
            <span>
              <strong>{t("Fer la meva biblioteca pública")}</strong>
              <small id="share-visibility-hint">
                {t("Qualsevol persona amb l'enllaç podrà veure els jocs que tens. Ho pots desactivar quan vulguis.")}
              </small>
            </span>
          </label>

          <div className="field">
            <label className="label" htmlFor="share-slug">
              {t("Adreça personalitzada")}
            </label>
            <div className="slug-input">
              <span className="slug-prefix">/u/</span>
              <input
                id="share-slug"
                className="input mono"
                type="text"
                value={slug}
                onChange={(event) => {
                  setSlug(event.target.value);
                  setSaved(false);
                }}
                aria-describedby="share-slug-hint"
                placeholder={t("el-meu-slug")}
                autoComplete="off"
                spellCheck={false}
                maxLength={40}
              />
            </div>
            <p className="hint" id="share-slug-hint">
              {t("De 3 a 40 caràcters: lletres minúscules, números i guions. Si el deixes buit quan actives la biblioteca, se'n generarà un automàticament.")}
            </p>
          </div>

          {error ? (
            <div className="error-banner" role="alert">
              {error}
            </div>
          ) : null}

          {saved ? (
            <div className="success-banner" role="status">
              {t("Configuració desada correctament.")}
            </div>
          ) : null}

          <div className="result-actions">
            <button type="submit" className="btn primary" disabled={saving} aria-busy={saving}>
              {saving ? <span className="button-spinner" aria-hidden="true" /> : null}
              {saving ? t("Desant…") : t("Desa la configuració")}
            </button>
            {enabled && slug && !publicUrl ? (
              <span className="hint">{t("Desa per confirmar l'enllaç públic.")}</span>
            ) : null}
          </div>

          {publicUrl ? (
            <div className="share-box">
              <p className="eyebrow">{t("Enllaç públic actiu")}</p>
              <div className="share-url-row">
                <input
                  className="input mono"
                  type="text"
                  readOnly
                  value={publicUrl}
                  aria-label={t("Enllaç públic de la biblioteca")}
                  onFocus={(event) => event.currentTarget.select()}
                />
                <button
                  type="button"
                  className={`btn ghost ${copied ? "copied" : ""}`}
                  onClick={() => void copyLink()}
                >
                  {copied ? t("Copiat!") : t("Copiar")}
                </button>
              </div>
              <span className="sr-only" role="status">
                {copied ? t("Enllaç copiat al porta-retalls.") : ""}
              </span>
              <div className="result-actions">
                <a
                  className="btn primary"
                  href={`/u/${settings!.slug}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t("Obrir la pàgina pública")}
                </a>
              </div>
            </div>
          ) : settings?.slug ? (
            <p className="hint">
              {t("La biblioteca no és pública en aquest moment. L'adreça")}{" "}
              <span className="mono">/u/{settings.slug}</span>{" "}
              {t("donarà 404 fins que la tornis a activar.")}
            </p>
          ) : null}

          <div className="privacy-note">
            <h3>{t("Què es publica?")}</h3>
            <p>
              {t("Es mostren els jocs de la teva biblioteca: títol, plataforma, format (físic/digital), condició, portada i gèneres. No es publiquen el correu, les notes personals, les dades d'adquisició ni la llista de desitjos.")}
            </p>
          </div>
        </form>
      )}
    </section>
  );
}
