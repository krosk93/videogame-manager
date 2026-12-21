import { useEffect, useState, type FormEvent } from "react";
import { api, type ShareSettings } from "../api";
import { useI18n } from "../i18n";
import { IconCheck, IconCopy, IconExternal, IconShare } from "./Icons";
import { InlineLoading, PageHeader } from "./ui";

export function SharePanel() {
  const { t } = useI18n();
  const [settings, setSettings] = useState<ShareSettings | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [slug, setSlug] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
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
          setLoadError(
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

  const dirty =
    !settings ||
    enabled !== settings.public ||
    (slug.trim() || "") !== (settings.slug ?? "");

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
    settings?.public && settings.slug
      ? `${window.location.origin}/u/${settings.slug}`
      : null;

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
    <section className="page-section share-panel" aria-labelledby="share-title">
      <PageHeader
        eyebrow={t("Compartir")}
        title={t("Biblioteca pública")}
        titleId="share-title"
        description={t("Tria una adreça fàcil de recordar i controla la visibilitat de la col·lecció.")}
      />

      {loading ? (
        <InlineLoading label={t("Carregant la configuració…")} />
      ) : loadError ? (
        <div className="error-banner" role="alert">
          {loadError}
        </div>
      ) : (
        <form className="panel form share-form" onSubmit={handleSubmit} aria-busy={saving}>
          <div className="share-status-row">
            <div>
              <p className="page-eyebrow">{t("Estat públic")}</p>
              <h2 className="section-title">
                {settings?.public ? t("Biblioteca pública activa") : t("Biblioteca privada")}
              </h2>
            </div>
            <span className={`badge ${settings?.public ? "badge--success" : "badge--muted"}`}>
              {settings?.public ? t("Pública") : t("Privada")}
            </span>
          </div>

          <label className="toggle-row">
            <input
              type="checkbox"
              role="switch"
              checked={enabled}
              aria-describedby="share-visibility-hint"
              onChange={(event) => {
                setEnabled(event.target.checked);
                setSaved(false);
                setError(null);
              }}
            />
            <span>
              <strong>{t("Fer la meva biblioteca pública")}</strong>
              <small id="share-visibility-hint">
                {t(
                  "Qualsevol persona amb l'enllaç podrà veure els jocs que tens. Ho pots desactivar quan vulguis.",
                )}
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
                  setError(null);
                }}
                aria-describedby="share-slug-hint"
                placeholder={t("el-meu-slug")}
                autoComplete="off"
                spellCheck={false}
                maxLength={40}
              />
            </div>
            <p className="hint" id="share-slug-hint">
              {t(
                "De 3 a 40 caràcters: lletres minúscules, números i guions. Si el deixes buit quan actives la biblioteca, se'n generarà un automàticament.",
              )}
            </p>
          </div>

          {error ? (
            <div className="error-banner" role="alert">
              {error}
            </div>
          ) : null}
          {saved ? (
            <div className="success-banner" role="status">
              <IconCheck size={16} />
              {t("Configuració desada correctament.")}
            </div>
          ) : dirty && settings ? (
            <p className="unsaved-note" role="status">
              {t("Canvis sense desar")}
            </p>
          ) : null}

          <div className="result-actions">
            <button type="submit" className="btn btn-primary" disabled={saving} aria-busy={saving || undefined}>
              {saving ? <span className="button-spinner" aria-hidden="true" /> : null}
              {saving ? t("Desant…") : t("Desa la configuració")}
            </button>
            {enabled && !slug.trim() && !settings?.slug ? (
              <span className="hint">{t("Desa per confirmar l'enllaç públic.")}</span>
            ) : null}
          </div>

          {publicUrl ? (
            <div className="share-box">
              <p className="page-eyebrow">{t("Enllaç públic actiu")}</p>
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
                  className={`btn btn-secondary ${copied ? "is-copied" : ""}`}
                  onClick={() => void copyLink()}
                >
                  {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
                  {copied ? t("Copiat!") : t("Copiar")}
                </button>
              </div>
              <span className="sr-only" role="status" aria-live="polite">
                {copied ? t("Enllaç copiat al porta-retalls.") : ""}
              </span>
              <div className="result-actions">
                <a
                  className="btn btn-primary"
                  href={`/u/${settings!.slug}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <IconExternal size={16} />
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
          ) : (
            <p className="hint">
              <IconShare size={15} /> {t("La biblioteca encara no té cap enllaç públic.")}
            </p>
          )}

          <div className="privacy-note">
            <h3>{t("Què es publica?")}</h3>
            <p>
              {t(
                "Es mostren els jocs de la teva biblioteca: títol, plataforma, format (físic/digital), condició, portada i gèneres. No es publiquen el correu, les notes personals, les dades d'adquisició ni la llista de desitjos.",
              )}
            </p>
          </div>
        </form>
      )}
    </section>
  );
}
