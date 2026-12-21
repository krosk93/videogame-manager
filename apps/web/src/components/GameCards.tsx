import type { ItemStatus, LibraryItem, PublicLibraryItem, WishlistItem } from "../api";
import { PLATFORMS } from "../constants";
import { metadataSourceInfo } from "../format";
import { useI18n } from "../i18n";
import { Cover } from "./Cover";
import { IconEdit, IconTrash } from "./Icons";

function statusLabel(status: ItemStatus, t: (key: string) => string): string | null {
  if (status === "playing") return t("Jugant");
  if (status === "completed") return t("Completat");
  if (status === "wishlist") return t("Pendent");
  return null;
}

function ItemActions({
  name,
  deleting,
  disabled,
  deleteLabel,
  onEdit,
  onDelete,
}: {
  name: string;
  deleting: boolean;
  disabled: boolean;
  deleteLabel: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="item-actions">
      <button
        type="button"
        className="btn-icon"
        onClick={onEdit}
        disabled={disabled}
        aria-label={t("Editar {name}", { name })}
        title={t("Editar joc")}
      >
        <IconEdit size={16} />
      </button>
      <button
        type="button"
        className="btn-icon btn-icon--danger"
        onClick={onDelete}
        disabled={disabled}
        aria-label={deleteLabel}
        title={deleteLabel}
        aria-busy={deleting || undefined}
      >
        {deleting ? (
          <span className="button-spinner" aria-hidden="true" />
        ) : (
          <IconTrash size={16} />
        )}
      </button>
    </div>
  );
}

export function LibraryGameCard({
  item,
  deleting = false,
  actionsDisabled = false,
  onEdit,
  onDelete,
}: {
  item: LibraryItem;
  deleting?: boolean;
  actionsDisabled?: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t, formatMoney } = useI18n();
  const meta = metadataSourceInfo(item.game.metadataSource, t);
  const status = statusLabel(item.status, t);
  const primary = [
    t(item.platform),
    t(item.ownership === "physical" ? "Físic" : "Digital"),
    item.condition ? t(item.condition) : null,
    status,
  ].filter(Boolean);
  const secondary = [
    item.product?.edition,
    item.product?.region ?? item.region,
    ...item.game.genres.slice(0, 2),
  ].filter(Boolean);

  return (
    <article className="game-card" role="listitem" aria-busy={deleting || undefined}>
      <Cover url={item.game.coverUrl} name={item.game.name} className="game-card__cover" />
      <div className="game-card__body">
        <div className="game-card__head">
          <h3 className="game-card__title" title={item.game.name}>
            {item.game.name}
          </h3>
          <ItemActions
            name={item.game.name}
            deleting={deleting}
            disabled={actionsDisabled}
            deleteLabel={t("Eliminar {name}", { name: item.game.name })}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        </div>
        {item.product && item.product.title !== item.game.name ? (
          <p className="game-card__alt" title={item.product.title}>
            {item.product.title}
          </p>
        ) : null}
        <p className="game-card__primary">{primary.join(" · ")}</p>
        <p className="game-card__secondary">
          <span className={`meta-source ${meta.className}`} title={meta.title}>
            {meta.label}
          </span>
          {secondary.length > 0 ? ` · ${secondary.join(" · ")}` : ""}
        </p>
        {item.product ? (
          <p className="game-card__technical">
            <span className="mono">{item.product.gtin}</span>
            {item.product.edition ? ` · ${item.product.edition}` : ""}
          </p>
        ) : null}
        {item.notes ? (
          <p className="game-card__notes" title={item.notes}>
            {item.notes}
          </p>
        ) : null}
        {item.estimatedValueCents !== null ? (
          <p className="game-card__value">
            <span>{t("Valor estimat")}</span>
            <strong>{formatMoney(item.estimatedValueCents)}</strong>
          </p>
        ) : null}
      </div>
    </article>
  );
}

export function LibraryGameRow({
  item,
  deleting = false,
  actionsDisabled = false,
  onEdit,
  onDelete,
}: {
  item: LibraryItem;
  deleting?: boolean;
  actionsDisabled?: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t, formatMoney } = useI18n();
  const meta = metadataSourceInfo(item.game.metadataSource, t);
  const status = statusLabel(item.status, t);
  const primary = [
    t(item.platform),
    t(item.ownership === "physical" ? "Físic" : "Digital"),
    item.condition ? t(item.condition) : null,
    status,
  ].filter(Boolean);

  return (
    <article className="game-row" role="listitem" aria-busy={deleting || undefined}>
      <Cover url={item.game.coverUrl} name={item.game.name} className="game-row__cover" />
      <div className="game-row__main">
        <h3 className="game-row__title" title={item.game.name}>
          {item.game.name}
        </h3>
        <p className="game-row__meta">{primary.join(" · ")}</p>
        <p className="game-row__secondary">
          <span className={`meta-source ${meta.className}`} title={meta.title}>
            {meta.label}
          </span>
          {item.game.genres.length > 0
            ? ` · ${item.game.genres.slice(0, 2).join(" · ")}`
            : ""}
        </p>
      </div>
      <p className="game-row__value">
        {item.estimatedValueCents !== null ? formatMoney(item.estimatedValueCents) : ""}
      </p>
      <ItemActions
        name={item.game.name}
        deleting={deleting}
        disabled={actionsDisabled}
        deleteLabel={t("Eliminar {name}", { name: item.game.name })}
        onEdit={onEdit}
        onDelete={onDelete}
      />
    </article>
  );
}

