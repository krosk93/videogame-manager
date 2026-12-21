import { useEffect, useRef, useState, type FormEvent } from "react";
import { canonicalizePlatform } from "@vgm/providers";
import {
  api,
  type ItemStatus,
  type LibraryItem,
  type Ownership,
  type WishlistItem,
} from "../api";
import { CONDITIONS, PLATFORMS, REGIONS } from "../constants";
import { metadataSourceInfo } from "../format";
import { useI18n } from "../i18n";

type EditMode = "library" | "wishlist";

interface Props {
  mode: EditMode;
  item: LibraryItem | WishlistItem;
  onClose: () => void;
  onSaved: (item: LibraryItem | WishlistItem) => void;
}

const STATUS_OPTIONS: Array<{ value: ItemStatus; label: string }> = [
  { value: "owned", label: "A la biblioteca" },
  { value: "playing", label: "Jugant" },
  { value: "completed", label: "Completat" },
  { value: "wishlist", label: "Pendent" },
];

export function EditItemModal({ mode, item, onClose, onSaved }: Props) {
  const { t } = useI18n();
  const libraryItem = mode === "library" ? (item as LibraryItem) : null;
  const [title, setTitle] = useState(item.game.name);
  const [platform, setPlatform] = useState(
    canonicalizePlatform(item.platform) ?? item.platform,
  );
  const [ownership, setOwnership] = useState<Ownership>(libraryItem?.ownership ?? "physical");
  const [region, setRegion] = useState(libraryItem?.region ?? "");
  const [status, setStatus] = useState<ItemStatus>(libraryItem?.status ?? "owned");
  const [condition, setCondition] = useState(libraryItem?.condition ?? "");
  const [notes, setNotes] = useState(item.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, saving]);

  useEffect(() => {
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const trapFocus = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !modalRef.current) return;
      const focusable = Array.from(
        modalRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) return;

      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (!modalRef.current.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", trapFocus);
    return () => {
      window.removeEventListener("keydown", trapFocus);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus();
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError(t("El títol no pot ser buit."));
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const finalPlatform = canonicalizePlatform(platform) ?? "Other";
      if (mode === "library") {
        const res = await api.updateItem(item.id, {
          title: trimmedTitle,
          platform: finalPlatform,
          ownership,
          status,
          region: ownership === "physical" ? region.trim() || null : null,
          condition: condition || null,
          notes: notes.trim() || null,
        });
        onSaved(res.item);
      } else {
        const res = await api.updateWishlistItem(item.id, {
          title: trimmedTitle,
          platform: finalPlatform,
          notes: notes.trim() || null,
        });
        onSaved(res.item);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("No s'ha pogut desar el joc"));
    } finally {
      setSaving(false);
    }
  }

  const meta = metadataSourceInfo(item.game.metadataSource, t);
  const conditionOptions =
    condition && !CONDITIONS.includes(condition) ? [condition, ...CONDITIONS] : CONDITIONS;

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <div
        ref={modalRef}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-game-title"
        aria-describedby="edit-game-description"
        aria-busy={saving}
      >
        <div className="modal-head">
          <div>
            <p className="eyebrow">{t("Editar")}</p>
            <h2 id="edit-game-title">{t("Editar joc")}</h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            disabled={saving}
            aria-label={t("Tancar")}
            title={t("Tancar")}
          >
            ✕
          </button>
        </div>

        <form className="form" onSubmit={handleSubmit} aria-busy={saving}>
          <div className="form-grid">
            <div className="field span-2">
              <label className="label" htmlFor="edit-title">
                {t("Títol *")}
              </label>
              <input
                id="edit-title"
                className="input"
                type="text"
                required
                autoFocus
                maxLength={200}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                disabled={saving}
              />
            </div>

            <div className="field">
              <label className="label" htmlFor="edit-platform">
                {t("Plataforma")}
              </label>
              <input
                id="edit-platform"
                className="input"
                type="text"
                list="edit-platform-options"
                value={platform}
                onChange={(event) => setPlatform(event.target.value)}
                disabled={saving}
              />
              <datalist id="edit-platform-options">
                {PLATFORMS.map((option) => (
                  <option key={option} value={option} />
                ))}
              </datalist>
            </div>

            {mode === "library" ? (
              <>
                <div className="field">
                  <label className="label" htmlFor="edit-ownership">
                    {t("Format")}
                  </label>
                  <select
                    id="edit-ownership"
                    className="input"
                    value={ownership}
                    onChange={(event) => setOwnership(event.target.value as Ownership)}
                    disabled={saving}
                  >
                    <option value="physical">{t("Físic")}</option>
                    <option value="digital">{t("Digital")}</option>
                  </select>
                </div>
                <div className="field">
                  <label className="label" htmlFor="edit-status">
                    {t("Estat")}
                  </label>
                  <select
                    id="edit-status"
                    className="input"
                    value={status}
                    onChange={(event) => setStatus(event.target.value as ItemStatus)}
                    disabled={saving}
                  >
                    {STATUS_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {t(option.label)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label className="label" htmlFor="edit-condition">
                    {t("Condició")}
                  </label>
                  <select
                    id="edit-condition"
                    className="input"
                    value={condition}
                    onChange={(event) => setCondition(event.target.value)}
                    disabled={saving}
                  >
                    <option value="">{t("No especificada")}</option>
                    {conditionOptions.map((option) => (
                      <option key={option} value={option}>
                        {t(option)}
                      </option>
                    ))}
                  </select>
                </div>
                {ownership === "physical" ? (
                  <div className="field">
                    <label className="label" htmlFor="edit-region">
                      {t("Regió")}
                    </label>
                    <input
                      id="edit-region"
                      className="input"
                      type="text"
                      list="edit-region-options"
                      placeholder={t("PAL ES, US, JP…")}
                      value={region}
                      onChange={(event) => setRegion(event.target.value)}
                      disabled={saving}
                    />
                    <datalist id="edit-region-options">
                      {REGIONS.map((option) => (
                        <option key={option} value={option} />
                      ))}
                    </datalist>
                  </div>
                ) : null}
              </>
            ) : null}

            <div className="field span-2">
              <label className="label" htmlFor="edit-notes">
                {t("Notes")}
              </label>
              <input
                id="edit-notes"
                className="input"
                type="text"
                placeholder={t("Opcional")}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                disabled={saving}
              />
            </div>
          </div>

          <div className="modal-meta" id="edit-game-description">
            <span className={`badge ${meta.className}`} title={meta.title}>
              {meta.label}
            </span>
            <span>
              {t("En desar es tornarà a cercar el títol a")} <strong>LaunchBox</strong>{" "}
              {t("i, si no hi és, a")} <strong>IGDB</strong>.
            </span>
          </div>

          {error ? (
            <div className="error-banner" role="alert">
              {error}
            </div>
          ) : null}

          <div className="modal-actions">
            <button type="button" className="btn ghost" onClick={onClose} disabled={saving}>
              {t("Cancel·lar")}
            </button>
            <button type="submit" className="btn primary" disabled={saving} aria-busy={saving}>
              {saving ? <span className="button-spinner" aria-hidden="true" /> : null}
              {saving ? t("Desant i cercant…") : t("Desa i torna a cercar")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
