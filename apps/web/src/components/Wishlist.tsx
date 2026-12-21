import { useMemo, useState } from "react";
import type { WishlistItem } from "../api";
import { useI18n } from "../i18n";
import { EditItemModal } from "./EditItemModal";
import { WishlistGameCard } from "./GameCards";
import { IconHeart, IconPlus } from "./Icons";
import { ChipFilter, ConfirmDialog, EmptyState, ErrorState, PageHeader, SkeletonCard } from "./ui";

interface Props {
  items: WishlistItem[];
  loading: boolean;
  error?: string | null;
  platformFilter: string;
  onPlatformFilterChange: (platform: string) => void;
  onDelete: (id: string) => Promise<void>;
  onAcquire: (id: string) => Promise<void>;
  onMove: (id: string, platform: string) => Promise<void>;
  onUpdated: (item: WishlistItem) => void;
  onOpenAdd: () => void;
  onRetry: () => void;
}

export function Wishlist({
  items,
  loading,
  error,
  platformFilter,
  onPlatformFilterChange,
  onDelete,
  onAcquire,
  onMove,
  onUpdated,
  onOpenAdd,
  onRetry,
}: Props) {
  const { t, language } = useI18n();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [editing, setEditing] = useState<WishlistItem | null>(null);
  const [pendingDelete, setPendingDelete] = useState<WishlistItem | null>(null);

  const platformCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) counts.set(item.platform, (counts.get(item.platform) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], language));
  }, [items, language]);

  const activeFilter =
    platformFilter !== "all" && platformCounts.some(([platform]) => platform === platformFilter)
      ? platformFilter
      : "all";

  const groups = useMemo(() => {
    const map = new Map<string, WishlistItem[]>();
    for (const item of items) {
      if (activeFilter !== "all" && item.platform !== activeFilter) continue;
      const bucket = map.get(item.platform);
      if (bucket) bucket.push(item);
      else map.set(item.platform, [item]);
    }
    return [...map.entries()]
      .map(([platform, groupItems]) => ({ platform, items: groupItems }))
      .sort((a, b) => a.platform.localeCompare(b.platform, language));
  }, [items, activeFilter, language]);

  async function run(id: string, action: () => Promise<void>) {
    if (busyId) return;
    setBusyId(id);
    setActionError(null);
    try {
      await action();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : t("No s'ha pogut completar l'acció"),
      );
    } finally {
      setBusyId(null);
    }
  }

  async function confirmDelete() {
    if (!pendingDelete || busyId) return;
    const target = pendingDelete;
    await run(target.id, async () => {
      await onDelete(target.id);
      setPendingDelete(null);
    });
  }

  const initialLoading = loading && items.length === 0;

  return (
    <section
      className="page-section wishlist-panel"
      aria-labelledby="wishlist-title"
      aria-busy={loading || busyId !== null}
    >
      <PageHeader
        eyebrow={t("Desitjos")}
        title={t("Llista de desitjos")}
        titleId="wishlist-title"
        description={t("Reserva els pròxims jocs i mou-los a la biblioteca quan els tinguis.")}
      />

      {items.length > 0 ? (
        <div className="summary-strip" aria-label={t("Resum de la llista de desitjos")}>
          <div className="stat">
            <span className="stat-value">{items.length}</span>
            <span className="stat-label">{t("jocs")}</span>
          </div>
          <div className="stat">
            <span className="stat-value">{platformCounts.length}</span>
            <span className="stat-label">{t("plataformes")}</span>
          </div>
        </div>
      ) : null}

      {items.length > 0 ? (
        <div className="chip-row" role="group" aria-label={t("Filtrar per plataforma")}>
          <ChipFilter
            active={activeFilter === "all"}
            count={items.length}
            onClick={() => onPlatformFilterChange("all")}
          >
            {t("Totes")}
          </ChipFilter>
          {platformCounts.map(([platform, count]) => (
            <ChipFilter
              key={platform}
              active={activeFilter === platform}
              count={count}
              onClick={() => onPlatformFilterChange(platform)}
            >
              {t(platform)}
            </ChipFilter>
          ))}
        </div>
      ) : null}

      {error && items.length === 0 && !loading ? (
        <ErrorState
          title={t("No s'ha pogut carregar la llista de desitjos")}
          message={error}
          retryLabel={t("Reintenta")}
          onRetry={onRetry}
        />
      ) : null}

      {error && items.length > 0 ? (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <button type="button" className="btn btn-ghost btn-small" onClick={onRetry}>
            {t("Reintenta")}
          </button>
        </div>
      ) : null}
      {actionError ? (
        <div className="error-banner" role="alert">
          {actionError}
        </div>
      ) : null}

      {initialLoading ? (
        <div className="items-grid" aria-hidden="true">
          {Array.from({ length: 4 }).map((_, index) => (
            <SkeletonCard key={index} />
          ))}
        </div>
      ) : error && items.length === 0 ? null : items.length === 0 ? (
        <EmptyState
          icon={<IconHeart size={32} />}
          title={t("Cap joc a la llista de desitjos")}
          text={t(
            "Cerca els jocs que encara no tens pel codi o pel nom. Els organitzarem per plataforma i podràs moure'ls a la biblioteca quan els aconsegueixis.",
          )}
          action={
            <button type="button" className="btn btn-primary" onClick={onOpenAdd}>
              <IconPlus size={16} />
              {t("Afegir a desitjos")}
            </button>
          }
        />
      ) : (
        <div className="wishlist-groups">
          {groups.map((group) => (
            <section key={group.platform} className="wishlist-group">
              <div className="wishlist-group-head">
                <h2 className="wishlist-group-title">{t(group.platform)}</h2>
                <span className="badge">
                  {t(group.items.length === 1 ? "{count} joc" : "{count} jocs", {
                    count: group.items.length,
                  })}
                </span>
              </div>
              <div className="items-grid" role="list">
                {group.items.map((item) => {
                  const busy = busyId === item.id;
                  return (
                    <WishlistGameCard
                      key={item.id}
                      item={item}
                      busy={busy}
                      actionsDisabled={busyId !== null}
                      onEdit={() => setEditing(item)}
                      onDelete={() => setPendingDelete(item)}
                      onAcquire={() => void run(item.id, () => onAcquire(item.id))}
                      onMove={(platform) =>
                        void run(item.id, () => onMove(item.id, platform))
                      }
                    />
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {editing ? (
        <EditItemModal
          key={editing.id}
          mode="wishlist"
          item={editing}
          onClose={() => setEditing(null)}
          onSaved={(updated) => {
            onUpdated(updated as WishlistItem);
            setEditing(null);
          }}
        />
      ) : null}

      {pendingDelete ? (
        <ConfirmDialog
          title={t("Treure dels desitjos")}
          message={t(
            "Treure «{name}» de la llista de desitjos? Aquesta acció no es pot desfer.",
            { name: pendingDelete.game.name },
          )}
          confirmLabel={t("Treure")}
          cancelLabel={t("Cancel·lar")}
          busy={busyId === pendingDelete.id}
          error={actionError}
          onConfirm={() => void confirmDelete()}
          onClose={() => {
            if (busyId) return;
            setPendingDelete(null);
            setActionError(null);
          }}
        />
      ) : null}
    </section>
  );
}
