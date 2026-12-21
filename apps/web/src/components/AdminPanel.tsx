import { useEffect, useState, type FormEvent } from "react";
import {
  api,
  type GameMetadataCandidate,
  type Invitation,
  type PriceImportResult,
  type PriceMatchItem,
  type PriceMatchList,
  type PriceMatchStatus,
  type PriceSummary,
  type RegistrationMode,
} from "../api";
import { useI18n } from "../i18n";
import { IconCheck, IconCopy, IconEdit } from "./Icons";
import { ConfirmDialog, InlineLoading, PageHeader } from "./ui";

const MODE_LABELS: Record<RegistrationMode, string> = {
  open: "Obert",
  invite: "Només per invitació",
  closed: "Tancat",
};

const MATCH_LABELS: Record<PriceMatchStatus, string> = {
  exact: "Exacte",
  alias: "Àlies",
  fuzzy: "Dubtosa",
  manual: "Manual",
  unmatched: "Sense coincidència",
};

const SOURCE_LABELS: Record<string, string> = {
  launchbox: "LaunchBox offline",
  igdb: "IGDB",
  game: "Catàleg local",
  title_code: "Codi de títol",
};

function candidateDocumentId(candidate: GameMetadataCandidate): string | null {
  if (candidate.source === "launchbox") return `launchbox:${candidate.externalId}`;
  if (candidate.source === "game") return `game:${candidate.externalId}`;
  return null;
}

function matchScoreLabel(score: number | null): string | null {
  if (score === null || score === undefined) return null;
  return `${Math.round(score * 100)}%`;
}

function invitationUrl(token: string): string {
  return `${window.location.origin}/register?invite=${encodeURIComponent(token)}`;
}

