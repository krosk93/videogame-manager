import { coveragePercent, type PlatformStat } from "../platformStats";

interface Props {
  stats: PlatformStat[];
  active: string;
  totalItems: number;
  onSelect: (platform: string) => void;
}

export function PlatformOverview({ stats, active, totalItems, onSelect }: Props) {
  const activeStat = active === "all" ? null : stats.find((stat) => stat.platform === active);
  const percent = activeStat ? coveragePercent(activeStat) : null;

  return (
    <div className="platform-overview" aria-label="Biblioteca per plataforma">
      <div className="platform-overview-head">
        <span className="label">Per plataforma</span>
        <span className="hint">Títols: teus / total LaunchBox</span>
      </div>
      <div className="chip-row" role="tablist" aria-label="Filtrar per plataforma">
        <button
          type="button"
          role="tab"
          aria-selected={active === "all"}
          className={`chip ${active === "all" ? "active" : ""}`}
          onClick={() => onSelect("all")}
        >
          Totes <span className="chip-count">{totalItems}</span>
        </button>
        {stats.map((stat) => {
          const count =
            stat.totalTitles !== null
              ? `${stat.ownedTitles} / ${stat.totalTitles}`
              : `${stat.ownedTitles}`;
          const title =
            stat.totalTitles !== null
              ? `${stat.ownedTitles} de ${stat.totalTitles} títols segons LaunchBox`
              : `${stat.ownedTitles} títols · total de LaunchBox no disponible`;
          return (
            <button
              key={stat.platform}
              type="button"
              role="tab"
              aria-selected={active === stat.platform}
              className={`chip ${active === stat.platform ? "active" : ""}`}
              title={title}
              onClick={() => onSelect(stat.platform)}
            >
              {stat.platform} <span className="chip-count">{count}</span>
            </button>
          );
        })}
      </div>
      {activeStat ? (
        <div className="platform-coverage" role="status">
          <div className="platform-coverage-head">
            <strong>{activeStat.platform}</strong>
            <span>
              {activeStat.totalTitles !== null
                ? `${activeStat.ownedTitles} de ${activeStat.totalTitles} títols segons LaunchBox`
                : `${activeStat.ownedTitles} títols · LaunchBox no en té el total`}
            </span>
          </div>
          {percent !== null ? (
            <div
              className="coverage-bar"
              role="progressbar"
              aria-label={`Cobertura de ${activeStat.platform}`}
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
