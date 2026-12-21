import { useI18n } from "../i18n";
import { coveragePercent, type PlatformStat } from "../platformStats";

interface Props {
  stats: PlatformStat[];
  active: string;
  totalItems: number;
  onSelect: (platform: string) => void;
}

export function PlatformOverview({ stats, active, totalItems, onSelect }: Props) {
  const { t } = useI18n();
  const activeStat = active === "all" ? null : stats.find((stat) => stat.platform === active);
  const percent = activeStat ? coveragePercent(activeStat) : null;

  return (
    <div className="platform-overview" aria-label={t("Biblioteca per plataforma")}>
      <div className="platform-overview-head">
        <span className="label">{t("Per plataforma")}</span>
        <span className="hint">{t("Títols: teus / total LaunchBox")}</span>
      </div>
      <div className="chip-row" role="group" aria-label={t("Filtrar per plataforma")}>
        <button
          type="button"
          aria-pressed={active === "all"}
          className={`chip ${active === "all" ? "active" : ""}`}
          onClick={() => onSelect("all")}
        >
          {t("Totes")} <span className="chip-count">{totalItems}</span>
        </button>
        {stats.map((stat) => {
          const count =
            stat.totalTitles !== null
              ? `${stat.ownedTitles} / ${stat.totalTitles}`
              : `${stat.ownedTitles}`;
          const title =
            stat.totalTitles !== null
              ? t("{owned} de {total} títols segons LaunchBox", {
                  owned: stat.ownedTitles,
                  total: stat.totalTitles,
                })
              : t("{owned} títols · total de LaunchBox no disponible", {
                  owned: stat.ownedTitles,
                });
          return (
            <button
              key={stat.platform}
              type="button"
                  aria-pressed={active === stat.platform}
              className={`chip ${active === stat.platform ? "active" : ""}`}
              title={title}
              onClick={() => onSelect(stat.platform)}
            >
              {t(stat.platform)} <span className="chip-count">{count}</span>
            </button>
          );
        })}
      </div>
      {activeStat ? (
        <div className="platform-coverage" role="status">
          <div className="platform-coverage-head">
            <strong>{t(activeStat.platform)}</strong>
            <span>
              {activeStat.totalTitles !== null
                ? t("{owned} de {total} títols segons LaunchBox", {
                    owned: activeStat.ownedTitles,
                    total: activeStat.totalTitles,
                  })
                : t("{owned} títols · LaunchBox no en té el total", {
                    owned: activeStat.ownedTitles,
                  })}
            </span>
          </div>
          {percent !== null ? (
            <div
              className="coverage-bar"
              role="progressbar"
              aria-label={t("Cobertura de {platform}", { platform: t(activeStat.platform) })}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(percent)}
            >
              <span style={{ width: `${Math.max(percent, percent > 0 ? 1 : 0)}%` }} />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