export function AdminPanel() {
  const { t, formatDate, formatDateTime } = useI18n();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [registrationMode, setRegistrationMode] = useState<RegistrationMode>("open");
  const [savedMode, setSavedMode] = useState<RegistrationMode>("open");
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [note, setNote] = useState("");
  const [savingMode, setSavingMode] = useState(false);
  const [creatingInvitation, setCreatingInvitation] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [regError, setRegError] = useState<string | null>(null);
  const [regNotice, setRegNotice] = useState<string | null>(null);
  const [pendingInvitation, setPendingInvitation] = useState<Invitation | null>(null);

  const [priceSummary, setPriceSummary] = useState<PriceSummary | null>(null);
  const [priceFile, setPriceFile] = useState<File | null>(null);
  const [uploadingPrices, setUploadingPrices] = useState(false);
  const [clearingPrices, setClearingPrices] = useState(false);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [importResult, setImportResult] = useState<PriceImportResult | null>(null);
  const [priceError, setPriceError] = useState<string | null>(null);
  const [priceNotice, setPriceNotice] = useState<string | null>(null);
  const [priceMatches, setPriceMatches] = useState<PriceMatchList | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [matchQuery, setMatchQuery] = useState("");
  const [matchPlatform, setMatchPlatform] = useState("");
  const [matchResults, setMatchResults] = useState<GameMetadataCandidate[]>([]);
  const [searchingMatch, setSearchingMatch] = useState(false);
  const [assigningMatchId, setAssigningMatchId] = useState<string | null>(null);
  const [matchError, setMatchError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [registration, invitationList, prices, matches] = await Promise.all([
          api.adminRegistration(),
          api.adminInvitations(),
          api.adminPrices(),
          api.adminPriceMatches("review", 50),
        ]);
        if (cancelled) return;
        setRegistrationMode(registration.mode);
        setSavedMode(registration.mode);
        setInvitations(invitationList.invitations);
        setPriceSummary(prices.summary);
        setPriceMatches(matches);
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : t("No s'ha pogut carregar l'administració"),
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!regNotice) return;
    const timer = window.setTimeout(() => setRegNotice(null), 4200);
    return () => window.clearTimeout(timer);
  }, [regNotice]);

  useEffect(() => {
    if (!priceNotice) return;
    const timer = window.setTimeout(() => setPriceNotice(null), 4200);
    return () => window.clearTimeout(timer);
  }, [priceNotice]);

  async function handleSaveMode() {
    setSavingMode(true);
    setRegError(null);
    setRegNotice(null);
    try {
      const res = await api.updateAdminRegistration(registrationMode);
      setRegistrationMode(res.mode);
      setSavedMode(res.mode);
      setRegNotice(t("Mode de registre desat."));
    } catch (err) {
      setRegError(err instanceof Error ? err.message : t("No s'ha pogut desar el mode"));
    } finally {
      setSavingMode(false);
    }
  }

  async function handleCreateInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreatingInvitation(true);
    setRegError(null);
    setRegNotice(null);
    try {
      const res = await api.createInvitation(note.trim() || undefined);
      setInvitations((previous) => [res.invitation, ...previous]);
      setNote("");
      setRegNotice(t("Invitació creada. Comparteix l'enllaç amb la persona convidada."));
    } catch (err) {
      setRegError(err instanceof Error ? err.message : t("No s'ha pogut crear la invitació"));
    } finally {
      setCreatingInvitation(false);
    }
  }

  async function handleRevokeInvitation() {
    if (!pendingInvitation || revokingId) return;
    setRevokingId(pendingInvitation.id);
    setRegError(null);
    setRegNotice(null);
    try {
      await api.deleteInvitation(pendingInvitation.id);
      setInvitations((previous) =>
        previous.filter((item) => item.id !== pendingInvitation.id),
      );
      setPendingInvitation(null);
      setRegNotice(t("Invitació eliminada."));
    } catch (err) {
      setRegError(err instanceof Error ? err.message : t("No s'ha pogut eliminar la invitació"));
    } finally {
      setRevokingId(null);
    }
  }

  async function copyInvitation(invitation: Invitation) {
    try {
      await navigator.clipboard.writeText(invitationUrl(invitation.token));
      setCopiedId(invitation.id);
      window.setTimeout(() => {
        setCopiedId((current) => (current === invitation.id ? null : current));
      }, 2200);
    } catch {
      setRegError(t("No s'ha pogut copiar l'enllaç al porta-retalls"));
    }
  }

  async function handleUploadPrices() {
    if (!priceFile) return;
    setUploadingPrices(true);
    setPriceError(null);
    setPriceNotice(null);
    try {
      const csv = await priceFile.text();
      const result = await api.uploadPrices(priceFile.name, csv);
      setImportResult(result);
      setPriceSummary(result.summary);
      setPriceMatches(await api.adminPriceMatches("review", 50));
      setPriceNotice(
        t(
          "CSV processat: {imported} de {total} files importades · {matched} coincidències · {review} a revisar.",
          {
            imported: result.importedRows,
            total: result.totalRows,
            matched: result.matchedRows,
            review: result.reviewRows,
          },
        ),
      );
    } catch (err) {
      setPriceError(err instanceof Error ? err.message : t("No s'ha pogut importar el CSV"));
    } finally {
      setUploadingPrices(false);
    }
  }

  async function handleClearPrices() {
    if (clearingPrices) return;
    setClearingPrices(true);
    setPriceError(null);
    setPriceNotice(null);
    try {
      const res = await api.clearPrices();
      setPriceSummary(res.summary);
      setPriceMatches({
        items: [],
        counts: { exact: 0, alias: 0, fuzzy: 0, manual: 0, unmatched: 0 },
      });
      setImportResult(null);
      setReviewingId(null);
      setConfirmingClear(false);
      setPriceNotice(t("S'han esborrat tots els preus CSV."));
    } catch (err) {
      setPriceError(err instanceof Error ? err.message : t("No s'han pogut esborrar els preus"));
    } finally {
      setClearingPrices(false);
    }
  }

  async function runMatchSearch(query: string, platform: string) {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setMatchError(t("Cal indicar almenys 2 caràcters per cercar."));
      return;
    }
    setSearchingMatch(true);
    setMatchError(null);
    setMatchResults([]);
    try {
      const res = await api.searchGames(trimmed, platform || undefined);
      setMatchResults(res.results);
    } catch (err) {
      setMatchError(err instanceof Error ? err.message : t("No s'ha pogut cercar el joc"));
    } finally {
      setSearchingMatch(false);
    }
  }

  function startReview(item: PriceMatchItem) {
    if (reviewingId === item.id) {
      setReviewingId(null);
      setMatchResults([]);
      setMatchError(null);
      return;
    }
    setReviewingId(item.id);
    setMatchQuery(item.title);
    setMatchPlatform(item.platform);
    setMatchResults([]);
    setMatchError(null);
    void runMatchSearch(item.title, item.platform);
  }

  async function assignMatch(item: PriceMatchItem, candidate: GameMetadataCandidate) {
    const documentId = candidateDocumentId(candidate);
    if (!documentId) {
      setMatchError(
        t("Aquest resultat no pertany a un catàleg indexat; tria'n un de LaunchBox o local."),
      );
      return;
    }
    setAssigningMatchId(item.id);
    setMatchError(null);
    setPriceError(null);
    setPriceNotice(null);
    try {
      await api.setPriceMatch(item.id, documentId);
      const matches = await api.adminPriceMatches("review", 50);
      setPriceMatches(matches);
      setReviewingId(null);
      setMatchResults([]);
      setPriceNotice(
        t("«{title}» s'ha assignat a «{candidate}» i s'ha desat com a àlies.", {
          title: item.title,
          candidate: candidate.name,
        }),
      );
    } catch (err) {
      setMatchError(
        err instanceof Error ? err.message : t("No s'ha pogut assignar la coincidència"),
      );
    } finally {
      setAssigningMatchId(null);
    }
  }

  function handleMatchSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void runMatchSearch(matchQuery, matchPlatform);
  }

  return (
    <section className="page-section admin-page" aria-labelledby="admin-title">
      <PageHeader
        eyebrow={t("Administració")}
        title={t("Panell d'administració")}
        titleId="admin-title"
        description={t(
          "Registre, invitacions, preus CSV i revisió de coincidències en un sol lloc.",
        )}
      />

      <nav className="admin-nav" aria-label={t("Seccions d'administració")}>
        <a href="#admin-registration">{t("Registre i invitacions")}</a>
        <a href="#admin-prices">{t("Preus CSV")}</a>
        <a href="#admin-matches">{t("Revisió de coincidències")}</a>
      </nav>

      {loadError ? (
        <div className="error-banner" role="alert">
          {loadError}
        </div>
      ) : null}

      {loading ? (
        <InlineLoading label={t("Carregant l'administració…")} />
      ) : (
        <div className="admin-stack">
          <section
            id="admin-registration"
            className="panel admin-section-card"
            aria-labelledby="admin-registration-title"
          >
            <div className="section-head">
              <div>
                <p className="page-eyebrow">{t("Registre")}</p>
                <h2 id="admin-registration-title" className="section-title">
                  {t("Registre i invitacions")}
                </h2>
                <p className="page-description">
                  {t(
                    "Controla qui pot crear un compte: obert, només amb invitació d'un sol ús o tancat.",
                  )}
                </p>
              </div>
            </div>

            <div className="admin-subsection">
              <div className="field">
                <label className="label" htmlFor="admin-registration-mode">
                  {t("Mode de registre")}
                </label>
                <select
                  id="admin-registration-mode"
                  className="input"
                  value={registrationMode}
                  onChange={(event) => {
                    setRegistrationMode(event.target.value as RegistrationMode);
                    setRegNotice(null);
                  }}
                >
                  <option value="open">{t("Obert — qualsevol pot crear un compte")}</option>
                  <option value="invite">
                    {t("Només per invitació — cal un enllaç d'un sol ús")}
                  </option>
                  <option value="closed">{t("Tancat — ningú no es pot registrar")}</option>
                </select>
                <p className="hint">
                  {t("Mode actiu:")} <strong>{t(MODE_LABELS[savedMode])}</strong>.{" "}
                  {t("Els comptes ja existents hi poden seguir iniciant sessió.")}
                </p>
              </div>
              <div className="result-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void handleSaveMode()}
                  disabled={savingMode || registrationMode === savedMode}
                  aria-busy={savingMode || undefined}
                >
                  {savingMode ? <span className="button-spinner" aria-hidden="true" /> : null}
                  {savingMode ? t("Desant…") : t("Desa el mode")}
                </button>
              </div>
            </div>

            <div className="admin-subsection">
              <div>
                <h3 className="admin-section-title">{t("Invitacions")}</h3>
                <p className="hint">
                  {t(
                    "Cada enllaç d'invitació serveix per crear un sol compte. Només s'utilitzen quan el mode de registre és «Només per invitació».",
                  )}
                </p>
              </div>

              <form className="inline-form" onSubmit={handleCreateInvitation}>
                <input
                  className="input"
                  type="text"
                  placeholder={t("Nota opcional (per a qui és?)")}
                  aria-label={t("Nota de la invitació")}
                  value={note}
                  maxLength={120}
                  onChange={(event) => setNote(event.target.value)}
                />
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={creatingInvitation}
                  aria-busy={creatingInvitation || undefined}
                >
                  {creatingInvitation ? <span className="button-spinner" aria-hidden="true" /> : null}
                  {creatingInvitation ? t("Creant…") : t("Genera una invitació")}
                </button>
              </form>

              {invitations.length === 0 ? (
                <p className="hint">{t("Encara no hi ha cap invitació generada.")}</p>
              ) : (
                <div className="admin-list">
                  {invitations.map((invitation) => {
                    const active = invitation.status === "active";
                    return (
                      <article className="admin-item" key={invitation.id}>
                        <div className="admin-item-head">
                          <div className="inline-badges">
                            <span className={`badge ${active ? "badge--success" : "badge--muted"}`}>
                              {active ? t("Activa") : t("Utilitzada")}
                            </span>
                            {invitation.note ? <strong>{invitation.note}</strong> : null}
                          </div>
                          <button
                            type="button"
                            className="btn btn-ghost btn-small"
                            onClick={() => setPendingInvitation(invitation)}
                            disabled={revokingId === invitation.id}
                          >
                            {revokingId === invitation.id
                              ? t("Eliminant…")
                              : active
                                ? t("Revoca")
                                : t("Elimina")}
                          </button>
                        </div>
                        <p className="admin-item-meta">
                          {t("Creada el {date}", {
                            date: formatDateTime(invitation.createdAt),
                          })}
                          {invitation.usedAt
                            ? ` · ${t("Utilitzada el {date}", {
                                date: formatDateTime(invitation.usedAt),
                              })}`
                            : ""}
                          {invitation.usedByEmail
                            ? ` · ${t("per {email}", { email: invitation.usedByEmail })}`
                            : ""}
                        </p>
                        {active ? (
                          <div className="share-url-row">
                            <input
                              className="input mono"
                              type="text"
                              readOnly
                              value={invitationUrl(invitation.token)}
                              aria-label={t("Enllaç d'invitació")}
                              onFocus={(event) => event.currentTarget.select()}
                            />
                            <button
                              type="button"
                              className={`btn btn-secondary btn-small ${copiedId === invitation.id ? "is-copied" : ""}`}
                              onClick={() => void copyInvitation(invitation)}
                            >
                              {copiedId === invitation.id ? (
                                <IconCheck size={15} />
                              ) : (
                                <IconCopy size={15} />
                              )}
                              {copiedId === invitation.id ? t("Copiat!") : t("Copiar")}
                            </button>
                          </div>
                        ) : null}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>

            {regError ? (
              <div className="error-banner" role="alert">
                {regError}
              </div>
            ) : null}
            {regNotice ? (
              <div className="success-banner" role="status">
                <IconCheck size={16} />
                {regNotice}
              </div>
            ) : null}
          </section>

          <section id="admin-prices" className="panel admin-section-card" aria-labelledby="admin-prices-title">
            <div className="section-head">
              <div>
                <p className="page-eyebrow">{t("Valoració")}</p>
                <h2 id="admin-prices-title" className="section-title">
                  {t("Preus CSV")}
                </h2>
                <p className="page-description">
                  {t(
                    "Puja un fitxer de preus per calcular la valoració aproximada de les biblioteques físiques.",
                  )}
                </p>
              </div>
            </div>

            {priceSummary ? (
              <div className="admin-summary">
                <div className="stats-grid">
                  <div className="stat-card">
                    <span className="stat-value">{priceSummary.count}</span>
                    <span className="stat-label">{t("preus")}</span>
                  </div>
                  <div className="stat-card">
                    <span className="stat-value">{priceSummary.platforms.length}</span>
                    <span className="stat-label">{t("plataformes")}</span>
                  </div>
                  <div className="stat-card">
                    <span className="stat-value stat-value--small">
                      {priceSummary.latestPriceDate
                        ? formatDate(priceSummary.latestPriceDate)
                        : "—"}
                    </span>
                    <span className="stat-label">{t("data dels preus")}</span>
                  </div>
                </div>
                {priceSummary.platforms.length > 0 ? (
                  <p className="admin-item-meta">
                    {t("Plataformes: {platforms}", {
                      platforms: priceSummary.platforms.join(", "),
                    })}
                  </p>
                ) : null}
                {priceSummary.lastImport ? (
                  <p className="admin-item-meta">
                    {t("Darrer fitxer:")} <strong>{priceSummary.lastImport.filename}</strong> ·{" "}
                    {t("{imported}/{total} files importades", {
                      imported: priceSummary.lastImport.importedRows,
                      total: priceSummary.lastImport.totalRows,
                    })}{" "}
                    · {formatDateTime(priceSummary.lastImport.createdAt)}
                  </p>
                ) : (
                  <p className="hint">{t("Encara no s'ha importat cap fitxer de preus.")}</p>
                )}
              </div>
            ) : null}

            <div className="admin-subsection">
              <div className="field">
                <label className="label" htmlFor="admin-price-file">
                  {t("Fitxer CSV de preus")}
                </label>
                <input
                  id="admin-price-file"
                  className="file-input"
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(event) => {
                    setPriceFile(event.target.files?.[0] ?? null);
                    setImportResult(null);
                    setPriceNotice(null);
                  }}
                />
                <p className="hint">
                  {t("Capçalera esperada:")}{" "}
                  <span className="mono">
                    game,console,loose_val,complete_val,new_val,date(D/M/Y)
                  </span>
                  . {t("Els valors buits o")} <span className="mono">N/A</span>{" "}
                  {t(
                    "s'ignoren, les files sense cap preu se salten i les dates han de ser D/M/Y.",
                  )}
                </p>
              </div>
              <div className="result-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void handleUploadPrices()}
                  disabled={!priceFile || uploadingPrices}
                  aria-busy={uploadingPrices || undefined}
                >
                  {uploadingPrices ? <span className="button-spinner" aria-hidden="true" /> : null}
                  {uploadingPrices ? t("Important…") : t("Importa els preus")}
                </button>
                <button
                  type="button"
                  className="btn btn-danger-outline"
                  onClick={() => setConfirmingClear(true)}
                  disabled={clearingPrices || !priceSummary || priceSummary.count === 0}
                  aria-busy={clearingPrices || undefined}
                >
                  {clearingPrices ? t("Esborrant…") : t("Esborra tots els preus")}
                </button>
              </div>
            </div>

            {importResult && importResult.errors.length > 0 ? (
              <div className="error-banner error-banner--stacked" role="alert">
                <strong>{t("Files ignorades:")}</strong>
                <ul className="admin-error-list">
                  {importResult.errors.slice(0, 8).map((item, index) => (
                    <li key={`${item.line}-${index}`}>
                      {t("Línia {line}: {message}", {
                        line: item.line,
                        message: t(item.message),
                      })}
                    </li>
                  ))}
                </ul>
                {importResult.errors.length > 8 ? (
                  <span>
                    {t("I {count} errors més.", {
                      count: importResult.errors.length - 8,
                    })}
                  </span>
                ) : null}
              </div>
            ) : null}

            {priceError ? (
              <div className="error-banner" role="alert">
                {priceError}
              </div>
            ) : null}
            {priceNotice ? (
              <div className="success-banner" role="status">
                <IconCheck size={16} />
                {priceNotice}
              </div>
            ) : null}
          </section>

          <section
            id="admin-matches"
            className="panel admin-section-card"
            aria-labelledby="admin-matches-title"
          >
            <div className="section-head">
              <div>
                <p className="page-eyebrow">{t("Preus CSV")}</p>
                <h2 id="admin-matches-title" className="section-title">
                  {t("Coincidències de preus")}
                </h2>
                <p className="page-description">
                  {t(
                    "Els títols del CSV es comparen amb el catàleg mitjançant cerca fuzzy (FTS5 trigram + similitud). Revisa les coincidències dubtoses o sense coincidència i assigna'ls el joc correcte: es desarà com a àlies per a futures importacions.",
                  )}
                </p>
              </div>
            </div>

            {priceMatches ? (
              <>
                <div className="stats-grid stats-grid--compact">
                  {(["exact", "alias", "fuzzy", "manual", "unmatched"] as PriceMatchStatus[]).map(
                    (status) => (
                      <div className="stat-card" key={status}>
                        <span className="stat-value">{priceMatches.counts[status] ?? 0}</span>
                        <span className="stat-label">{t(MATCH_LABELS[status])}</span>
                      </div>
                    ),
                  )}
                </div>

                {priceMatches.items.length === 0 ? (
                  <div className="empty-state empty-state--compact">
                    <div className="empty-icon">
                      <IconCheck size={26} />
                    </div>
                    <h3 className="empty-title">{t("Cap coincidència pendent")}</h3>
                    <p className="empty-text">
                      {t(
                        "No hi ha cap coincidència pendent de revisar. Totes les files tenen una coincidència exacta, per àlies o manual.",
                      )}
                    </p>
                  </div>
                ) : (
                  <div className="admin-list">
                    {priceMatches.items.map((item) => {
                      const reviewing = reviewingId === item.id;
                      const scoreLabel = matchScoreLabel(item.matchScore);
                      return (
                        <article className="admin-item" key={item.id}>
                          <div className="admin-item-head">
                            <div className="inline-badges">
                              <span
                                className={`badge ${
                                  item.matchStatus === "unmatched" ? "badge--muted" : "badge--highlight"
                                }`}
                              >
                                {item.matchStatus === "unmatched"
                                  ? t("Sense coincidència")
                                  : scoreLabel
                                    ? t("Dubtosa · {score}", { score: scoreLabel })
                                    : t("Dubtosa")}
                              </span>
                              <strong>{item.title}</strong>
                            </div>
                            <button
                              type="button"
                              className="btn btn-ghost btn-small"
                              onClick={() => startReview(item)}
                            >
                              <IconEdit size={15} />
                              {reviewing ? t("Tanca") : t("Revisa")}
                            </button>
                          </div>
                          <p className="admin-item-meta">
                            {t(item.platform)}
                            {item.priceDate ? ` · ${formatDate(item.priceDate)}` : ""}
                            {item.matchedTitle && item.matchedTitle !== item.title
                              ? ` · ${t("Proposta: {title}", { title: item.matchedTitle })}`
                              : ""}
                          </p>
                          {reviewing ? (
                            <div className="admin-match-review">
                              <form className="inline-form" onSubmit={handleMatchSearchSubmit}>
                                <input
                                  className="input"
                                  type="text"
                                  aria-label={t("Cerca un joc per assignar")}
                                  value={matchQuery}
                                  onChange={(event) => setMatchQuery(event.target.value)}
                                  placeholder={t("Títol del joc")}
                                />
                                <button
                                  type="submit"
                                  className="btn btn-secondary btn-small"
                                  disabled={searchingMatch || matchQuery.trim().length < 2}
                                >
                                  {searchingMatch ? t("Buscant…") : t("Cerca")}
                                </button>
                              </form>
                              {matchError ? (
                                <p className="form-error" role="alert">
                                  {matchError}
                                </p>
                              ) : null}
                              {matchResults.length > 0 ? (
                                <div className="admin-match-candidates">
                                  {matchResults.map((candidate) => {
                                    const docId = candidateDocumentId(candidate);
                                    const sourceLabel = SOURCE_LABELS[candidate.source]
                                      ? t(SOURCE_LABELS[candidate.source])
                                      : candidate.source;
                                    const platformLabel = candidate.platforms[0]
                                      ? t(candidate.platforms[0])
                                      : candidate.platforms[0];
                                    return (
                                      <div
                                        className="admin-match-candidate"
                                        key={`${candidate.source}:${candidate.externalId}`}
                                      >
                                        <div>
                                          <strong>{candidate.name}</strong>
                                          <p className="admin-item-meta">
                                            {[
                                              platformLabel,
                                              candidate.releaseDate?.slice(0, 4),
                                              sourceLabel,
                                            ]
                                              .filter(Boolean)
                                              .join(" · ")}
                                          </p>
                                        </div>
                                        <button
                                          type="button"
                                          className="btn btn-primary btn-small"
                                          disabled={
                                            !docId || assigningMatchId === item.id
                                          }
                                          onClick={() => void assignMatch(item, candidate)}
                                        >
                                          {assigningMatchId === item.id
                                            ? t("Desant…")
                                            : t("Assigna")}
                                        </button>
                                      </div>
                                    );
                                  })}
                                </div>
                              ) : searchingMatch ? (
                                <p className="hint">{t("Buscant candidats…")}</p>
                              ) : matchQuery.trim().length >= 2 ? (
                                <p className="hint">{t("Sense resultats per a aquesta cerca.")}</p>
                              ) : null}
                            </div>
                          ) : null}
                        </article>
                      );
                    })}
                  </div>
                )}
              </>
            ) : (
              <InlineLoading label={t("Carregant els preus…")} />
            )}
          </section>
        </div>
      )}

      {confirmingClear ? (
        <ConfirmDialog
          title={t("Esborrar tots els preus")}
          message={t(
            "Segur que vols esborrar tots els preus CSV? Les valoracions quedaran desactivades fins que tornis a pujar un fitxer.",
          )}
          confirmLabel={t("Esborra tots els preus")}
          cancelLabel={t("Cancel·lar")}
          busy={clearingPrices}
          error={priceError}
          onConfirm={() => void handleClearPrices()}
          onClose={() => {
            if (clearingPrices) return;
            setConfirmingClear(false);
            setPriceError(null);
          }}
        />
      ) : null}

      {pendingInvitation ? (
        <ConfirmDialog
          title={t("Eliminar invitació")}
          message={t(
            "Vols eliminar aquesta invitació? L'enllaç deixarà de funcionar. Aquesta acció no es pot desfer.",
          )}
          confirmLabel={pendingInvitation.status === "active" ? t("Revoca") : t("Elimina")}
          cancelLabel={t("Cancel·lar")}
          busy={revokingId === pendingInvitation.id}
          error={regError}
          onConfirm={() => void handleRevokeInvitation()}
          onClose={() => {
            if (revokingId) return;
            setPendingInvitation(null);
            setRegError(null);
          }}
        />
      ) : null}
    </section>
  );
}
