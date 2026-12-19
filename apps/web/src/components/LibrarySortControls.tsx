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
  const descending = direction === "desc";
  const selectId = `${idPrefix}-sort-by`;

  return (
    <div className="sort-controls">
      <label className="label" htmlFor={selectId}>
        Ordenar per
      </label>
      <div className="sort-row">
        <select
          id={selectId}
          className="input compact"
          value={sortBy}
          onChange={(event) => onSortByChange(event.target.value as LibrarySortKey)}
          aria-label="Ordenar biblioteca per"
        >
          {SORT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn ghost small sort-direction"
          onClick={onDirectionToggle}
          aria-label={descending ? "Canviar a ordre ascendent" : "Canviar a ordre descendent"}
          title={descending ? "Ordre descendent: clica per ascendir" : "Ordre ascendent: clica per descendir"}
        >
          {descending ? "↓ Desc" : "↑ Asc"}
        </button>
      </div>
    </div>
  );
}
