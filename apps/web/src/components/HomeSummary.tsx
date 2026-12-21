import { useMemo, type ReactNode } from "react";
import type { LibraryItem, User, WishlistItem } from "../api";
import { summarizeHome } from "../homeSummary";
import { useI18n } from "../i18n";
import {
  IconGamepad,
  IconHeart,
  IconLibrary,
  IconPlus,
  IconShare,
  IconShield,
} from "./Icons";
import { ErrorState, PageHeader } from "./ui";
import { ValuationCard } from "./ValuationCard";

interface Props {
  user: User;
  items: LibraryItem[];
  wishlist: WishlistItem[];
  libraryLoading: boolean;
  wishlistLoading: boolean;
  libraryError: string | null;
  wishlistError: string | null;
  onOpenAdd: () => void;
  onNavigate: (path: string) => void;
  onRetryLibrary: () => void;
  onRetryWishlist: () => void;
}

function NavLink({
  href,
  onNavigate,
  className = "btn btn-secondary",
  children,
}: {
  href: string;
  onNavigate: (path: string) => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      className={className}
      onClick={(event) => {
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        ) {
          return;
        }
        event.preventDefault();
        onNavigate(href);
      }}
    >
      {children}
    </a>
  );
}

export function HomeSummary({
  user,
  items,
  wishlist,
  libraryLoading,
  wishlistLoading,
  libraryError,
  wishlistError,
  onOpenAdd,
  onNavigate,
  onRetryLibrary,
  onRetryWishlist,
}: Props) {
  const { t } = useI18n();
  const summary = useMemo(() => summarizeHome(items, wishlist, 3), [items, wishlist]);
  const valuationKey = useMemo(() => items.map((item) => item.id).join("|"), [items]);
  const isEmpty = !libraryLoading && !libraryError && items.length === 0;

  const accessLinks = [
    {
      href: "/library",
      title: t("Biblioteca"),
      description: t("Cerca, filtra i edita tots els jocs de la col·lecció."),
      icon: <IconLibrary size={20} />,
    },
    {
      href: "/wishlist",
      title: t("Desitjos"),
      description: t("Reserva els pròxims jocs i passa'ls a la biblioteca quan els tinguis."),
      icon: <IconHeart size={20} />,
    },
    {
      href: "/share",
      title: t("Compartir"),
      description: t("Activa la biblioteca pública i tria la seva adreça."),
      icon: <IconShare size={20} />,
    },
    ...(user.role === "admin"
      ? [
          {
            href: "/admin",
            title: t("Admin"),
            description: t("Registre, invitacions, preus CSV i revisió de coincidències."),
            icon: <IconShield size={20} />,
          },
        ]
      : []),
  ];

  return (
    <section className="page-section home-section" aria-labelledby="home-title">
      <PageHeader
        eyebrow={t("Inici")}
        title={t("La teva col·lecció")}
        titleId="home-title"
        description={t("Un cop d'ull ràpid a la prestatgeria, la valoració i els desitjos.")}
      />

      <div className="home-grid">
        <section className="home-card home-card--collection" aria-label={t("Resum de la col·lecció")}>
          {libraryLoading && items.length === 0 ? (
            <div className="home-skeleton" aria-hidden="true">
              <div className="skeleton skeleton-line" />
              <div className="skeleton skeleton-line short" />
              <div className="skeleton skeleton-line" />
            </div>
          ) : libraryError && items.length === 0 ? (
            <ErrorState
              title={t("No s'ha pogut carregar la biblioteca")}
              message={
                t(
                  "No s'ha pogut carregar la biblioteca. Torna-ho a provar; la partida no s'ha perdut.",
                ) + (libraryError ? ` (${libraryError})` : "")
              }
              retryLabel={t("Reintenta")}
              onRetry={onRetryLibrary}
            />
          ) : isEmpty ? (
            <div className="home-welcome">
              <div className="empty-icon">
                <IconGamepad size={34} />
              </div>
              <h2 className="home-card-title">{t("La prestatgeria encara està buida")}</h2>
              <p className="home-card-text">
                {t("Insereix la primera moneda: afegeix un joc o escaneja'n el codi.")}
              </p>
              <button type="button" className="btn btn-primary" onClick={onOpenAdd}>
                <IconPlus size={16} />
                {t("Afegir un joc")}
              </button>
            </div>
          ) : (
            <>
              <div className="home-card-head">
                <div>
                  <p className="page-eyebrow">{t("Col·lecció")}</p>
                  <h2 className="home-card-title">{t("Resum de la col·lecció")}</h2>
                </div>
                <NavLink href="/library" onNavigate={onNavigate} className="btn btn-ghost btn-small">
                  {t("Obrir biblioteca")}
                </NavLink>
              </div>
              {libraryError ? (
                <div className="error-banner" role="alert">
                  <span>{libraryError}</span>
                  <button type="button" className="btn btn-ghost btn-small" onClick={onRetryLibrary}>
                    {t("Reintenta")}
                  </button>
                </div>
              ) : null}
              <div className="stats-grid">
                <div className="stat-card">
                  <span className="stat-value">{summary.totalItems}</span>
                  <span className="stat-label">{t("jocs")}</span>
                </div>
                <div className="stat-card">
                  <span className="stat-value">{summary.uniqueTitles}</span>
                  <span className="stat-label">{t("títols")}</span>
                </div>
                <div className="stat-card">
                  <span className="stat-value">{summary.physical}</span>
                  <span className="stat-label">{t("físics")}</span>
                </div>
                <div className="stat-card">
                  <span className="stat-value">{summary.digital}</span>
                  <span className="stat-label">{t("digitals")}</span>
                </div>
              </div>
            </>
          )}
        </section>

        {!isEmpty && items.length > 0 ? (
          <div className="home-card home-card--valuation">
            <ValuationCard mode="library" refreshKey={valuationKey} />
          </div>
        ) : null}

        <section className="home-card home-card--wishlist" aria-label={t("Resum de desitjos")}>
          <div className="home-card-head">
            <div>
              <p className="page-eyebrow">{t("Desitjos")}</p>
              <h2 className="home-card-title">{t("Llista de desitjos")}</h2>
            </div>
            <NavLink href="/wishlist" onNavigate={onNavigate} className="btn btn-ghost btn-small">
              {t("Veure desitjos")}
            </NavLink>
          </div>
          {wishlistError ? (
            <div className="error-banner" role="alert">
              <span>
                {t("No s'ha pogut carregar la llista de desitjos")}: {wishlistError}
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={onRetryWishlist}
              >
                {t("Reintenta")}
              </button>
            </div>
          ) : null}
          {wishlistLoading && wishlist.length === 0 ? (
            <div className="home-skeleton" aria-hidden="true">
              <div className="skeleton skeleton-line" />
              <div className="skeleton skeleton-line short" />
            </div>
          ) : wishlist.length > 0 || !wishlistError ? (
            <>
              <p className="wishlist-count">
                <strong>{summary.wishlistCount}</strong>{" "}
                {summary.wishlistCount === 1 ? t("joc pendent") : t("jocs pendents")}
              </p>
              {summary.wishlistPreview.length > 0 ? (
                <ul className="wishlist-preview">
                  {summary.wishlistPreview.map((entry) => (
                    <li key={entry.id}>
                      <span>{entry.name}</span>
                      <span className="badge badge--muted">{t(entry.platform)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="hint">{t("Encara no tens cap joc als desitjos.")}</p>
              )}
            </>
          ) : null}
        </section>

        <section className="home-access" aria-label={t("Accessos ràpids")}>
          {accessLinks.map((link) => (
            <NavLink
              key={link.href}
              href={link.href}
              onNavigate={onNavigate}
              className="access-card"
            >
              <span className="access-card-icon">{link.icon}</span>
              <span className="access-card-title">{link.title}</span>
              <span className="access-card-text">{link.description}</span>
            </NavLink>
          ))}
        </section>
      </div>
    </section>
  );
}
