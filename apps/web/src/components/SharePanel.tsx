import { useEffect, useState, type FormEvent } from "react";
import { api, type ShareSettings } from "../api";

export function SharePanel() {
  const [settings, setSettings] = useState<ShareSettings | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [slug, setSlug] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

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
          setError(err instanceof Error ? err.message : "No s'ha pogut carregar la configuració");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setCopied(false);
    try {
      const res = await api.updateShare({
        public: enabled,
        slug: slug.trim() || undefined,
      });
      setSettings(res);
      setEnabled(res.public);
      setSlug(res.slug ?? "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No s'ha pogut desar la configuració");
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
      setError("No s'ha pogut copiar l'enllaç al porta-retalls");
    }
  }

  return (
    <section className="panel share-panel" aria-labelledby="share-title">
      <div className="panel-head">
        <div>
          <p className="eyebrow">Compartir</p>
          <h2 id="share-title" className="panel-title">
            Biblioteca pública
          </h2>
        </div>
      </div>

      {loading ? (
        <div className="loading-row">
          <div className="spinner" />
          <span>Carregant la configuració…</span>
        </div>
      ) : (
        <form className="form" onSubmit={handleSubmit}>
          <label className="toggle-row">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />
            <span>
              <strong>Fer la meva biblioteca pública</strong>
              <small>
                Qualsevol persona amb l'enllaç podrà veure els jocs que tens. Ho pots
                desactivar quan vulguis.
              </small>
            </span>
          </label>

          <div className="field">
            <label className="label" htmlFor="share-slug">
              Adreça personalitzada
            </label>
            <div className="slug-input">
              <span className="slug-prefix">/u/</span>
              <input
                id="share-slug"
                className="input mono"
                type="text"
                value={slug}
                onChange={(event) => setSlug(event.target.value)}
                placeholder="el-meu-slug"
                autoComplete="off"
                spellCheck={false}
                maxLength={40}
              />
            </div>
            <p className="hint">
              De 3 a 40 caràcters: lletres minúscules, números i guions. Si el deixes buit
              quan actives la biblioteca, se'n generarà un automàticament.
            </p>
          </div>

          {error ? (
            <div className="error-banner" role="alert">
              {error}
            </div>
          ) : null}

          <div className="result-actions">
            <button type="submit" className="btn primary" disabled={saving}>
              {saving ? "Desant…" : "Desa la configuració"}
            </button>
            {enabled && slug && !publicUrl ? (
              <span className="hint">Desa per confirmar l'enllaç públic.</span>
            ) : null}
          </div>

          {publicUrl ? (
            <div className="share-box">
              <p className="eyebrow">Enllaç públic actiu</p>
              <div className="share-url-row">
                <input
                  className="input mono"
                  type="text"
                  readOnly
                  value={publicUrl}
                  aria-label="Enllaç públic de la biblioteca"
                  onFocus={(event) => event.currentTarget.select()}
                />
                <button type="button" className="btn ghost" onClick={() => void copyLink()}>
                  {copied ? "Copiat!" : "Copiar"}
                </button>
              </div>
              <div className="result-actions">
                <a className="btn primary" href={`/u/${settings!.slug}`} target="_blank" rel="noreferrer">
                  Obrir la pàgina pública
                </a>
              </div>
            </div>
          ) : settings?.slug ? (
            <p className="hint">
              La biblioteca no és pública en aquest moment. L'adreça <span className="mono">/u/{settings.slug}</span> donarà 404 fins que la tornis a activar.
            </p>
          ) : null}

          <div className="privacy-note">
            <h3>Què es publica?</h3>
            <p>
              Es mostren els jocs de la teva biblioteca: títol, plataforma, format
              (físic/digital), condició, portada i gèneres. No es publiquen el correu, les
              notes personals, les dades d'adquisició ni la llista de desitjos.
            </p>
          </div>
        </form>
      )}
    </section>
  );
}
