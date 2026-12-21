import { useEffect, useState } from "react";
import { api, type User } from "./api";
import { LanguageSwitcher, useI18n } from "./i18n";
import { AuthScreen } from "./components/AuthScreen";
import { Dashboard } from "./components/Dashboard";
import { PublicLibrary } from "./components/PublicLibrary";
import { LogoMark } from "./components/Logo";

function readPublicSlug(): string | null {
  if (typeof window === "undefined") return null;
  const match = window.location.pathname.match(/^\/u\/([^/]+)\/?$/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]!);
  } catch {
    return null;
  }
}

function readRegisterRoute(): { isRegister: boolean; inviteToken: string | null } {
  if (typeof window === "undefined") return { isRegister: false, inviteToken: null };
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  if (path !== "/register") return { isRegister: false, inviteToken: null };
  const token = new URLSearchParams(window.location.search).get("invite");
  return { isRegister: true, inviteToken: token && token.trim() ? token.trim() : null };
}

export default function App() {
  const { t } = useI18n();
  const [publicSlug, setPublicSlug] = useState<string | null>(() => readPublicSlug());
  const [registerRoute] = useState(() => readRegisterRoute());
  const [user, setUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(true);

  useEffect(() => {
    const onPopState = () => setPublicSlug(readPublicSlug());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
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
  }, []);

  if (publicSlug) {
    return <PublicLibrary slug={publicSlug} />;
  }

  if (booting) {
    return (
      <main className="boot" role="status" aria-live="polite">
        <LanguageSwitcher floating />
        <div className="boot-logo">
          <LogoMark size={48} />
        </div>
        <div className="spinner" aria-hidden="true" />
        <span>{t("Carregant la biblioteca…")}</span>
      </main>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        initialRegister={registerRoute.isRegister}
        initialInviteToken={registerRoute.inviteToken}
        onAuthenticated={(authenticatedUser) => setUser(authenticatedUser)}
      />
    );
  }

  return <Dashboard user={user} onLoggedOut={() => setUser(null)} />;
}
