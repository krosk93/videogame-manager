import { useEffect, useMemo, useState } from "react";
import { canonicalizePlatform } from "@vgm/providers";
import { api, ApiError, type PublicLibrary as PublicLibraryData } from "../api";
import { coverStyle, initials, metadataSourceInfo } from "../format";
import { LanguageSwitcher, useI18n } from "../i18n";
import {
  sortLibraryItems,
  type LibrarySortDirection,
  type LibrarySortKey,
} from "../librarySort";
import { computePlatformStats } from "../platformStats";
import { LibrarySortControls } from "./LibrarySortControls";
import { LogoMark } from "./Logo";
import { PlatformOverview } from "./PlatformOverview";
import { ValuationCard } from "./ValuationCard";
import { VirtualGrid } from "./VirtualGrid";

function PublicGameCard({ item }: { item: PublicLibraryData["items"][number] }) {
  const { t, formatMoney } = useI18n();
  const meta = metadataSourceInfo(item.game.metadataSource, t);
  return (
    <article className="game-card">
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
          {item.condition ? <span className="badge subtle">{t(item.condition)}</span> : null}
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
            {[item.product.edition, item.game.releaseDate?.slice(0, 4)]
              .filter(Boolean)
              .join(" · ") || t("Release")}
          </p>
        ) : null}
        {item.estimatedValueCents !== null ? (
          <p className="value-line">
            <span>{t("Valor estimat")}</span>
            <strong>{formatMoney(item.estimatedValueCents)}</strong>
          </p>
        ) : null}
      </div>
    </article>
  );
}

export function PublicLibrary({ slug }: { slug: string }) {
  const { t } = useI18n();
  const [data, setData] = useState<PublicLibraryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [platformFilter, setPlatformFilter] = useState("all");
  const [sortBy, setSortBy] = useState<LibrarySortKey>("name");
  const [sortDirection, setSortDirection] = useState<LibrarySortDirection>("asc");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .publicLibrary(slug)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 404) {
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
  }, [slug]);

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

  return (
    <div className="public-shell">
      <a className="skip-link" href="#main-content">
        {t("Salta al contingut principal")}
      </a>
      <header className="topbar public-topbar">
        <a className="brand brand-link" href="/">
          <LogoMark size={34} />
          <div>
            <p className="brand-title">GameShelf</p>
            <p className="brand-subtitle">{t("Biblioteca pública")}</p>
          </div>
        </a>
        <div className="public-topbar-actions">
          <a className="btn ghost small" href="/">
            {t("Torna a l'inici")}
          </a>
          <LanguageSwitcher />
        </div>
      </header>

      <main id="main-content" className="public-main" tabIndex={-1}>
        {loading ? (
          <div className="boot inline" role="status">
            <div className="spinner" aria-hidden="true" />
            <span>{t("Carregant la biblioteca…")}</span>
          </div>
        ) : error ? (
          <div className="panel public-error" role="alert">
            <h1>{t("Biblioteca no disponible")}</h1>
            <p>{error}</p>
            <a className="btn ghost" href="/">
              {t("Torna a l'inici")}
            </a>
          </div>
        ) : data ? (
          <>
            <section className="public-hero" aria-labelledby="public-library-title">
              <div className="public-hero-copy">
                <p className="eyebrow">{t("Biblioteca pública")}</p>
                <h1 id="public-library-title" className="public-title">
                  {data.owner.name}
                </h1>
                <p className="public-sub">
                  {t("Col·lecció de videojocs físics i digitals")} ·{" "}
                  <span className="mono">/u/{data.slug}</span>
                </p>
              </div>
              <div className="stats" aria-label={t("Resum de la biblioteca pública")}>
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

            <section
              className="panel library-panel"
              aria-label={t("Jocs de la biblioteca pública")}
            >
              {items.length > 0 ? (
                <ValuationCard mode="public" slug={slug} refreshKey={valuationKey} />
              ) : null}

              <div className="library-tools">
                <div className="search-control">
                  <svg className="search-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                    <circle cx="8.5" cy="8.5" r="5.25" stroke="currentColor" strokeWidth="1.5" />
                    <path
                      d="m12.5 12.5 4 4"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                    />
                  </svg>
                  <input
                    className="input search-input"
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
              </div>

              {items.length > 0 ? (
                <PlatformOverview
                  stats={platformStats}
                  active={activePlatform}
                  totalItems={items.length}
                  onSelect={setPlatformFilter}
                />
              ) : null}

              {data.items.length === 0 ? (
                <div className="empty">
                  <div className="empty-icon" aria-hidden="true">
                    🎮
                  </div>
                  <h3 className="empty-title">{t("Aquesta biblioteca encara no té jocs")}</h3>
                  <p className="empty-text">
                    {t("Torna-hi més tard per veure la col·lecció.")}
                  </p>
                </div>
              ) : visible.length === 0 ? (
                <div className="empty">
                  <div className="empty-icon" aria-hidden="true">
                    ⌕
                  </div>
                  <h3 className="empty-title">{t("Cap coincidència")}</h3>
                  <p className="empty-text">
                    {t("Prova una altra cerca o una altra plataforma.")}
                  </p>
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
                  ariaLabel={t("Jocs de la biblioteca pública")}
                  renderItem={(item) => <PublicGameCard item={item} />}
                />
              )}
            </section>
          </>
        ) : null}
      </main>

      <footer className="footer">
        <span>{t("GameShelf · Biblioteca pública")}</span>
        <span>{t("Només es mostren les dades públiques de la col·lecció")}</span>
      </footer>
    </div>
  );
}
