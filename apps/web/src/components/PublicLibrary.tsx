import { useEffect, useMemo, useState } from "react";
import { canonicalizePlatform } from "@vgm/providers";
import { api, ApiError, type PublicLibrary as PublicLibraryData } from "../api";
import { coverStyle, initials, metadataSourceInfo } from "../format";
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

function PublicGameCard({ item }: { item: PublicLibraryData["items"][number] }) {
  const meta = metadataSourceInfo(item.game.metadataSource);
  return (
    <article className="game-card">
      <div className="cover" style={coverStyle(item.game.coverUrl, item.game.id)}>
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
            {item.ownership === "physical" ? "Físic" : "Digital"}
          </span>
          <span className="badge platform">{item.platform}</span>
          {item.region ? <span className="badge subtle">{item.region}</span> : null}
          {item.condition ? <span className="badge subtle">{item.condition}</span> : null}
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
              .join(" · ") || "Release"}
          </p>
        ) : null}
      </div>
    </article>
  );
}

export function PublicLibrary({ slug }: { slug: string }) {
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
          setError("Aquesta biblioteca no existeix o no és pública.");
        } else {
          setError(err instanceof Error ? err.message : "No s'ha pogut carregar la biblioteca");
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
      <header className="topbar">
        <a className="brand brand-link" href="/">
          <LogoMark size={34} />
          <div>
            <p className="brand-title">GameShelf</p>
            <p className="brand-subtitle">Biblioteca pública</p>
          </div>
        </a>
        <a className="btn ghost small" href="/">
          Torna a l'inici
        </a>
      </header>

      <main className="public-main">
        {loading ? (
          <div className="boot inline">
            <div className="spinner" />
            <span>Carregant la biblioteca…</span>
          </div>
        ) : error ? (
          <div className="panel public-error">
            <h1>Biblioteca no disponible</h1>
            <p>{error}</p>
            <a className="btn ghost" href="/">
              Torna a l'inici
            </a>
          </div>
        ) : data ? (
          <>
            <section className="public-hero">
              <div>
                <p className="eyebrow">Biblioteca pública</p>
                <h1 className="public-title">{data.owner.name}</h1>
                <p className="public-sub">
                  Col·lecció de videojocs físics i digitals · <span className="mono">/u/{data.slug}</span>
                </p>
              </div>
              <div className="stats" aria-label="Resum de la biblioteca pública">
                <div className="stat">
                  <span className="stat-value">{stats.total}</span>
                  <span className="stat-label">jocs</span>
                </div>
                <div className="stat">
                  <span className="stat-value">{stats.games}</span>
                  <span className="stat-label">títols</span>
                </div>
                <div className="stat">
                  <span className="stat-value">{stats.physical}</span>
                  <span className="stat-label">físics</span>
                </div>
                <div className="stat">
                  <span className="stat-value">{stats.digital}</span>
                  <span className="stat-label">digitals</span>
                </div>
              </div>
            </section>

            <section className="panel library-panel">
              {items.length > 0 ? (
                <ValuationCard mode="public" slug={slug} refreshKey={valuationKey} />
              ) : null}

              <div className="library-tools">
                <input
                  className="input search-input"
                  type="search"
                  placeholder="Filtrar per títol, plataforma, regió, condició o gènere…"
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                  aria-label="Filtrar biblioteca pública"
                />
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
                  <h3 className="empty-title">Aquesta biblioteca encara no té jocs</h3>
                  <p className="empty-text">Torna-hi més tard per veure la col·lecció.</p>
                </div>
              ) : visible.length === 0 ? (
                <div className="empty">
                  <h3 className="empty-title">Cap coincidència</h3>
                  <p className="empty-text">Prova amb un altre text de cerca.</p>
                </div>
              ) : (
                <div className="items-grid">
                  {visible.map((item) => (
                    <PublicGameCard key={item.id} item={item} />
                  ))}
                </div>
              )}
            </section>
          </>
        ) : null}
      </main>

      <footer className="footer">
        <span>GameShelf · Biblioteca pública</span>
        <span>Només es mostren les dades públiques de la col·lecció</span>
      </footer>
    </div>
  );
}
