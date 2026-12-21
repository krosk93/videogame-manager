import { useMemo, useState } from "react";
import type { LibraryItem } from "../api";
import { useI18n } from "../i18n";
import {
  filterLibraryItems,
  summarizeLibraryItems,
  type OwnershipFilter,
} from "../libraryFilter";
import type { LibrarySortDirection, LibrarySortKey } from "../librarySort";
import { sortLibraryItems } from "../librarySort";
import { writeLibraryView, type LibraryView } from "../libraryView";
import { computePlatformStats } from "../platformStats";
import { EditItemModal } from "./EditItemModal";
import { LibraryGameCard, LibraryGameRow } from "./GameCards";
import {
  IconFilter,
  IconGamepad,
  IconGrid,
  IconList,
  IconPlus,
  IconSearch,
} from "./Icons";
import { LibrarySortControls } from "./LibrarySortControls";
import { PlatformOverview } from "./PlatformOverview";
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  InlineLoading,
  PageHeader,
  SegmentedControl,
  SkeletonCard,
} from "./ui";
import { ValuationCard } from "./ValuationCard";
import { VirtualGrid } from "./VirtualGrid";

export interface LibraryViewState {
  query: string;
  platform: string;
  ownership: OwnershipFilter;
  sortBy: LibrarySortKey;
  sortDirection: LibrarySortDirection;
  view: LibraryView;
}

interface Props {
  items: LibraryItem[];
  platformTotals: Record<string, number>;
  loading: boolean;
  error?: string | null;
  state: LibraryViewState;
  onStateChange: (updater: (previous: LibraryViewState) => LibraryViewState) => void;
  onDelete: (id: string) => Promise<void>;
  onUpdated: (item: LibraryItem) => void;
  onOpenAdd: () => void;
  onRetry: () => void;
}