function platformOptions(item: WishlistItem): string[] {
  return PLATFORMS.includes(item.platform) ? [...PLATFORMS] : [item.platform, ...PLATFORMS];
}

export function WishlistGameCard({
  item,
  busy,
  actionsDisabled,
  onEdit,
  onDelete,
  onAcquire,
  onMove,
}: {
  item: WishlistItem;
  busy: boolean;
  actionsDisabled: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onAcquire: () => void;
  onMove: (platform: string) => void;
}) {
  const { t } = useI18n();
  const meta = metadataSourceInfo(item.game.metadataSource, t);
  const secondary = [
    item.product?.edition,
    item.product?.region,
    ...item.game.genres.slice(0, 2),
  ].filter(Boolean);

  return (
    <article className="game-card wishlist-card" role="listitem" aria-busy={busy || undefined}>
      <Cover url={item.game.coverUrl} name={item.game.name} className="game-card__cover" />
      <div className="game-card__body">
        <div className="game-card__head">
          <h3 className="game-card__title" title={item.game.name}>
            {item.game.name}
          </h3>
          <ItemActions
            name={item.game.name}
            deleting={busy}
            disabled={actionsDisabled}
            deleteLabel={t("Treure {name} dels desitjos", { name: item.game.name })}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        </div>
        {item.product && item.product.title !== item.game.name ? (
          <p className="game-card__alt" title={item.product.title}>
            {item.product.title}
          </p>
        ) : null}
        <p className="game-card__primary">{t(item.platform)}</p>
        <p className="game-card__secondary">
          <span className={`meta-source ${meta.className}`} title={meta.title}>
            {meta.label}
          </span>
          {secondary.length > 0 ? ` · ${secondary.join(" · ")}` : ""}
        </p>
        {item.product ? (
          <p className="game-card__technical">
            <span className="mono">{item.product.gtin}</span>
          </p>
        ) : null}
        {item.notes ? (
          <p className="game-card__notes" title={item.notes}>
            {item.notes}
          </p>
        ) : null}
        <div className="wishlist-controls">
          <label className="field field--inline" htmlFor={`move-${item.id}`}>
            <span className="label">{t("Plataforma")}</span>
            <select
              id={`move-${item.id}`}
              className="input input--compact"
              value={item.platform}
              disabled={actionsDisabled || busy}
              onChange={(event) => onMove(event.target.value)}
            >
              {platformOptions(item).map((platform) => (
                <option key={platform} value={platform}>
                  {t(platform)}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn btn-primary btn-small"
            disabled={actionsDisabled || busy}
            onClick={onAcquire}
            title={t("Moure aquest joc a la biblioteca")}
            aria-busy={busy || undefined}
          >
            {busy ? <span className="button-spinner" aria-hidden="true" /> : null}
            {busy ? t("Moment…") : t("Ja el tinc")}
          </button>
        </div>
      </div>
    </article>
  );
}

export function PublicGameCard({ item }: { item: PublicLibraryItem }) {
  const { t, formatMoney } = useI18n();
  const meta = metadataSourceInfo(item.game.metadataSource, t);
  const primary = [
    t(item.platform),
    t(item.ownership === "physical" ? "Físic" : "Digital"),
    item.condition ? t(item.condition) : null,
    statusLabel(item.status, t),
  ].filter(Boolean);
  const secondary = [
    item.region,
    ...item.game.genres.slice(0, 2),
  ].filter(Boolean);

  return (
    <article className="game-card" role="listitem">
      <Cover url={item.game.coverUrl} name={item.game.name} className="game-card__cover" />
      <div className="game-card__body">
        <div className="game-card__head">
          <h3 className="game-card__title" title={item.game.name}>
            {item.game.name}
          </h3>
        </div>
        {item.product && item.product.title !== item.game.name ? (
          <p className="game-card__alt" title={item.product.title}>
            {item.product.title}
          </p>
        ) : null}
        <p className="game-card__primary">{primary.join(" · ")}</p>
        <p className="game-card__secondary">
          <span className={`meta-source ${meta.className}`} title={meta.title}>
            {meta.label}
          </span>
          {secondary.length > 0 ? ` · ${secondary.join(" · ")}` : ""}
        </p>
        {item.estimatedValueCents !== null ? (
          <p className="game-card__value">
            <span>{t("Valor estimat")}</span>
            <strong>{formatMoney(item.estimatedValueCents)}</strong>
          </p>
        ) : null}
      </div>
    </article>
  );
}
