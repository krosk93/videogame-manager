import { useMemo, useState } from "react";
import { canonicalizePlatform } from "@vgm/providers";
import type { LibraryItem } from "../api";
import { coverStyle, initials, metadataSourceInfo } from "../format";
import { useI18n } from "../i18n";
import {
  sortLibraryItems,
  type LibrarySortDirection,
  type LibrarySortKey,
} from "../librarySort";
import { computePlatformStats } from "../platformStats";
import { EditItemModal } from "./EditItemModal";
import { LibrarySortControls } from "./LibrarySortControls";
import { PlatformOverview } from "./PlatformOverview";
import { ValuationCard } from "./ValuationCard";
import { VirtualGrid } from "./VirtualGrid";

interface Props {
  items: LibraryItem[];
  platformTotals: Record<string, number>;
  loading: boolean;
  error?: string | null;
  onDelete: (id: string) => Promise<void>;
  onUpdated: (item: LibraryItem) => void;
}

export function Library({ items, platformTotals, loading, error, onDelete, onUpdated }: Props) {
  const { t, formatMoney } = useI18n();
  const [filter, setFilter] = useState("");
  const [platformFilter, setPlatformFilter] = useState("all");
  const [sortBy, setSortBy] = useState<LibrarySortKey>("name");
  const [sortDirection, setSortDirection] = useState<LibrarySortDirection>("asc");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [editing, setEditing] = useState<LibraryItem | null>(null);

  const platformStats = useMemo(
    () => computePlatformStats(items, platformTotals),
    [items, platformTotals],
  );
  const valuationKey = useMemo(
    () =>
      items
        .map(
          (item) =>
            `${item.id}:${item.platform}:${item.region ?? ""}:${item.ownership}:${item.condition ?? ""}`,
        )
        .join("|"),
    [items],
  );
  const activePlatform =
    platformFilter !== "all" && platformStats.some((stat) => stat.platform === platformFilter)
      ? platformFilter
      : "all";

  const filtered = useMemo(() => {
    const byPlatform =
      activePlatform === "all"
        ? items
        : items.filter(
            (item) =>
              (canonicalizePlatform(item.platform) ?? item.platform) === activePlatform,
          );
    const query = filter.trim().toLowerCase();
    if (!query) return byPlatform;
    return byPlatform.filter((item) =>
      [
        item.game.name,
        item.product?.title ?? "",
        item.platform,
        item.region ?? "",
        item.condition ?? "",
        item.notes ?? "",
        item.product?.gtin ?? "",
      ].some((value) => value.toLowerCase().includes(query)),
    );
  }, [items, filter, activePlatform]);

  const stats = useMemo(
    () => ({
      total: filtered.length,
      physical: filtered.filter((item) => item.ownership === "physical").length,
      digital: filtered.filter((item) => item.ownership === "digital").length,
      games: new Set(filtered.map((item) => item.game.id)).size,
    }),
    [filtered],
  );

  const visible = useMemo(
    () => sortLibraryItems(filtered, sortBy, sortDirection),
    [filtered, sortBy, sortDirection],
  );

  async function handleDelete(item: LibraryItem) {
    if (deletingId) return;
    const ok = window.confirm(t("Eliminar «{name}» de la biblioteca?", { name: item.game.name }));
    if (!ok) return;
    setDeletingId(item.id);
    setDeleteError(null);
    try {
      await onDelete(item.id);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : t("No s'ha pogut eliminar"));
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section className="panel library-panel" aria-labelledby="library-title" aria-busy={loading}>
      <div className="panel-head library-head">
        <div className="panel-copy">
          <p className="eyebrow">{t("Col·lecció")}</p>
          <h2 id="library-title" className="panel-title">
            {t("La meva biblioteca")}
          </h2>
          <p className="panel-description">{t("Cerca, filtra i gestiona tots els teus jocs.")}</p>
        </div>
        <div className="stats" aria-label={t("Resum de la biblioteca")}>
          <div className="stat">
            <span className="stat-value">{stats.total}</span>
            <span className="stat-label">{t("jocs")}</span>
          </div>
          <div className="stat">
            <span className="stat-value">{stats.games}</span>
            <span className="stat-label">{t("títols")}</span>
          </div>
          <div className="stat">
            <span className="stat-value">{stats.physical}</span>
            <span className="stat-label">{t("físics")}</span>
          </div>
          <div className="stat">
            <span className="stat-value">{stats.digital}</span>
            <span className="stat-label">{t("digitals")}</span>
          </div>
        </div>
      </div>

      {items.length > 0 ? <ValuationCard mode="library" refreshKey={valuationKey} /> : null}

      <div className="library-tools">
        <div className="search-control">
          <svg className="search-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <circle cx="8.5" cy="8.5" r="5.25" stroke="currentColor" strokeWidth="1.5" />
            <path d="m12.5 12.5 4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <input
            className="input search-input"
            type="search"
            placeholder={t("Filtrar per títol, plataforma, regió, notes o codi…")}
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            aria-label={t("Filtrar biblioteca")}
          />
        </div>
        <LibrarySortControls
          idPrefix="library"
          sortBy={sortBy}
          direction={sortDirection}
          onSortByChange={setSortBy}
          onDirectionToggle={() =>
            setSortDirection((previous) => (previous === "asc" ? "desc" : "asc"))
          }
        />
      </div>

      {items.length > 0 ? (
        <PlatformOverview
          stats={platformStats}
          active={activePlatform}
          totalItems={items.length}
          onSelect={setPlatformFilter}
        />
      ) : null}

      {error ? (
        <div className="error-banner" role="alert">
          {error}
        </div>
      ) : null}
      {deleteError ? (
        <div className="error-banner" role="alert">
          {deleteError}
        </div>
      ) : null}

      {loading ? (
        <>
          <div className="loading-row library-loading" role="status">
            <div className="spinner" aria-hidden="true" />
            <span>{t("Carregant la teva col·lecció…")}</span>
          </div>
          <div className="items-grid" aria-hidden="true">
            {Array.from({ length: 4 }).map((_, index) => (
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
            🎮
          </div>
          <h3 className="empty-title">{t("Encara no hi ha cap joc")}</h3>
          <p className="empty-text">
            {t(
              "Afegeix el primer joc amb un codi de barres o una cerca per nom. També pots completar les dades manualment si no apareix al catàleg.",
            )}
          </p>
        </div>
      ) : visible.length === 0 ? (
        <div className="empty">
          <div className="empty-icon" aria-hidden="true">
            ⌕
          </div>
          <h3 className="empty-title">{t("Cap coincidència")}</h3>
          <p className="empty-text">{t("Prova una altra cerca o una altra plataforma.")}</p>
          <button
            type="button"
            className="btn ghost small"
            onClick={() => {
              setFilter("");
              setPlatformFilter("all");
            }}
          >
            {t("Neteja els filtres")}
          </button>
        </div>
      ) : (
        <VirtualGrid
          items={visible}
          getKey={(item) => item.id}
          ariaLabel={t("Jocs de la biblioteca")}
          renderItem={(item) => {
            const deleting = deletingId === item.id;
            const meta = metadataSourceInfo(item.game.metadataSource, t);
            return (
              <article
                className={`game-card ${deleting ? "removing" : ""}`}
                aria-busy={deleting}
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
                        disabled={Boolean(deletingId)}
                        aria-label={t("Editar {name}", { name: item.game.name })}
                        title={t("Editar joc")}
                      >
                        ✎
                      </button>
                      <button
                        type="button"
                        className="icon-btn danger"
                        onClick={() => void handleDelete(item)}
                        disabled={Boolean(deletingId)}
                        aria-label={t("Eliminar {name}", { name: item.game.name })}
                        title={t("Eliminar de la biblioteca")}
                      >
                        {deleting ? "…" : "✕"}
                      </button>
                    </div>
                  </div>
                  {item.product && item.product.title !== item.game.name ? (
                    <p className="alt-title">{item.product.title}</p>
                  ) : null}

                  <div className="badges">
                    <span className={`badge ${item.ownership === "physical" ? "physical" : "digital"}`}>
                      {t(item.ownership === "physical" ? "Físic" : "Digital")}
                    </span>
                    <span className="badge platform">{t(item.platform)}</span>
                    {item.region ? <span className="badge subtle">{item.region}</span> : null}
                    {item.condition ? (
                      <span className="badge subtle">{t(item.condition)}</span>
                    ) : null}
                    {item.product?.verified ? (
                      <span className="badge verified">{t("Verificat")}</span>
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
                      {item.product.edition ? ` · ${item.product.edition}` : ""}
                    </p>
                  ) : (
                    <p className="meta-line">
                      {t("Sense codi de barres (afegit per nom o manualment)")}
                    </p>
                  )}

                  {item.estimatedValueCents !== null ? (
                    <p className="value-line">
                      <span>{t("Valor estimat")}</span>
                      <strong>{formatMoney(item.estimatedValueCents)}</strong>
                    </p>
                  ) : null}

                  {item.notes ? <p className="notes">{item.notes}</p> : null}
                </div>
              </article>
            );
          }}
        />
      )}

      {editing ? (
        <EditItemModal
          key={editing.id}
          mode="library"
          item={editing}
          onClose={() => setEditing(null)}
          onSaved={(updated) => {
            onUpdated(updated as LibraryItem);
            setEditing(null);
          }}
        />
      ) : null}
    </section>
  );
}
