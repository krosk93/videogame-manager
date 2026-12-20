import { useEffect, useState } from "react";
import { api, type ValuationSummary } from "../api";

interface Props {
  mode: "library" | "public";
  slug?: string;
  refreshKey: string;
}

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

    async function load() {
      try {
        const result =
          mode === "library"
            ? await api.libraryValuation()
            : await api.publicLibraryValuation(slug ?? "");
        if (cancelled) return;
        setValuation(result);
        setError(null);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "No s'ha pogut carregar la valoració");
      }
    }

    void load();
    return () => {
      cancelled = true;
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
          <p className="valuation-note">Consultant els preus…</p>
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
            Encara no s'ha carregat cap fitxer de preus. Un administrador pot pujar un CSV
            de preus des del panell d'administració.
          </p>
        </div>
      </section>
    );
  }

  const unvaluedText =
    valuation.unvaluedItems > 0
      ? ` · ${valuation.unvaluedItems} sense preu al CSV`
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
          {unvaluedText}
        </p>
      </div>
      <div className="valuation-side">
        <span className="badge subtle">Preus CSV · {valuation.currency}</span>
        <p className="valuation-note">
          {valuation.updatedAt
            ? `Preus del ${formatDate(valuation.updatedAt)}`
            : "Sense data de preus"}
        </p>
      </div>
    </section>
  );
}
