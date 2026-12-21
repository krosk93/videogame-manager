import { useMemo, useState } from "react";
import type { WishlistItem } from "../api";
import { PLATFORMS } from "../constants";
import { coverStyle, initials, metadataSourceInfo } from "../format";
import { useI18n } from "../i18n";
import { EditItemModal } from "./EditItemModal";

interface Props {
  items: WishlistItem[];
  loading: boolean;
  error?: string | null;
  onDelete: (id: string) => Promise<void>;
  onAcquire: (id: string) => Promise<void>;
  onMove: (id: string, platform: string) => Promise<void>;
  onUpdated: (item: WishlistItem) => void;
}

function platformsFor(item: WishlistItem): string[] {
  return PLATFORMS.includes(item.platform) ? [...PLATFORMS] : [item.platform, ...PLATFORMS];
}

export function Wishlist({
  items,
  loading,
  error,
  onDelete,
  onAcquire,
  onMove,
  onUpdated,
}: Props) {
  const { t, language } = useI18n();
  const [platformFilter, setPlatformFilter] = useState("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [editing, setEditing] = useState<WishlistItem | null>(null);

  const platformCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) counts.set(item.platform, (counts.get(item.platform) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], language));
  }, [items, language]);

  const activeFilter =
    platformFilter !== "all" && platformCounts.some(([platform]) => platform === platformFilter)
      ? platformFilter
      : "all";

  const groups = useMemo(() => {
    const map = new Map<string, WishlistItem[]>();
    for (const item of items) {
      if (activeFilter !== "all" && item.platform !== activeFilter) continue;
      const bucket = map.get(item.platform);
      if (bucket) bucket.push(item);
      else map.set(item.platform, [item]);
    }
    return [...map.entries()]
      .map(([platform, groupItems]) => ({ platform, items: groupItems }))
      .sort((a, b) => a.platform.localeCompare(b.platform, language));
  }, [items, activeFilter, language]);

  async function run(id: string, action: () => Promise<void>) {
    if (busyId) return;
    setBusyId(id);
    setActionError(null);
    try {
      await action();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : t("No s'ha pogut completar l'acció"),
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(item: WishlistItem) {
    const ok = window.confirm(
      t("Treure «{name}» de la llista de desitjos?", { name: item.game.name }),
    );
    if (!ok) return;
    await run(item.id, () => onDelete(item.id));
  }

  return (
    <section
      className="panel library-panel wishlist-panel"
      aria-labelledby="wishlist-title"
      aria-busy={loading}
    >
      <div className="panel-head library-head">
        <div className="panel-copy">
          <p className="eyebrow">{t("Desitjos")}</p>
          <h2 id="wishlist-title" className="panel-title">
            {t("Llista de desitjos")}
          </h2>
          <p className="panel-description">
            {t("Reserva els pròxims jocs i mou-los a la biblioteca quan els tinguis.")}
          </p>
        </div>
        <div className="stats" aria-label={t("Resum de la llista de desitjos")}>
          <div className="stat">
            <span className="stat-value">{items.length}</span>
            <span className="stat-label">{t("jocs")}</span>
          </div>
          <div className="stat">
            <span className="stat-value">{platformCounts.length}</span>
            <span className="stat-label">{t("plataformes")}</span>
          </div>
        </div>
      </div>

      {items.length > 0 ? (
        <div className="chip-row" role="group" aria-label={t("Filtrar per plataforma")}>
          <button
            type="button"
            aria-pressed={activeFilter === "all"}
            className={`chip ${activeFilter === "all" ? "active" : ""}`}
            onClick={() => setPlatformFilter("all")}
          >
            {t("Totes")} <span className="chip-count">{items.length}</span>
          </button>
          {platformCounts.map(([platform, count]) => (
            <button
              key={platform}
              type="button"
              aria-pressed={activeFilter === platform}
              className={`chip ${activeFilter === platform ? "active" : ""}`}
              onClick={() => setPlatformFilter(platform)}
            >
              {t(platform)} <span className="chip-count">{count}</span>
            </button>
          ))}
        </div>
      ) : null}

      {error ? (
        <div className="error-banner" role="alert">
          {error}
        </div>
      ) : null}
      {actionError ? (
        <div className="error-banner" role="alert">
          {actionError}
        </div>
      ) : null}

      {loading ? (
        <>
          <div className="loading-row library-loading" role="status">
            <div className="spinner" aria-hidden="true" />
            <span>{t("Carregant la llista de desitjos…")}</span>
          </div>
          <div className="items-grid" aria-hidden="true">
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={index} className="game-card skeleton-card">
                <div className="cover skeleton" />
                <div className="card-body">
                  <div className="skeleton-line skeleton" />
                  <div className="skeleton-line short skeleton" />
                  <div className="skeleton-line skeleton-badge skeleton" />
                </div>
              </div>
            ))}
          </div>
        </>
      ) : items.length === 0 ? (
        <div className="empty">
          <div className="empty-icon" aria-hidden="true">
            ☆
          </div>
          <h3 className="empty-title">{t("Cap joc a la llista de desitjos")}</h3>
          <p className="empty-text">
            {t(
              "Cerca els jocs que encara no tens pel codi o pel nom. Els organitzarem per plataforma i podràs moure'ls a la biblioteca quan els aconsegueixis.",
            )}
          </p>
        </div>
      ) : (
        <div className="wishlist-groups">
          {groups.map((group) => (
            <section key={group.platform} className="wishlist-group">
              <div className="wishlist-group-head">
                <h3 className="wishlist-group-title">{t(group.platform)}</h3>
                <span className="badge subtle">
                  {t(group.items.length === 1 ? "{count} joc" : "{count} jocs", {
                    count: group.items.length,
                  })}
                </span>
              </div>
              <div className="items-grid">
                {group.items.map((item) => {
                  const busy = busyId === item.id;
                  const meta = metadataSourceInfo(item.game.metadataSource, t);
                  return (
                    <article
                      key={item.id}
                      className={`game-card wishlist-card ${busy ? "removing" : ""}`}
                      aria-busy={busy}
                    >
                      <div
                        className="cover"
                        style={coverStyle(item.game.coverUrl, item.game.id)}
                        aria-hidden="true"
                      >
                        {item.game.coverUrl ? (
                          <img src={item.game.coverUrl} alt="" loading="lazy" />
                        ) : (
                          <span className="cover-initials">{initials(item.game.name)}</span>
                        )}
                      </div>
                      <div className="card-body">
                        <div className="card-head">
                          <h3 className="card-title" title={item.game.name}>
                            {item.game.name}
                          </h3>
                          <div className="card-actions">
                            <button
                              type="button"
                              className="icon-btn"
                              onClick={() => setEditing(item)}
                              disabled={Boolean(busyId)}
                              aria-label={t("Editar {name}", { name: item.game.name })}
                              title={t("Editar joc")}
                            >
                              ✎
                            </button>
                            <button
                              type="button"
                              className="icon-btn danger"
                              onClick={() => void handleDelete(item)}
                              disabled={Boolean(busyId)}
                              aria-label={t("Treure {name} dels desitjos", {
                                name: item.game.name,
                              })}
                              title={t("Treure de la llista de desitjos")}
                            >
                              {busy ? "…" : "✕"}
                            </button>
                          </div>
                        </div>
                        {item.product && item.product.title !== item.game.name ? (
                          <p className="alt-title">{item.product.title}</p>
                        ) : null}

                        <div className="badges">
                          <span className="badge platform">{t(item.platform)}</span>
                          {item.product?.region ? (
                            <span className="badge subtle">{item.product.region}</span>
                          ) : null}
                          {item.product?.edition ? (
                            <span className="badge subtle">{item.product.edition}</span>
                          ) : null}
                          <span className={`badge ${meta.className}`} title={meta.title}>
                            {meta.label}
                          </span>
                          {item.game.genres.slice(0, 2).map((genre) => (
                            <span key={genre} className="badge subtle">
                              {genre}
                            </span>
                          ))}
                        </div>

                        {item.product ? (
                          <p className="meta-line">
                            <span className="mono">{item.product.gtin}</span>
                          </p>
                        ) : (
                          <p className="meta-line">
                            {t("Sense codi de barres (afegit per nom o manualment)")}
                          </p>
                        )}

                        {item.notes ? <p className="notes">{item.notes}</p> : null}

                        <div className="wishlist-move">
                          <label className="label" htmlFor={`move-${item.id}`}>
                            {t("Plataforma")}
                          </label>
                          <select
                            id={`move-${item.id}`}
                            className="input compact"
                            value={item.platform}
                            disabled={busy || Boolean(busyId)}
                            onChange={(event) =>
                              void run(item.id, () => onMove(item.id, event.target.value))
                            }
                          >
                            {platformsFor(item).map((platform) => (
                              <option key={platform} value={platform}>
                                {t(platform)}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="wishlist-actions">
                          <button
                            type="button"
                            className="btn primary small"
                            disabled={Boolean(busyId)}
                            onClick={() => void run(item.id, () => onAcquire(item.id))}
                            title={t("Moure aquest joc a la biblioteca")}
                          >
                            {busy ? t("Moment…") : t("Ja el tinc")}
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {editing ? (
        <EditItemModal
          key={editing.id}
          mode="wishlist"
          item={editing}
          onClose={() => setEditing(null)}
          onSaved={(updated) => {
            onUpdated(updated as WishlistItem);
            setEditing(null);
          }}
        />
      ) : null}
    </section>
  );
}
