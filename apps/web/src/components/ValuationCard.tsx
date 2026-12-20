import { useEffect, useState } from "react";
import { api, type ValuationSummary } from "../api";

interface Props {
  mode: "library" | "public";
  slug?: string;
  refreshKey: string;
}

const MAX_POLLS = 120;
const POLL_MS = 3_000;

function formatMoney(cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat("ca-ES", {
      style: "currency",
      currency: currency || "USD",
      currencyDisplay: "code",
    }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency || "USD"}`;
  }
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("ca-ES", { dateStyle: "medium" }).format(date);
}

export function ValuationCard({ mode, slug, refreshKey }: Props) {
  const [valuation, setValuation] = useState<ValuationSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    let polls = 0;

    async function load() {
      try {
        const result =
          mode === "library"
            ? await api.libraryValuation()
            : await api.publicLibraryValuation(slug ?? "");
        if (cancelled) return;
        setValuation(result);
        setError(null);
        if (result.configured && result.pendingItems > 0 && polls < MAX_POLLS) {
          polls += 1;
          timer = window.setTimeout(() => void load(), POLL_MS);
        }
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "No s'ha pogut carregar la valoració");
      }
    }

    void load();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [mode, slug, refreshKey]);

  if (error) {
    if (mode === "public") return null;
    return (
      <section className="valuation-card" aria-label="Valoració aproximada">
        <div>
          <p className="eyebrow">Valoració aproximada</p>
          <p className="valuation-note">No s'ha pogut carregar la valoració.</p>
        </div>
      </section>
    );
  }

  if (!valuation) {
    return (
      <section
        className="valuation-card muted valuation-loading"
        aria-label="Valoració aproximada"
        aria-busy="true"
        role="status"
      >
        <div>
          <p className="eyebrow">Valoració aproximada</p>
          <p className="valuation-note">Consultant les cotitzacions…</p>
        </div>
        <div className="spinner" aria-hidden="true" />
      </section>
    );
  }

  if (!valuation.configured) {
    if (mode === "public") return null;
    return (
      <section className="valuation-card muted" aria-label="Valoració aproximada">
        <div>
          <p className="eyebrow">Valoració aproximada</p>
          <p className="valuation-note">
            El servei de cotitzacions no està connectat. Cal el contenidor
            <span className="mono">scraper</span> o configurar
            <span className="mono">PRICECHARTING_TOKEN</span>.
          </p>
        </div>
      </section>
    );
  }

  const pendingText = valuation.pendingItems > 0 ? ` · Calculant ${valuation.pendingItems}…` : "";
  const unvaluedText =
    valuation.unvaluedItems > 0 && valuation.pendingItems === 0
      ? ` · ${valuation.unvaluedItems} sense cotització`
      : "";

  return (
    <section className="valuation-card" aria-label="Valoració aproximada de la biblioteca">
      <div>
        <p className="eyebrow">Valoració aproximada</p>
        <p className="valuation-amount">
          {formatMoney(valuation.totalCents, valuation.currency)}
        </p>
        <p className="valuation-meta">
          {valuation.valuedItems} de {valuation.totalPhysicalItems} jocs físics valorats
          {pendingText}
          {unvaluedText}
        </p>
      </div>
      <div className="valuation-side">
        <span className="badge subtle">PriceCharting · {valuation.currency}</span>
        <p className="valuation-note">
          {valuation.updatedAt
            ? `Actualitzat: ${formatDate(valuation.updatedAt)} · refresc setmanal`
            : "Refresc setmanal"}
        </p>
      </div>
    </section>
  );
}
