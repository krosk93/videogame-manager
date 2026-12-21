import { useCallback, useEffect, useState } from "react";
import { api, type User } from "./api";
import {
  guardRoute,
  parseAppRoute,
  routePath,
  safeReturnDestination,
  type AppRoute,
} from "./routes";
import { LanguageSwitcher, useI18n } from "./i18n";
import { AuthScreen } from "./components/AuthScreen";
import { Dashboard } from "./components/Dashboard";
import { PublicLibrary } from "./components/PublicLibrary";
import { LogoMark } from "./components/Logo";

function readCurrentRoute(): AppRoute {
  if (typeof window === "undefined") return { name: "home", path: "/" };
  const parsed = parseAppRoute(window.location.pathname, window.location.search);
  if (parsed) return parsed;
  window.history.replaceState(null, "", "/");
  return { name: "home", path: "/" };
}

function readRouteFromUrl(to: string): AppRoute | null {
  const base = typeof window !== "undefined" ? window.location.origin : "http://localhost";
  try {
    const url = new URL(to, base);
    return parseAppRoute(url.pathname, url.search);
  } catch {
    return null;
  }
}

export default function App() {
  const { t } = useI18n();
  const [route, setRoute] = useState<AppRoute>(() => readCurrentRoute());
  const [user, setUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(true);

  const navigate = useCallback((to: string, options: { replace?: boolean } = {}) => {
    const parsed = readRouteFromUrl(to);
    if (!parsed) {
      window.history.replaceState(null, "", "/");
      setRoute({ name: "home", path: "/" });
      return;
    }
    const nextPath = routePath(parsed);
    const currentUrl = `${window.location.pathname}${window.location.search}`;
    if (currentUrl === nextPath) {
      setRoute(parsed);
      return;
    }
    if (options.replace) window.history.replaceState(null, "", nextPath);
    else window.history.pushState(null, "", nextPath);
    setRoute(parsed);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const parsed = parseAppRoute(window.location.pathname, window.location.search);
      if (!parsed) {
        window.history.replaceState(null, "", "/");
        setRoute({ name: "home", path: "/" });
        return;
      }
      setRoute(parsed);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    if (route.name === "public") {
      setBooting(false);
      return;
    }
    let cancelled = false;

    async function boot() {
      try {
        const res = await api.me();
        if (!cancelled) setUser(res.user);
      } catch {
        if (!cancelled) setUser(null);
      } finally {
        if (!cancelled) setBooting(false);
      }
    }

    void boot();

    const onUnauthorized = () => setUser(null);
    window.addEventListener("vgm:unauthorized", onUnauthorized);
    return () => {
      cancelled = true;
      window.removeEventListener("vgm:unauthorized", onUnauthorized);
    };
    // Boot once for the initial non-public entrypoint.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const decision =
    route.name === "public" || booting ? null : guardRoute(route, user);

  useEffect(() => {
    if (!decision || decision.kind !== "redirect") return;
    const current = routePath(route);
    if (current === decision.to) return;
    navigate(decision.to, { replace: true });
  }, [decision, route, navigate]);

  if (route.name === "public") {
    return <PublicLibrary slug={route.slug} />;
  }

  if (booting) {
    return (
      <main className="boot" role="status" aria-live="polite">
        <LanguageSwitcher />
        <div className="boot-logo">
          <LogoMark size={52} />
        </div>
        <span className="spinner" aria-hidden="true" />
        <span>{t("Carregant la biblioteca…")}</span>
      </main>
    );
  }

  function handleAuthenticated(authenticatedUser: User) {
    setUser(authenticatedUser);
    if (route.name === "register") {
      const destination = safeReturnDestination("/") ?? "/";
      navigate(destination, { replace: true });
    }
  }

  if (!decision || decision.kind === "redirect") {
    return (
      <main className="boot" role="status" aria-live="polite">
        <LanguageSwitcher />
        <div className="boot-logo">
          <LogoMark size={52} />
        </div>
        <span className="spinner" aria-hidden="true" />
        <span>{t("Carregant la biblioteca…")}</span>
      </main>
    );
  }

  if (decision.kind === "auth") {
    return (
      <AuthScreen
        initialRegister={decision.initialRegister}
        initialInviteToken={decision.invite}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  if (route.name === "register") {
    return (
      <AuthScreen
        initialRegister
        initialInviteToken={route.invite}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  if (
    route.name === "home" ||
    route.name === "library" ||
    route.name === "wishlist" ||
    route.name === "share" ||
    route.name === "admin"
  ) {
    if (!user) {
      return (
        <AuthScreen
          initialRegister={false}
          onAuthenticated={(authenticatedUser) => setUser(authenticatedUser)}
        />
      );
    }
    return (
      <Dashboard
        user={user}
        route={route}
        onNavigate={(path) => navigate(path)}
        onLoggedOut={() => setUser(null)}
      />
    );
  }

  return null;
}
