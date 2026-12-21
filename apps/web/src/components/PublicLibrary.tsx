import { useEffect, useMemo, useState } from "react";
import { canonicalizePlatform } from "@vgm/providers";
import { api, ApiError, type PublicLibrary as PublicLibraryData } from "../api";
import { LanguageSwitcher, useI18n } from "../i18n";
import { sortLibraryItems, type LibrarySortDirection, type LibrarySortKey } from "../librarySort";
import { computePlatformStats } from "../platformStats";
import { LibrarySortControls } from "./LibrarySortControls";
import { IconAlert, IconGamepad, IconSearch } from "./Icons";
import { LogoMark } from "./Logo";
import { PublicGameCard } from "./GameCards";
import { PlatformOverview } from "./PlatformOverview";
import { EmptyState, InlineLoading, SkeletonCard } from "./ui";
import { ValuationCard } from "./ValuationCard";
import { VirtualGrid } from "./VirtualGrid";

export function PublicLibrary({ slug }: { slug: string }) {
  const { t } = useI18n();
  const [data, setData] = useState<PublicLibraryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [filter, setFilter] = useState("");
  const [platformFilter, setPlatformFilter] = useState("all");
  const [sortBy, setSortBy] = useState<LibrarySortKey>("name");
  const [sortDirection, setSortDirection] = useState<LibrarySortDirection>("asc");
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setNotFound(false);
    setData(null);
    api
      .publicLibrary(slug)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 404) {
          setNotFound(true);
          setData(null);
          setError(t("Aquesta biblioteca no existeix o no és pública."));
        } else {
          setError(
            err instanceof Error ? err.message : t("No s'ha pogut carregar la biblioteca"),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, retryKey]);

  const items = data?.items ?? [];
  const platformTotals = data?.platformTotals ?? {};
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
        item.game.genres.join(" "),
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

  const hasActiveFilters = filter.trim().length > 0 || activePlatform !== "all";

  return (
    <div className="public-shell">
      <a className="skip-link" href="#main-content">
        {t("Salta al contingut principal")}
      </a>
      <header className="public-hud">
        <a className="brand" href="/">
          <LogoMark size={34} />
          <span className="brand-copy">
            <span className="brand-title">GameShelf</span>
            <span className="brand-subtitle">{t("Biblioteca pública")}</span>
          </span>
        </a>
        <LanguageSwitcher />
      </header>

      <main id="main-content" className="public-main" tabIndex={-1}>
        {loading ? (
          <div className="page-section">
            <InlineLoading label={t("Carregant la biblioteca…")} />
            <div className="items-grid" aria-hidden="true">
              {Array.from({ length: 4 }).map((_, index) => (
                <SkeletonCard key={index} />
              ))}
            </div>
          </div>
        ) : error ? (
          <section className="public-error panel" role="alert">
            <div className="empty-icon">
              {notFound ? <IconAlert size={32} /> : <IconGamepad size={32} />}
            </div>
            <h1>{t("Biblioteca no disponible")}</h1>
            <p>
              {notFound
                ? t("Aquesta biblioteca no existeix o no és pública.")
                : error}
            </p>
            <div className="result-actions">
              {!notFound ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setRetryKey((value) => value + 1)}
                >
                  {t("Reintenta")}
                </button>
              ) : null}
              <a className="btn btn-ghost" href="/">
                {t("Torna a l'inici")}
              </a>
            </div>
          </section>
        ) : data ? (
          <>
            <section className="public-hero" aria-labelledby="public-library-title">
              <div className="public-hero-copy">
                <p className="page-eyebrow">{t("Biblioteca pública")}</p>
                <h1 id="public-library-title" className="page-title" tabIndex={-1}>
                  {data.owner.name}
                </h1>
                <p className="page-description">
                  {t("Col·lecció de videojocs físics i digitals")} ·{" "}
                  <span className="mono">/u/{data.slug}</span>
                </p>
              </div>
              <div className="summary-strip" aria-label={t("Resum de la biblioteca pública")}>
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
            </section>

            <section className="page-section" aria-label={t("Jocs de la biblioteca pública")}>
              {items.length > 0 ? (
                <ValuationCard mode="public" slug={slug} refreshKey={valuationKey} />
              ) : null}

              {items.length > 0 ? (
                <>
                  <div className="library-toolbar">
                    <div className="search-field">
                      <IconSearch size={18} className="search-field-icon" />
                      <input
                        className="input search-field-input"
                        type="search"
                        placeholder={t(
                          "Filtrar per títol, plataforma, regió, condició o gènere…",
                        )}
                        value={filter}
                        onChange={(event) => setFilter(event.target.value)}
                        aria-label={t("Filtrar biblioteca pública")}
                      />
                    </div>
                    <LibrarySortControls
                      idPrefix="public-library"
                      sortBy={sortBy}
                      direction={sortDirection}
                      onSortByChange={setSortBy}
                      onDirectionToggle={() =>
                        setSortDirection((previous) => (previous === "asc" ? "desc" : "asc"))
                      }
                    />
                    {hasActiveFilters ? (
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        onClick={() => {
                          setFilter("");
                          setPlatformFilter("all");
                        }}
                      >
                        {t("Neteja els filtres")}
                      </button>
                    ) : null}
                  </div>

                  <PlatformOverview
                    stats={platformStats}
                    active={activePlatform}
                    totalItems={items.length}
                    onSelect={setPlatformFilter}
                  />
                </>
              ) : null}

              {data.items.length === 0 ? (
                <EmptyState
                  icon={<IconGamepad size={32} />}
                  title={t("Aquesta biblioteca encara no té jocs")}
                  text={t("Torna-hi més tard per veure la col·lecció.")}
                />
              ) : visible.length === 0 ? (
                <EmptyState
                  icon={<IconSearch size={30} />}
                  title={t("Cap coincidència")}
                  text={t("Prova una altra cerca o una altra plataforma.")}
                  action={
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => {
                        setFilter("");
                        setPlatformFilter("all");
                      }}
                    >
                      {t("Neteja els filtres")}
                    </button>
                  }
                />
              ) : (
                <VirtualGrid
                  items={visible}
                  getKey={(item) => item.id}
                  ariaLabel={t("Jocs de la biblioteca pública")}
                  renderItem={(item) => <PublicGameCard item={item} />}
                />
              )}
            </section>
          </>
        ) : null}
      </main>

      <footer className="app-footer">
        <span>{t("GameShelf · Biblioteca pública")}</span>
        <span>{t("Només es mostren les dades públiques de la col·lecció")}</span>
      </footer>
    </div>
  );
}
