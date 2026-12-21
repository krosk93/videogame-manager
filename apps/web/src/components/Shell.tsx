import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type MouseEvent,
} from "react";
import type { User } from "../api";
import { LanguageSwitcher, useI18n } from "../i18n";
import {
  IconChevronDown,
  IconHeart,
  IconHome,
  IconLibrary,
  IconLogout,
  IconPlus,
  IconShare,
  IconShield,
  IconUser,
} from "./Icons";
import { LogoMark } from "./Logo";

interface AppShellProps {
  user: User;
  activePath: string;
  onNavigate: (path: string) => void;
  onOpenAdd: () => void;
  onLogout: () => void;
  loggingOut: boolean;
  children: ReactNode;
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => {
    if (typeof window === "undefined" || !window.matchMedia) return true;
    return window.matchMedia(query).matches;
  });
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return matches;
}

function shouldHandleInternalClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

interface NavItem {
  path: string;
  label: string;
  icon: ReactNode;
}

function navItems(isAdmin: boolean, t: (key: string) => string): NavItem[] {
  return [
    { path: "/", label: t("Inici"), icon: <IconHome size={18} /> },
    { path: "/library", label: t("Biblioteca"), icon: <IconLibrary size={18} /> },
    { path: "/wishlist", label: t("Desitjos"), icon: <IconHeart size={18} /> },
    { path: "/share", label: t("Compartir"), icon: <IconShare size={18} /> },
    ...(isAdmin
      ? [{ path: "/admin", label: t("Admin"), icon: <IconShield size={18} /> }]
      : []),
  ];
}

function NavLink({
  item,
  activePath,
  onNavigate,
  className,
}: {
  item: NavItem;
  activePath: string;
  onNavigate: (path: string) => void;
  className: string;
}) {
  const active = activePath === item.path;
  return (
    <a
      href={item.path}
      className={`${className} ${active ? "is-active" : ""}`.trim()}
      aria-current={active ? "page" : undefined}
      onClick={(event) => {
        if (!shouldHandleInternalClick(event)) return;
        event.preventDefault();
        onNavigate(item.path);
      }}
    >
      {item.icon}
      <span>{item.label}</span>
    </a>
  );
}

function UserMenu({
  user,
  isMobile,
  activePath,
  onNavigate,
  onLogout,
  loggingOut,
}: {
  user: User;
  isMobile: boolean;
  activePath: string;
  onNavigate: (path: string) => void;
  onLogout: () => void;
  loggingOut: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const displayName = user.name || user.email.split("@")[0] || t("Jugador");
  const initial = displayName.charAt(0).toUpperCase();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (
        containerRef.current &&
        event.target instanceof Node &&
        !containerRef.current.contains(event.target)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="user-menu" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        className="user-menu-trigger"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={t("Menú d'usuari de {name}", { name: displayName })}
        onClick={() => setOpen((previous) => !previous)}
      >
        <span className="user-avatar" aria-hidden="true">
          {initial}
        </span>
        <span className="user-menu-name">{displayName}</span>
        <IconChevronDown size={14} />
      </button>
      {open ? (
        <div
          id={panelId}
          className="user-menu-panel"
          role="group"
          aria-label={t("Menú d'usuari")}
        >
          <div className="user-menu-head">
            <span className="user-avatar user-avatar--large" aria-hidden="true">
              {initial}
            </span>
            <div>
              <strong>{displayName}</strong>
              <small>{user.email}</small>
            </div>
          </div>
          <div className="user-menu-field">
            <LanguageSwitcher />
          </div>
          {isMobile && user.role === "admin" ? (
            <a
              href="/admin"
              className="user-menu-item"
              aria-current={activePath === "/admin" ? "page" : undefined}
              onClick={(event) => {
                if (!shouldHandleInternalClick(event)) return;
                event.preventDefault();
                setOpen(false);
                onNavigate("/admin");
              }}
            >
              <IconShield size={16} />
              {t("Admin")}
            </a>
          ) : null}
          <button
            type="button"
            className="user-menu-item user-menu-item--logout"
            onClick={() => {
              setOpen(false);
              onLogout();
            }}
            disabled={loggingOut}
            aria-busy={loggingOut || undefined}
          >
            <IconLogout size={16} />
            {loggingOut ? t("Sortint…") : t("Tanca sessió")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function AppShell({
  user,
  activePath,
  onNavigate,
  onOpenAdd,
  onLogout,
  loggingOut,
  children,
}: AppShellProps) {
  const { t } = useI18n();
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const items = navItems(user.role === "admin", t);
  const mobilePrimary = items.filter((item) => item.path !== "/admin");

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        {t("Salta al contingut principal")}
      </a>
      <header className="app-hud">
        <div className="app-hud-inner">
          <a
            className="brand"
            href="/"
            onClick={(event) => {
              if (!shouldHandleInternalClick(event)) return;
              event.preventDefault();
              onNavigate("/");
            }}
          >
            <LogoMark size={34} />
            <span className="brand-copy">
              <span className="brand-title">GameShelf</span>
              <span className="brand-subtitle">{t("Prestatgeria arcade")}</span>
            </span>
          </a>

          {isDesktop ? (
            <nav className="hud-nav" aria-label={t("Seccions")}>
              {items.map((item) => (
                <NavLink
                  key={item.path}
                  item={item}
                  activePath={activePath}
                  onNavigate={onNavigate}
                  className="hud-link"
                />
              ))}
            </nav>
          ) : null}

          <div className="hud-actions">
            {isDesktop ? (
              <button type="button" className="btn btn-primary hud-cta" onClick={onOpenAdd}>
                <IconPlus size={16} />
                {t("Afegir joc")}
              </button>
            ) : null}
            <UserMenu
              user={user}
              isMobile={!isDesktop}
              activePath={activePath}
              onNavigate={onNavigate}
              onLogout={onLogout}
              loggingOut={loggingOut}
            />
          </div>
        </div>
      </header>

      <main id="main-content" className="app-main" tabIndex={-1}>
        {children}
      </main>

      {!isDesktop ? (
        <nav className="mobile-dock" aria-label={t("Navegació principal")}>
          {mobilePrimary.slice(0, 2).map((item) => (
            <NavLink
              key={item.path}
              item={item}
              activePath={activePath}
              onNavigate={onNavigate}
              className="dock-item"
            />
          ))}
          <button
            type="button"
            className="dock-cta"
            onClick={onOpenAdd}
            aria-label={t("Afegir un joc")}
          >
            <IconPlus size={22} />
            <span>{t("Afegir")}</span>
          </button>
          {mobilePrimary.slice(2).map((item) => (
            <NavLink
              key={item.path}
              item={item}
              activePath={activePath}
              onNavigate={onNavigate}
              className="dock-item"
            />
          ))}
        </nav>
      ) : null}

      <footer className="app-footer">
        <span>{t("SQLite local · LaunchBox offline + IGDB · Cau de codis de barres")}</span>
        <span>{t("Físics, digitals, desitjos i biblioteca pública")}</span>
      </footer>
    </div>
  );
}