export function Library({
  items,
  platformTotals,
  loading,
  error,
  state,
  onStateChange,
  onDelete,
  onUpdated,
  onOpenAdd,
  onRetry,
}: Props) {
  const { t } = useI18n();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<LibraryItem | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [editing, setEditing] = useState<LibraryItem | null>(null);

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
    state.platform !== "all" && platformStats.some((stat) => stat.platform === state.platform)
      ? state.platform
      : "all";

  const filtered = useMemo(
    () =>
      filterLibraryItems(items, {
        query: state.query,
        platform: activePlatform,
        ownership: state.ownership,
      }),
    [items, state.query, activePlatform, state.ownership],
  );

  const stats = useMemo(() => summarizeLibraryItems(filtered), [filtered]);

  const visible = useMemo(
    () => sortLibraryItems(filtered, state.sortBy, state.sortDirection),
    [filtered, state.sortBy, state.sortDirection],
  );

  const hasActiveFilters =
    state.query.trim().length > 0 ||
    activePlatform !== "all" ||
    state.ownership !== "all";

  function clearFilters() {
    onStateChange((previous) => ({
      ...previous,
      query: "",
      platform: "all",
      ownership: "all",
    }));
  }

  function changeView(view: LibraryView) {
    onStateChange((previous) => ({ ...previous, view }));
    writeLibraryView(view);
  }

  async function confirmDelete() {
    if (!pendingDelete || deletingId) return;
    setDeletingId(pendingDelete.id);
    setDeleteError(null);
    try {
      await onDelete(pendingDelete.id);
      setPendingDelete(null);
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : t("No s'ha pogut eliminar el joc"),
      );
    } finally {
      setDeletingId(null);
    }
  }

  const initialLoading = loading && items.length === 0;

  return (
    <section
      className="page-section library-panel"
      aria-labelledby="library-title"
      aria-busy={loading || deletingId !== null}
    >
      <PageHeader
        eyebrow={t("Col·lecció")}
        title={t("La meva biblioteca")}
        titleId="library-title"
        description={t("Cerca, filtra i gestiona tots els teus jocs.")}
      />

      {items.length > 0 ? (
        <div className="summary-strip" aria-label={t("Resum de la biblioteca")}>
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
      ) : null}

      {items.length > 0 ? <ValuationCard mode="library" refreshKey={valuationKey} /> : null}

      {items.length > 0 ? (
        <div className="library-toolbar">
          <div className="search-field">
            <IconSearch size={18} className="search-field-icon" />
            <input
              className="input search-field-input"
              type="search"
              placeholder={t("Filtrar per títol, plataforma, regió, notes o codi…")}
              value={state.query}
              onChange={(event) =>
                onStateChange((previous) => ({ ...previous, query: event.target.value }))
              }
              aria-label={t("Filtrar biblioteca")}
            />
          </div>
          <LibrarySortControls
            idPrefix="library"
            sortBy={state.sortBy}
            direction={state.sortDirection}
            onSortByChange={(sortBy) =>
              onStateChange((previous) => ({ ...previous, sortBy }))
            }
            onDirectionToggle={() =>
              onStateChange((previous) => ({
                ...previous,
                sortDirection: previous.sortDirection === "asc" ? "desc" : "asc",
              }))
            }
          />
          <div className="toolbar-secondary">
            <div className="filter-group">
              <span className="label">{t("Propietat")}</span>
              <SegmentedControl
                ariaLabel={t("Filtrar per propietat")}
                value={state.ownership}
                onChange={(ownership) =>
                  onStateChange((previous) => ({ ...previous, ownership }))
                }
                options={[
                  { value: "all", label: t("Tots") },
                  { value: "physical", label: t("Físic") },
                  { value: "digital", label: t("Digital") },
                ]}
              />
            </div>
            <div className="filter-group">
              <span className="label">{t("Vista")}</span>
              <SegmentedControl
                ariaLabel={t("Mode de visualització")}
                value={state.view}
                onChange={changeView}
                options={[
                  {
                    value: "grid",
                    label: t("Graella"),
                    icon: <IconGrid size={16} />,
                  },
                  {
                    value: "list",
                    label: t("Llista"),
                    icon: <IconList size={16} />,
                  },
                ]}
              />
            </div>
            {hasActiveFilters ? (
              <button type="button" className="btn btn-ghost btn-small clear-filters" onClick={clearFilters}>
                <IconFilter size={15} />
                {t("Neteja els filtres")}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {items.length > 0 ? (
        <PlatformOverview
          stats={platformStats}
          active={activePlatform}
          totalItems={items.length}
          onSelect={(platform) =>
            onStateChange((previous) => ({ ...previous, platform }))
          }
        />
      ) : null}

      {error && items.length === 0 && !loading ? (
        <ErrorState
          title={t("No s'ha pogut carregar la biblioteca")}
          message={
            error ||
            t("No s'ha pogut carregar la biblioteca. Torna-ho a provar; la partida no s'ha perdut.")
          }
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

      {initialLoading ? (
        <>
          <InlineLoading label={t("Carregant la teva col·lecció…")} />
          <div className="items-grid" aria-hidden="true">
            {Array.from({ length: 6 }).map((_, index) => (
              <SkeletonCard key={index} />
            ))}
          </div>
        </>
      ) : error && items.length === 0 ? null : items.length === 0 ? (
        <EmptyState
          icon={<IconGamepad size={34} />}
          title={t("La prestatgeria encara està buida")}
          text={t("Insereix la primera moneda: afegeix un joc o escaneja'n el codi.")}
          action={
            <button type="button" className="btn btn-primary" onClick={onOpenAdd}>
              <IconPlus size={16} />
              {t("Afegir un joc")}
            </button>
          }
        />
      ) : visible.length === 0 ? (
        <EmptyState
          icon={<IconSearch size={30} />}
          title={t("Cap coincidència")}
          text={t("Els filtres actuals no retornen cap joc. Neteja'ls per tornar a veure la col·lecció.")}
          action={
            <button type="button" className="btn btn-secondary" onClick={clearFilters}>
              {t("Neteja els filtres")}
            </button>
          }
        />
      ) : (
        <VirtualGrid
          items={visible}
          getKey={(item) => item.id}
          className={state.view === "list" ? "game-list" : "items-grid"}
          layout={state.view}
          minColumnWidth={210}
          gap={state.view === "list" ? 8 : 16}
          estimateRowHeight={state.view === "list" ? 112 : 376}
          ariaLabel={t("Jocs de la biblioteca")}
          renderItem={(item) => {
            const deleting = deletingId === item.id;
            const shared = {
              item,
              deleting,
              actionsDisabled: deletingId !== null,
              onEdit: () => setEditing(item),
              onDelete: () => {
                setDeleteError(null);
                setPendingDelete(item);
              },
            };
            return state.view === "list" ? (
              <LibraryGameRow {...shared} />
            ) : (
              <LibraryGameCard {...shared} />
            );
          }}
        />
      )}

      {editing ? (
        <EditItemModal
          key={editing.id}
          mode="library"
          item={editing}
          onClose={() => setEditing(null)}
          onSaved={(updated) => {
            onUpdated(updated as LibraryItem);
            setEditing(null);
          }}
        />
      ) : null}

      {pendingDelete ? (
        <ConfirmDialog
          title={t("Eliminar joc")}
          message={t(
            "Eliminar «{name}» de la biblioteca? Aquesta acció no es pot desfer.",
            { name: pendingDelete.game.name },
          )}
          confirmLabel={t("Eliminar")}
          cancelLabel={t("Cancel·lar")}
          busy={deletingId === pendingDelete.id}
          error={deleteError}
          onConfirm={() => void confirmDelete()}
          onClose={() => {
            if (deletingId) return;
            setPendingDelete(null);
            setDeleteError(null);
          }}
        />
      ) : null}
    </section>
  );
}
