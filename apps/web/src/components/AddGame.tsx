import { useState, type FormEvent } from "react";
import {
  api,
  type LibraryItem,
  type LookupSuccess,
  type Ownership,
  type WishlistItem,
} from "../api";
import { CONDITIONS, PLATFORMS } from "../constants";
import { Scanner } from "./Scanner";

export type AddMode = "library" | "wishlist";

interface Props {
  mode?: AddMode;
  onAdded: (item: LibraryItem | WishlistItem) => void;
}

interface PreviewFields {
  ownership: Ownership;
  condition: string;
  notes: string;
}

interface ManualDraft {
  code: string;
  title: string;
  platform: string;
  ownership: Ownership;
  condition: string;
  notes: string;
}

const EMPTY_PREVIEW: PreviewFields = { ownership: "physical", condition: "", notes: "" };

function CameraIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.2l1-1.5h4.6l1 1.5h3.2A2.5 2.5 0 0 1 20 8.5v8A2.5 2.5 0 0 1 17.5 19h-11A2.5 2.5 0 0 1 4 16.5v-8Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12.5" r="3.2" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

export function AddGame({ mode = "library", onAdded }: Props) {
  const isWishlist = mode === "wishlist";
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<LookupSuccess | null>(null);
  const [previewFields, setPreviewFields] = useState<PreviewFields>(EMPTY_PREVIEW);
  const [manual, setManual] = useState<ManualDraft | null>(null);
  const [scanning, setScanning] = useState(false);

  function reset() {
    setCode("");
    setPreview(null);
    setPreviewFields(EMPTY_PREVIEW);
    setManual(null);
    setError(null);
  }

  async function runLookup(raw: string) {
    const value = raw.trim();
    if (!value) {
      setError("Introdueix un codi EAN/UPC o escaneja'l.");
      return;
    }
    setBusy(true);
    setError(null);
    setPreview(null);
    setManual(null);
    try {
      const result = await api.lookup(value);
      if (result.found) {
        setPreview(result);
        setPreviewFields(EMPTY_PREVIEW);
      } else {
        setManual({
          code: result.code || value,
          title: "",
          platform: "",
          ownership: "physical",
          condition: "",
          notes: "",
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "No s'ha pogut consultar el codi");
    } finally {
      setBusy(false);
    }
  }

  function handleLookupSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void runLookup(code);
  }

  async function addPreview() {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      if (isWishlist) {
        const res = await api.addWishlistByCode({
          code: preview.code,
          notes: previewFields.notes.trim() || undefined,
        });
        onAdded(res.item);
      } else {
        const res = await api.addByCode({
          code: preview.code,
          ownership: previewFields.ownership,
          condition: previewFields.condition || undefined,
          notes: previewFields.notes.trim() || undefined,
        });
        onAdded(res.item);
      }
      reset();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No s'ha pogut afegir el joc");
    } finally {
      setBusy(false);
    }
  }

  async function submitManual(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!manual) return;
    if (!manual.title.trim()) {
      setError("Cal indicar un títol per afegir-lo manualment.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (isWishlist) {
        const res = await api.addWishlistManual({
          title: manual.title.trim(),
          code: manual.code.trim() || undefined,
          platform: manual.platform.trim() || undefined,
          notes: manual.notes.trim() || undefined,
        });
        onAdded(res.item);
      } else {
        const res = await api.addManual({
          title: manual.title.trim(),
          code: manual.code.trim() || undefined,
          platform: manual.platform.trim() || undefined,
          ownership: manual.ownership,
          condition: manual.condition || undefined,
          notes: manual.notes.trim() || undefined,
        });
        onAdded(res.item);
      }
      reset();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No s'ha pogut afegir el joc");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel add-panel" aria-labelledby="add-title">
      <div className="panel-head">
        <div>
          <p className="eyebrow">{isWishlist ? "Desitjos" : "Afegir"}</p>
          <h2 id="add-title" className="panel-title">
            {isWishlist ? "Afegir a la llista de desitjos" : "Per codi de barres"}
          </h2>
        </div>
      </div>

      <form className="lookup-form" onSubmit={handleLookupSubmit}>
        <div className="field">
          <label className="label" htmlFor={`barcode-input-${mode}`}>
            EAN / UPC
          </label>
          <div className="lookup-row">
            <input
              id={`barcode-input-${mode}`}
              className="input mono"
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              placeholder="Ex. 5021290092723"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              disabled={busy || scanning}
            />
            <button
              type="button"
              className={`btn ghost scan-btn ${scanning ? "active" : ""}`}
              onClick={() => setScanning((value) => !value)}
              disabled={busy}
              aria-pressed={scanning}
            >
              <CameraIcon />
              {scanning ? "Tancar" : "Escanejar"}
            </button>
            <button
              type="submit"
              className="btn primary"
              disabled={busy || scanning || !code.trim()}
            >
              {busy && !preview && !manual ? "Buscant…" : "Buscar"}
            </button>
          </div>
          <p className="hint">
            Accepta EAN-13, UPC-A, EAN-8 i GTIN-14. Primer es consulta el catàleg local
            compartit; només si no hi és es crida al proveïdor extern.
          </p>
        </div>
      </form>

      <Scanner
        active={scanning}
        onClose={() => setScanning(false)}
        onDetected={(detected) => {
          setScanning(false);
          setCode(detected);
          void runLookup(detected);
        }}
      />

      {error ? (
        <div className="error-banner" role="alert">
          {error}
        </div>
      ) : null}

      {preview ? (
        <div className="result-card">
          <div className="result-head">
            <div>
              <p className="eyebrow">
                {preview.cached ? "Trobat a la cau local" : "Obtingut d'un proveïdor extern"}
              </p>
              <h3 className="result-title">{preview.game.name}</h3>
              {preview.product.title !== preview.game.name ? (
                <p className="result-sub">{preview.product.title}</p>
              ) : null}
            </div>
            <div className="badges">
              {preview.verified ? (
                <span className="badge verified">Verificat</span>
              ) : (
                <span className="badge subtle">{preview.confidence}% confiança</span>
              )}
            </div>
          </div>

          <div className="badges result-meta">
            <span className="badge platform">
              {preview.product.platform ?? "Plataforma desconeguda"}
            </span>
            {preview.product.region ? (
              <span className="badge subtle">{preview.product.region}</span>
            ) : null}
            {preview.product.edition ? (
              <span className="badge subtle">{preview.product.edition}</span>
            ) : null}
            <span className="badge subtle mono">{preview.product.code}</span>
          </div>
          <p className="source-line">
            Font: {preview.source} · GTIN {preview.gtin}
          </p>

          <div className="form-grid">
            {!isWishlist ? (
              <>
                <div className="field">
                  <label className="label" htmlFor="preview-ownership">
                    Format
                  </label>
                  <select
                    id="preview-ownership"
                    className="input"
                    value={previewFields.ownership}
                    onChange={(event) =>
                      setPreviewFields({
                        ...previewFields,
                        ownership: event.target.value as Ownership,
                      })
                    }
                  >
                    <option value="physical">Físic</option>
                    <option value="digital">Digital</option>
                  </select>
                </div>
                <div className="field">
                  <label className="label" htmlFor="preview-condition">
                    Condició
                  </label>
                  <select
                    id="preview-condition"
                    className="input"
                    value={previewFields.condition}
                    onChange={(event) =>
                      setPreviewFields({ ...previewFields, condition: event.target.value })
                    }
                  >
                    <option value="">No especificada</option>
                    {CONDITIONS.map((condition) => (
                      <option key={condition} value={condition}>
                        {condition}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            ) : null}
            <div className="field span-2">
              <label className="label" htmlFor="preview-notes">
                Notes
              </label>
              <input
                id="preview-notes"
                className="input"
                type="text"
                placeholder={
                  isWishlist
                    ? "Prioritat, preu objectiu, botiga on el vas veure…"
                    : "Edició, botiga, estat de la caixa…"
                }
                value={previewFields.notes}
                onChange={(event) =>
                  setPreviewFields({ ...previewFields, notes: event.target.value })
                }
              />
            </div>
          </div>

          <div className="result-actions">
            <button
              type="button"
              className="btn primary"
              onClick={() => void addPreview()}
              disabled={busy}
            >
              {busy ? "Afegint…" : isWishlist ? "Afegir a desitjos" : "Afegir a la biblioteca"}
            </button>
            <button type="button" className="btn ghost" onClick={reset} disabled={busy}>
              Cancel·lar
            </button>
          </div>
        </div>
      ) : null}

      {manual ? (
        <form className="result-card manual-card" onSubmit={submitManual}>
          <div className="result-head">
            <div>
              <p className="eyebrow">Codi desconegut</p>
              <h3 className="result-title">Afegir manualment</h3>
              <p className="result-sub">
                No hem trobat <span className="mono">{manual.code || "aquest codi"}</span> al
                catàleg local ni als proveïdors. Omple les dades i es guardarà com a entrada
                verificada{isWishlist ? " a la teva llista de desitjos" : ""}.
              </p>
            </div>
          </div>

          <div className="form-grid">
            <div className="field">
              <label className="label" htmlFor="manual-title">
                Títol *
              </label>
              <input
                id="manual-title"
                className="input"
                type="text"
                required
                placeholder="Ex. Call of Duty: Black Ops 4"
                value={manual.title}
                onChange={(event) => setManual({ ...manual, title: event.target.value })}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="manual-platform">
                Plataforma
              </label>
              <input
                id="manual-platform"
                className="input"
                type="text"
                list="platform-options"
                placeholder="PlayStation 5, Xbox One…"
                value={manual.platform}
                onChange={(event) => setManual({ ...manual, platform: event.target.value })}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="manual-code">
                Codi EAN/UPC
              </label>
              <input
                id="manual-code"
                className="input mono"
                inputMode="numeric"
                value={manual.code}
                onChange={(event) => setManual({ ...manual, code: event.target.value })}
              />
            </div>
            {!isWishlist ? (
              <>
                <div className="field">
                  <label className="label" htmlFor="manual-ownership">
                    Format
                  </label>
                  <select
                    id="manual-ownership"
                    className="input"
                    value={manual.ownership}
                    onChange={(event) =>
                      setManual({ ...manual, ownership: event.target.value as Ownership })
                    }
                  >
                    <option value="physical">Físic</option>
                    <option value="digital">Digital</option>
                  </select>
                </div>
                <div className="field">
                  <label className="label" htmlFor="manual-condition">
                    Condició
                  </label>
                  <select
                    id="manual-condition"
                    className="input"
                    value={manual.condition}
                    onChange={(event) => setManual({ ...manual, condition: event.target.value })}
                  >
                    <option value="">No especificada</option>
                    {CONDITIONS.map((condition) => (
                      <option key={condition} value={condition}>
                        {condition}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            ) : null}
            <div className={`field ${isWishlist ? "span-2" : ""}`}>
              <label className="label" htmlFor="manual-notes">
                Notes
              </label>
              <input
                id="manual-notes"
                className="input"
                type="text"
                placeholder="Opcional"
                value={manual.notes}
                onChange={(event) => setManual({ ...manual, notes: event.target.value })}
              />
            </div>
          </div>

          <div className="result-actions">
            <button type="submit" className="btn primary" disabled={busy}>
              {busy ? "Afegint…" : isWishlist ? "Afegir a desitjos" : "Afegir manualment"}
            </button>
            <button type="button" className="btn ghost" onClick={reset} disabled={busy}>
              Cancel·lar
            </button>
          </div>
        </form>
      ) : null}

      <datalist id="platform-options">
        {PLATFORMS.map((platform) => (
          <option key={platform} value={platform} />
        ))}
      </datalist>
    </section>
  );
}
