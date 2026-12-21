import { useEffect, useState } from "react";
import { api, type LibraryItem, type User, type WishlistItem } from "../api";
import { LanguageSwitcher, useI18n } from "../i18n";
import { AddGame } from "./AddGame";
import { AdminPanel } from "./AdminPanel";
import { Library } from "./Library";
import { LogoMark } from "./Logo";
import { SharePanel } from "./SharePanel";
import { Wishlist } from "./Wishlist";

interface Props {
  user: User;
  onLoggedOut: () => void;
}

type View = "library" | "wishlist" | "share" | "admin";

export function Dashboard({ user, onLoggedOut }: Props) {
  const { t } = useI18n();
  const [view, setView] = useState<View>("library");
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [platformTotals, setPlatformTotals] = useState<Record<string, number>>({});
  const [wishlist, setWishlist] = useState<WishlistItem[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [wishlistLoading, setWishlistLoading] = useState(true);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [wishlistError, setWishlistError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    api
      .listLibrary()
      .then((res) => {
        if (!cancelled) {
          setItems(res.items);
          setPlatformTotals(res.platformTotals ?? {});
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLibraryError(
            err instanceof Error ? err.message : t("No s'ha pogut carregar la biblioteca"),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLibraryLoading(false);
      });

    api
      .listWishlist()
      .then((res) => {
        if (!cancelled) setWishlist(res.items);
      })
      .catch((err) => {
        if (!cancelled) {
          setWishlistError(
            err instanceof Error ? err.message : t("No s'ha pogut carregar la llista de desitjos"),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setWishlistLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await api.logout();
    } catch {
      // The local token is cleared anyway by the parent.
    } finally {
      onLoggedOut();
    }
  }

  function handleLibraryAdded(item: LibraryItem | WishlistItem) {
    setItems((previous) => [item as LibraryItem, ...previous]);
    setLibraryError(null);
    setNotice(t("«{name}» s'ha afegit a la biblioteca.", { name: item.game.name }));
  }

  function handleWishlistAdded(item: LibraryItem | WishlistItem) {
    setWishlist((previous) => [item as WishlistItem, ...previous]);
    setWishlistError(null);
    setNotice(
      t("«{name}» s'ha afegit a la llista de desitjos.", { name: item.game.name }),
    );
  }

  async function handleDeleteLibrary(id: string) {
    await api.deleteItem(id);
    setItems((previous) => previous.filter((item) => item.id !== id));
    setNotice(t("El joc s'ha eliminat de la biblioteca."));
  }

  function handleLibraryUpdated(item: LibraryItem) {
    setItems((previous) => previous.map((existing) => (existing.id === item.id ? item : existing)));
    setLibraryError(null);
    setNotice(t("Els canvis s'han desat correctament."));
  }

  function handleWishlistUpdated(item: WishlistItem) {
    setWishlist((previous) =>
      previous.map((existing) => (existing.id === item.id ? item : existing)),
    );
    setWishlistError(null);
    setNotice(t("Els canvis s'han desat correctament."));
  }

  async function handleDeleteWishlist(id: string) {
    await api.deleteWishlistItem(id);
    setWishlist((previous) => previous.filter((item) => item.id !== id));
    setNotice(t("El joc s'ha tret de la llista de desitjos."));
  }

  async function handleAcquireWishlist(id: string) {
    const res = await api.acquireWishlistItem(id);
    setWishlist((previous) => previous.filter((item) => item.id !== id));
    setItems((previous) => [res.item, ...previous]);
    setLibraryError(null);
    setNotice(t("«{name}» ara és a la biblioteca.", { name: res.item.game.name }));
  }

  async function handleMoveWishlist(id: string, platform: string) {
    const res = await api.updateWishlistItem(id, { platform });
    setWishlist((previous) =>
      previous.map((item) => (item.id === id ? res.item : item)),
    );
    setNotice(t("La plataforma s'ha actualitzat."));
  }

  const displayName = user.name || user.email.split("@")[0] || t("Jugador");

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        {t("Salta al contingut principal")}
      </a>
      <header className="topbar dashboard-topbar">
        <div className="brand">
          <LogoMark size={34} />
          <div>
            <p className="brand-title">GameShelf</p>
            <p className="brand-subtitle">{t("Biblioteca física i digital")}</p>
          </div>
        </div>

        <nav className="nav-tabs" aria-label={t("Seccions")}>
          <button
            type="button"
            className={`nav-tab ${view === "library" ? "active" : ""}`}
            onClick={() => setView("library")}
            aria-current={view === "library" ? "page" : undefined}
          >
            {t("Biblioteca")} <span className="nav-count">{items.length}</span>
          </button>
          <button
            type="button"
            className={`nav-tab ${view === "wishlist" ? "active" : ""}`}
            onClick={() => setView("wishlist")}
            aria-current={view === "wishlist" ? "page" : undefined}
          >
            {t("Desitjos")} <span className="nav-count">{wishlist.length}</span>
          </button>
          <button
            type="button"
            className={`nav-tab ${view === "share" ? "active" : ""}`}
            onClick={() => setView("share")}
            aria-current={view === "share" ? "page" : undefined}
          >
            {t("Compartir")}
          </button>
          {user.role === "admin" ? (
            <button
              type="button"
              className={`nav-tab ${view === "admin" ? "active" : ""}`}
              onClick={() => setView("admin")}
              aria-current={view === "admin" ? "page" : undefined}
            >
              {t("Admin")}
            </button>
          ) : null}
        </nav>

        <div className="user-area">
          <LanguageSwitcher />
          <span className="user-avatar" aria-hidden="true">
            {displayName.charAt(0).toUpperCase()}
          </span>
          <span className="user-name" title={user.email}>
            {t("Hola, {name}", { name: displayName })}
          </span>
          <button
            type="button"
            className="btn ghost small"
            onClick={() => void handleLogout()}
            disabled={loggingOut}
            aria-busy={loggingOut}
          >
            {loggingOut ? t("Sortint…") : t("Tanca sessió")}
          </button>
        </div>
      </header>

      {view === "library" ? (
        <main id="main-content" className="layout" tabIndex={-1}>
          <AddGame key="library-add" mode="library" onAdded={handleLibraryAdded} />
          <Library
            items={items}
            platformTotals={platformTotals}
            loading={libraryLoading}
            error={libraryError}
            onDelete={handleDeleteLibrary}
            onUpdated={handleLibraryUpdated}
          />
        </main>
      ) : view === "wishlist" ? (
        <main id="main-content" className="layout" tabIndex={-1}>
          <AddGame key="wishlist-add" mode="wishlist" onAdded={handleWishlistAdded} />
          <Wishlist
            items={wishlist}
            loading={wishlistLoading}
            error={wishlistError}
            onDelete={handleDeleteWishlist}
            onAcquire={handleAcquireWishlist}
            onMove={handleMoveWishlist}
            onUpdated={handleWishlistUpdated}
          />
        </main>
      ) : view === "admin" && user.role === "admin" ? (
        <main id="main-content" className="layout single" tabIndex={-1}>
          <AdminPanel />
        </main>
      ) : (
        <main id="main-content" className="layout single" tabIndex={-1}>
          <SharePanel />
        </main>
      )}

      <footer className="footer">
        <span>{t("SQLite local · LaunchBox offline + IGDB · Cau de codis de barres")}</span>
        <span>{t("Físics, digitals, desitjos i biblioteca pública")}</span>
      </footer>

      {notice ? (
        <div className="toast" role="status" aria-live="polite" aria-atomic="true">
          <span className="toast-icon" aria-hidden="true">
            ✓
          </span>
          <span className="toast-message">{notice}</span>
          <button
            type="button"
            className="icon-btn toast-close"
            onClick={() => setNotice(null)}
            aria-label={t("Tancar la notificació")}
            title={t("Tancar la notificació")}
          >
            ✕
          </button>
        </div>
      ) : null}
    </div>
  );
}
