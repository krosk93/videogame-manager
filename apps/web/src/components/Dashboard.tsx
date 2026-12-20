import { useEffect, useState } from "react";
import { api, type LibraryItem, type User, type WishlistItem } from "../api";
import { AddGame } from "./AddGame";
import { Library } from "./Library";
import { LogoMark } from "./Logo";
import { SharePanel } from "./SharePanel";
import { Wishlist } from "./Wishlist";

interface Props {
  user: User;
  onLoggedOut: () => void;
}

type View = "library" | "wishlist" | "share";

export function Dashboard({ user, onLoggedOut }: Props) {
  const [view, setView] = useState<View>("library");
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [platformTotals, setPlatformTotals] = useState<Record<string, number>>({});
  const [wishlist, setWishlist] = useState<WishlistItem[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [wishlistLoading, setWishlistLoading] = useState(true);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [wishlistError, setWishlistError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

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
            err instanceof Error ? err.message : "No s'ha pogut carregar la biblioteca",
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
            err instanceof Error ? err.message : "No s'ha pogut carregar la llista de desitjos",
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
  }

  function handleWishlistAdded(item: LibraryItem | WishlistItem) {
    setWishlist((previous) => [item as WishlistItem, ...previous]);
    setWishlistError(null);
  }

  async function handleDeleteLibrary(id: string) {
    await api.deleteItem(id);
    setItems((previous) => previous.filter((item) => item.id !== id));
  }

  function handleLibraryUpdated(item: LibraryItem) {
    setItems((previous) => previous.map((existing) => (existing.id === item.id ? item : existing)));
    setLibraryError(null);
  }

  function handleWishlistUpdated(item: WishlistItem) {
    setWishlist((previous) =>
      previous.map((existing) => (existing.id === item.id ? item : existing)),
    );
    setWishlistError(null);
  }

  async function handleDeleteWishlist(id: string) {
    await api.deleteWishlistItem(id);
    setWishlist((previous) => previous.filter((item) => item.id !== id));
  }

  async function handleAcquireWishlist(id: string) {
    const res = await api.acquireWishlistItem(id);
    setWishlist((previous) => previous.filter((item) => item.id !== id));
    setItems((previous) => [res.item, ...previous]);
    setLibraryError(null);
  }

  async function handleMoveWishlist(id: string, platform: string) {
    const res = await api.updateWishlistItem(id, { platform });
    setWishlist((previous) =>
      previous.map((item) => (item.id === id ? res.item : item)),
    );
  }

  const displayName = user.name || user.email.split("@")[0] || "Jugador";

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <LogoMark size={34} />
          <div>
            <p className="brand-title">GameShelf</p>
            <p className="brand-subtitle">Biblioteca física i digital</p>
          </div>
        </div>

        <nav className="nav-tabs" aria-label="Seccions">
          <button
            type="button"
            className={`nav-tab ${view === "library" ? "active" : ""}`}
            onClick={() => setView("library")}
            aria-current={view === "library" ? "page" : undefined}
          >
            Biblioteca <span className="nav-count">{items.length}</span>
          </button>
          <button
            type="button"
            className={`nav-tab ${view === "wishlist" ? "active" : ""}`}
            onClick={() => setView("wishlist")}
            aria-current={view === "wishlist" ? "page" : undefined}
          >
            Desitjos <span className="nav-count">{wishlist.length}</span>
          </button>
          <button
            type="button"
            className={`nav-tab ${view === "share" ? "active" : ""}`}
            onClick={() => setView("share")}
            aria-current={view === "share" ? "page" : undefined}
          >
            Compartir
          </button>
        </nav>

        <div className="user-area">
          <span className="user-name" title={user.email}>
            Hola, {displayName}
          </span>
          <button
            type="button"
            className="btn ghost small"
            onClick={() => void handleLogout()}
            disabled={loggingOut}
          >
            {loggingOut ? "Sortint…" : "Tanca sessió"}
          </button>
        </div>
      </header>

      {view === "library" ? (
        <main className="layout">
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
        <main className="layout">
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
      ) : (
        <main className="layout single">
          <SharePanel />
        </main>
      )}

      <footer className="footer">
        <span>SQLite local · LaunchBox offline + IGDB · Cau de codis de barres</span>
        <span>Físics, digitals, desitjos i biblioteca pública</span>
      </footer>
    </div>
  );
}
