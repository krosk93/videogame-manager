import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  api,
  type LibraryItem,
  type User,
  type WishlistItem,
} from "../api";
import type { AppRoute } from "../routes";
import { readLibraryView } from "../libraryView";
import { useI18n } from "../i18n";
import { AddGameFlow, type AddMode } from "./AddGame";
import { AdminPanel } from "./AdminPanel";
import { HomeSummary } from "./HomeSummary";
import { Library, type LibraryViewState } from "./Library";
import { SharePanel } from "./SharePanel";
import { AppShell } from "./Shell";
import { Toast } from "./ui";
import { Wishlist } from "./Wishlist";

interface Props {
  user: User;
  route: Extract<AppRoute, { name: "home" | "library" | "wishlist" | "share" | "admin" }>;
  onNavigate: (path: string) => void;
  onLoggedOut: () => void;
}

interface Notice {
  message: string;
  tone: "success" | "error";
}

const ROUTE_PATHS: Record<Props["route"]["name"], string> = {
  home: "/",
  library: "/library",
  wishlist: "/wishlist",
  share: "/share",
  admin: "/admin",
};

function defaultLibraryState(): LibraryViewState {
  return {
    query: "",
    platform: "all",
    ownership: "all",
    sortBy: "name",
    sortDirection: "asc",
    view: readLibraryView(),
  };
}

