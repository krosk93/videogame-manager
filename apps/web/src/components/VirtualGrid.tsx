import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

interface VirtualGridProps<T> {
  items: T[];
  getKey: (item: T, index: number) => string;
  renderItem: (item: T, index: number) => ReactNode;
  className?: string;
  ariaLabel?: string;
  minColumnWidth?: number;
  gap?: number;
  estimateRowHeight?: number;
  overscanPx?: number;
  virtualizeAfter?: number;
  layout?: "grid" | "list";
}

interface VirtualRowProps {
  index: number;
  top: number;
  columns: number;
  gap: number;
  isList: boolean;
  onMeasure: (index: number, height: number) => void;
  children: ReactNode;
}

function VirtualRow({ index, top, columns, gap, isList, onMeasure, children }: VirtualRowProps) {
  const ref = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;

    const report = () => {
      onMeasure(index, element.getBoundingClientRect().height);
    };

    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => observer.disconnect();
  }, [index, onMeasure]);

  return (
    <div
      ref={ref}
      className={`virtual-row ${isList ? "virtual-row--list" : ""}`.trim()}
      style={{
        transform: `translateY(${top}px)`,
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        gap,
      }}
    >
      {children}
    </div>
  );
}

/**
 * Windowing grid for large card collections. It keeps only the rows near the
 * viewport mounted, so page height stays proportional to the full collection
 * while the DOM and image requests stay small.
 */
export function VirtualGrid<T>({
  items,
  getKey,
  renderItem,
  className = "items-grid",
  ariaLabel,
  minColumnWidth = 210,
  gap = 16,
  estimateRowHeight = 360,
  overscanPx = 700,
  virtualizeAfter = 40,
  layout = "grid",
}: VirtualGridProps<T>) {
  const isList = layout === "list";
  const shouldVirtualize = items.length > virtualizeAfter;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const [rowHeights, setRowHeights] = useState<number[]>([]);
  const [range, setRange] = useState({ start: 0, end: 1 });

  const columns = useMemo(() => {
    if (!shouldVirtualize) return 1;
    if (isList) return 1;
    if (width <= 0) return 4;
    return Math.max(1, Math.floor((width + gap) / (minColumnWidth + gap)));
  }, [shouldVirtualize, width, gap, minColumnWidth, isList]);

  const rows = useMemo(() => {
    if (!shouldVirtualize) return [];
    const result: T[][] = [];
    for (let index = 0; index < items.length; index += columns) {
      result.push(items.slice(index, index + columns));
    }
    return result;
  }, [shouldVirtualize, items, columns]);

  useLayoutEffect(() => {
    if (!shouldVirtualize) return;
    const element = containerRef.current;
    if (!element) return;

    const updateWidth = () => setWidth(element.clientWidth);
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(element);
    return () => observer.disconnect();
  }, [shouldVirtualize]);

  useLayoutEffect(() => {
    if (!shouldVirtualize) return;
    setRowHeights(Array.from({ length: rows.length }, () => estimateRowHeight));
  }, [shouldVirtualize, rows, estimateRowHeight]);

  const offsets = useMemo(() => {
    const result = new Array<number>(rows.length + 1);
    result[0] = 0;
    for (let index = 0; index < rows.length; index++) {
      result[index + 1] =
        result[index]! + (rowHeights[index] ?? estimateRowHeight) + gap;
    }
    return result;
  }, [rows.length, rowHeights, estimateRowHeight, gap]);

  const totalHeight =
    rows.length > 0 ? Math.max(0, offsets[rows.length]! - gap) : 0;

  const handleMeasure = useCallback((index: number, height: number) => {
    const rounded = Math.ceil(height);
    setRowHeights((previous) => {
      if (previous.length === 0 || previous[index] === rounded) return previous;
      const next = [...previous];
      next[index] = rounded;
      return next;
    });
  }, []);

  const updateRange = useCallback(() => {
    const element = containerRef.current;
    if (!element || rows.length === 0) return;

    const rect = element.getBoundingClientRect();
    const viewportTop = -rect.top - overscanPx;
    const viewportBottom = -rect.top + window.innerHeight + overscanPx;

    // First row whose bottom edge is still inside the window.
    let start = rows.length;
    let low = 0;
    let high = rows.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const bottom = offsets[mid]! + (rowHeights[mid] ?? estimateRowHeight);
      if (bottom >= viewportTop) {
        start = mid;
        high = mid - 1;
      } else {
        low = mid + 1;
      }
    }
    if (start >= rows.length) start = Math.max(0, rows.length - 1);

    // Exclusive end: first row starting below the window.
    let end = start;
    low = start;
    high = rows.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (offsets[mid]! > viewportBottom) {
        high = mid - 1;
      } else {
        end = mid + 1;
        low = mid + 1;
      }
    }
    if (end <= start) end = Math.min(rows.length, start + 1);

    setRange((previous) =>
      previous.start === start && previous.end === end
        ? previous
        : { start, end },
    );
  }, [rows.length, offsets, rowHeights, estimateRowHeight, overscanPx]);

  useEffect(() => {
    if (!shouldVirtualize) return;

    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        updateRange();
      });
    };

    updateRange();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [shouldVirtualize, updateRange]);

  if (!shouldVirtualize) {
    return (
      <div className={className} aria-label={ariaLabel} role="list">
        {items.map((item, index) => (
          <Fragment key={getKey(item, index)}>
            {renderItem(item, index)}
          </Fragment>
        ))}
      </div>
    );
  }

  const safeStart = Math.min(range.start, Math.max(0, rows.length - 1));
  const safeEnd = Math.min(rows.length, Math.max(safeStart + 1, range.end));
  const visibleRows = rows.slice(safeStart, safeEnd);

  return (
    <div
      ref={containerRef}
      className={`virtual-grid ${isList ? "virtual-grid--list" : ""}`.trim()}
      style={{ height: totalHeight }}
      aria-label={ariaLabel}
      role="list"
    >
      {visibleRows.map((row, rowOffset) => {
        const rowIndex = safeStart + rowOffset;
        return (
          <VirtualRow
            key={`${columns}:${rowIndex}`}
            index={rowIndex}
            top={offsets[rowIndex] ?? 0}
            columns={columns}
            gap={gap}
            isList={isList}
            onMeasure={handleMeasure}
          >
            {row.map((item, columnIndex) => (
              <Fragment key={getKey(item, rowIndex * columns + columnIndex)}>
                {renderItem(item, rowIndex * columns + columnIndex)}
              </Fragment>
            ))}
          </VirtualRow>
        );
      })}
    </div>
  );
}
