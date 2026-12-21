import { useEffect, useState } from "react";
import { api, type ValuationSummary } from "../api";
import { useI18n } from "../i18n";

interface Props {
  mode: "library" | "public";
  slug?: string;
  refreshKey: string;
}

export function ValuationCard({ mode, slug, refreshKey }: Props) {
  const { t, formatDate, formatMoney } = useI18n();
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
        setError(err instanceof Error ? err.message : t("No s'ha pogut carregar la valoració"));
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [mode, slug, refreshKey]);

  if (error) {
    return (
      <section className="valuation-card valuation-card--muted" aria-label={t("Valoració aproximada")}>
        <div>
          <p className="page-eyebrow">{t("Valoració aproximada")}</p>
          <p className="valuation-note">{t("No s'ha pogut carregar la valoració.")}</p>
        </div>
      </section>
    );
  }

  if (!valuation) {
    return (
      <section
        className="valuation-card valuation-card--muted"
        aria-label={t("Valoració aproximada")}
        aria-busy="true"
        role="status"
      >
        <div>
          <p className="page-eyebrow">{t("Valoració aproximada")}</p>
          <p className="valuation-note">{t("Consultant els preus…")}</p>
        </div>
        <span className="spinner" aria-hidden="true" />
      </section>
    );
  }

  if (!valuation.configured) {
    return (
      <section className="valuation-card valuation-card--muted" aria-label={t("Valoració aproximada")}>
        <div>
          <p className="page-eyebrow">{t("Valoració aproximada")}</p>
          <p className="valuation-note">
            {mode === "public"
              ? t("Encara no hi ha preus configurats per valorar la col·lecció.")
              : t(
                  "Encara no s'ha carregat cap fitxer de preus. Un administrador pot pujar un CSV de preus des del panell d'administració.",
                )}
          </p>
        </div>
      </section>
    );
  }

  const unvaluedText =
    valuation.unvaluedItems > 0
      ? t(" · {count} sense preu al CSV", { count: valuation.unvaluedItems })
      : "";

  return (
    <section
      className="valuation-card"
      aria-label={t("Valoració aproximada de la biblioteca")}
    >
      <div>
        <p className="page-eyebrow">{t("Valoració aproximada")}</p>
        <p className="valuation-amount">{formatMoney(valuation.totalCents, valuation.currency)}</p>
        <p className="valuation-meta">
          {t("{valued} de {total} jocs físics valorats", {
            valued: valuation.valuedItems,
            total: valuation.totalPhysicalItems,
          })}
          {unvaluedText}
        </p>
      </div>
      <div className="valuation-side">
        <span className="badge">{t("Preus CSV · {currency}", { currency: valuation.currency })}</span>
        <p className="valuation-note">
          {valuation.updatedAt
            ? t("Preus del {date}", { date: formatDate(valuation.updatedAt) })
            : t("Sense data de preus")}
        </p>
      </div>
    </section>
  );
}