export function Dashboard({ user, route, onNavigate, onLoggedOut }: Props) {
  const { t } = useI18n();
  const activePath = ROUTE_PATHS[route.name];
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [platformTotals, setPlatformTotals] = useState<Record<string, number>>({});
  const [wishlist, setWishlist] = useState<WishlistItem[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [wishlistLoading, setWishlistLoading] = useState(true);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [wishlistError, setWishlistError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [libraryState, setLibraryState] = useState<LibraryViewState>(defaultLibraryState);
  const [wishlistPlatform, setWishlistPlatform] = useState("all");
  const [addFlow, setAddFlow] = useState<{ mode: AddMode } | null>(null);
  const libraryRequest = useRef(0);
  const wishlistRequest = useRef(0);
  const previousPath = useRef(activePath);

  async function loadLibrary() {
    const requestId = ++libraryRequest.current;
    setLibraryLoading(true);
    try {
      const res = await api.listLibrary();
      if (requestId !== libraryRequest.current) return;
      setItems(res.items);
      setPlatformTotals(res.platformTotals ?? {});
      setLibraryError(null);
    } catch (err) {
      if (requestId !== libraryRequest.current) return;
      setLibraryError(
        err instanceof Error ? err.message : t("No s'ha pogut carregar la biblioteca"),
      );
    } finally {
      if (requestId === libraryRequest.current) setLibraryLoading(false);
    }
  }

  async function loadWishlist() {
    const requestId = ++wishlistRequest.current;
    setWishlistLoading(true);
    try {
      const res = await api.listWishlist();
      if (requestId !== wishlistRequest.current) return;
      setWishlist(res.items);
      setWishlistError(null);
    } catch (err) {
      if (requestId !== wishlistRequest.current) return;
      setWishlistError(
        err instanceof Error ? err.message : t("No s'ha pogut carregar la llista de desitjos"),
      );
    } finally {
      if (requestId === wishlistRequest.current) setWishlistLoading(false);
    }
  }

  useEffect(() => {
    void loadLibrary();
    void loadWishlist();
    return () => {
      libraryRequest.current += 1;
      wishlistRequest.current += 1;
    };
    // Initial load only; retries call loadLibrary/loadWishlist explicitly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (previousPath.current === activePath) return;
    previousPath.current = activePath;
    window.scrollTo({ top: 0, left: 0 });
    const heading = document.querySelector<HTMLElement>("#main-content h1");
    heading?.focus({ preventScroll: true });
  }, [activePath]);

  function notify(message: string, tone: Notice["tone"] = "success") {
    setNotice({ message, tone });
  }

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await api.logout();
    } catch {
      // Session cookies are cleared even if the request fails.
    } finally {
      setLoggingOut(false);
      onLoggedOut();
    }
  }

  function openAdd(mode?: AddMode) {
    setAddFlow({ mode: mode ?? (route.name === "wishlist" ? "wishlist" : "library") });
  }

  function handleGameAdded(mode: AddMode, item: LibraryItem | WishlistItem) {
    if (mode === "wishlist") {
      setWishlist((previous) => [item as WishlistItem, ...previous]);
      setWishlistError(null);
      notify(t("«{name}» apuntat als desitjos. +1!", { name: item.game.name }));
    } else {
      setItems((previous) => [item as LibraryItem, ...previous]);
      setLibraryError(null);
      notify(t("«{name}» ja és a la prestatgeria. +1!", { name: item.game.name }));
    }
  }

  async function handleDeleteLibrary(id: string) {
    await api.deleteItem(id);
    setItems((previous) => previous.filter((item) => item.id !== id));
    notify(t("El joc s'ha eliminat de la biblioteca."));
  }

  function handleLibraryUpdated(item: LibraryItem) {
    setItems((previous) => previous.map((existing) => (existing.id === item.id ? item : existing)));
    setLibraryError(null);
    notify(t("Els canvis s'han desat."));
  }

  function handleWishlistUpdated(item: WishlistItem) {
    setWishlist((previous) =>
      previous.map((existing) => (existing.id === item.id ? item : existing)),
    );
    setWishlistError(null);
    notify(t("Els canvis s'han desat."));
  }

  async function handleDeleteWishlist(id: string) {
    await api.deleteWishlistItem(id);
    setWishlist((previous) => previous.filter((item) => item.id !== id));
    notify(t("El joc s'ha tret de la llista de desitjos."));
  }

  async function handleAcquireWishlist(id: string) {
    const res = await api.acquireWishlistItem(id);
    setWishlist((previous) => previous.filter((item) => item.id !== id));
    setItems((previous) => [res.item, ...previous]);
    setLibraryError(null);
    notify(t("«{name}» ja és a la prestatgeria. +1!", { name: res.item.game.name }));
  }

  async function handleMoveWishlist(id: string, platform: string) {
    const res = await api.updateWishlistItem(id, { platform });
    setWishlist((previous) => previous.map((item) => (item.id === id ? res.item : item)));
    notify(t("La plataforma s'ha actualitzat."));
  }

  let content: ReactNode = null;
  if (route.name === "home") {
    content = (
      <HomeSummary
        user={user}
        items={items}
        wishlist={wishlist}
        libraryLoading={libraryLoading}
        wishlistLoading={wishlistLoading}
        libraryError={libraryError}
        wishlistError={wishlistError}
        onOpenAdd={() => openAdd()}
        onNavigate={onNavigate}
        onRetryLibrary={() => void loadLibrary()}
        onRetryWishlist={() => void loadWishlist()}
      />
    );
  } else if (route.name === "library") {
    content = (
      <Library
        items={items}
        platformTotals={platformTotals}
        loading={libraryLoading}
        error={libraryError}
        state={libraryState}
        onStateChange={setLibraryState}
        onDelete={handleDeleteLibrary}
        onUpdated={handleLibraryUpdated}
        onOpenAdd={() => openAdd("library")}
        onRetry={() => void loadLibrary()}
      />
    );
  } else if (route.name === "wishlist") {
    content = (
      <Wishlist
        items={wishlist}
        loading={wishlistLoading}
        error={wishlistError}
        platformFilter={wishlistPlatform}
        onPlatformFilterChange={setWishlistPlatform}
        onDelete={handleDeleteWishlist}
        onAcquire={handleAcquireWishlist}
        onMove={handleMoveWishlist}
        onUpdated={handleWishlistUpdated}
        onOpenAdd={() => openAdd("wishlist")}
        onRetry={() => void loadWishlist()}
      />
    );
  } else if (route.name === "admin") {
    content = user.role === "admin" ? <AdminPanel /> : null;
  } else {
    content = <SharePanel />;
  }

  return (
    <AppShell
      user={user}
      activePath={activePath}
      onNavigate={onNavigate}
      onOpenAdd={() => openAdd()}
      onLogout={() => void handleLogout()}
      loggingOut={loggingOut}
    >
      {content}
      {addFlow ? (
        <AddGameFlow
          key={addFlow.mode}
          mode={addFlow.mode}
          onClose={() => setAddFlow(null)}
          onAdded={(item) => handleGameAdded(addFlow.mode, item)}
        />
      ) : null}
      {notice ? (
        <Toast
          message={notice.message}
          tone={notice.tone}
          onClose={() => setNotice(null)}
        />
      ) : null}
    </AppShell>
  );
}
