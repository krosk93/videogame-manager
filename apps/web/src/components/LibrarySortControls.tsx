import { useI18n } from "../i18n";
import type { LibrarySortDirection, LibrarySortKey } from "../librarySort";

const SORT_OPTIONS: Array<{ value: LibrarySortKey; label: string }> = [
  { value: "name", label: "Nom" },
  { value: "platform", label: "Plataforma" },
  { value: "condition", label: "Condició" },
];

interface Props {
  idPrefix: string;
  sortBy: LibrarySortKey;
  direction: LibrarySortDirection;
  onSortByChange: (sortBy: LibrarySortKey) => void;
  onDirectionToggle: () => void;
}

export function LibrarySortControls({
  idPrefix,
  sortBy,
  direction,
  onSortByChange,
  onDirectionToggle,
}: Props) {
  const { t } = useI18n();
  const descending = direction === "desc";
  const selectId = `${idPrefix}-sort-by`;

  return (
    <div className="sort-controls">
      <label className="label" htmlFor={selectId}>
        {t("Ordenar per")}
      </label>
      <div className="sort-row">
        <select
          id={selectId}
          className="input input--compact"
          value={sortBy}
          onChange={(event) => onSortByChange(event.target.value as LibrarySortKey)}
          aria-label={t("Ordenar biblioteca per")}
        >
          {SORT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {t(option.label)}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn btn-ghost btn-small sort-direction"
          onClick={onDirectionToggle}
          aria-label={
            descending ? t("Canviar a ordre ascendent") : t("Canviar a ordre descendent")
          }
          title={
            descending
              ? t("Ordre descendent: clica per ascendir")
              : t("Ordre ascendent: clica per descendir")
          }
        >
          {descending ? t("↓ Desc") : t("↑ Asc")}
        </button>
      </div>
    </div>
  );
}
