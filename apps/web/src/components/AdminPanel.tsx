import { useEffect, useState, type FormEvent } from "react";
import {
  api,
  type Invitation,
  type PriceImportResult,
  type PriceSummary,
  type RegistrationMode,
} from "../api";

const MODE_LABELS: Record<RegistrationMode, string> = {
  open: "Obert",
  invite: "Només per invitació",
  closed: "Tancat",
};

function formatDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("ca-ES", { dateStyle: "medium" }).format(date);
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("ca-ES", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function invitationUrl(token: string): string {
  return `${window.location.origin}/register?invite=${encodeURIComponent(token)}`;
}

export function AdminPanel() {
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

  const [priceSummary, setPriceSummary] = useState<PriceSummary | null>(null);
  const [priceFile, setPriceFile] = useState<File | null>(null);
  const [uploadingPrices, setUploadingPrices] = useState(false);
  const [clearingPrices, setClearingPrices] = useState(false);
  const [importResult, setImportResult] = useState<PriceImportResult | null>(null);
  const [priceError, setPriceError] = useState<string | null>(null);
  const [priceNotice, setPriceNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [registration, invitationList, prices] = await Promise.all([
          api.adminRegistration(),
          api.adminInvitations(),
          api.adminPrices(),
        ]);
        if (cancelled) return;
        setRegistrationMode(registration.mode);
        setSavedMode(registration.mode);
        setInvitations(invitationList.invitations);
        setPriceSummary(prices.summary);
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : "No s'ha pogut carregar l'administració",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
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
      setRegNotice("Mode de registre desat.");
    } catch (err) {
      setRegError(err instanceof Error ? err.message : "No s'ha pogut desar el mode");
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
      setRegNotice("Invitació creada. Comparteix l'enllaç amb la persona convidada.");
    } catch (err) {
      setRegError(err instanceof Error ? err.message : "No s'ha pogut crear la invitació");
    } finally {
      setCreatingInvitation(false);
    }
  }

  async function handleRevokeInvitation(invitation: Invitation) {
    setRevokingId(invitation.id);
    setRegError(null);
    setRegNotice(null);
    try {
      await api.deleteInvitation(invitation.id);
      setInvitations((previous) => previous.filter((item) => item.id !== invitation.id));
      setRegNotice("Invitació eliminada.");
    } catch (err) {
      setRegError(err instanceof Error ? err.message : "No s'ha pogut eliminar la invitació");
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
      setRegError("No s'ha pogut copiar l'enllaç al porta-retalls");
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
      setPriceNotice(
        `CSV processat: ${result.importedRows} de ${result.totalRows} files importades.`,
      );
    } catch (err) {
      setPriceError(err instanceof Error ? err.message : "No s'ha pogut importar el CSV");
    } finally {
      setUploadingPrices(false);
    }
  }

  async function handleClearPrices() {
    if (
      !window.confirm(
        "Segur que vols esborrar tots els preus CSV? Les valoracions quedaran desactivades fins que tornis a pujar un fitxer.",
      )
    ) {
      return;
    }
    setClearingPrices(true);
    setPriceError(null);
    setPriceNotice(null);
    try {
      const res = await api.clearPrices();
      setPriceSummary(res.summary);
      setImportResult(null);
      setPriceNotice("S'han esborrat tots els preus CSV.");
    } catch (err) {
      setPriceError(err instanceof Error ? err.message : "No s'han pogut esborrar els preus");
    } finally {
      setClearingPrices(false);
    }
  }

  return (
    <div className="admin-stack">
      {loadError ? (
        <div className="error-banner" role="alert">
          {loadError}
        </div>
      ) : null}

      <section className="panel" aria-labelledby="admin-registration-title">
        <div className="panel-head">
          <div className="panel-copy">
            <p className="eyebrow">Administració</p>
            <h2 id="admin-registration-title" className="panel-title">
              Registre i invitacions
            </h2>
            <p className="panel-description">
              Controla qui pot crear un compte: obert, només amb invitació d'un sol ús o
              tancat.
            </p>
          </div>
        </div>

        {loading ? (
          <div className="loading-row" role="status">
            <div className="spinner" aria-hidden="true" />
            <span>Carregant l'administració…</span>
          </div>
        ) : (
          <>
            <div className="admin-section">
              <div className="field">
                <label className="label" htmlFor="admin-registration-mode">
                  Mode de registre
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
                  <option value="open">Obert — qualsevol pot crear un compte</option>
                  <option value="invite">
                    Només per invitació — cal un enllaç d'un sol ús
                  </option>
                  <option value="closed">Tancat — ningú no es pot registrar</option>
                </select>
                <p className="hint">
                  Mode actiu: <strong>{MODE_LABELS[savedMode]}</strong>. Els comptes ja
                  existents hi poden seguir iniciant sessió.
                </p>
              </div>
              <div className="result-actions">
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => void handleSaveMode()}
                  disabled={savingMode || registrationMode === savedMode}
                  aria-busy={savingMode}
                >
                  {savingMode ? <span className="button-spinner" aria-hidden="true" /> : null}
                  {savingMode ? "Desant…" : "Desa el mode"}
                </button>
              </div>
            </div>

            <div className="admin-section">
              <div>
                <h3 className="admin-section-title">Invitacions</h3>
                <p className="hint">
                  Cada enllaç d'invitació serveix per crear un sol compte. Només s'utilitzen
                  quan el mode de registre és «Només per invitació».
                </p>
              </div>

              <form className="admin-invite-form" onSubmit={handleCreateInvitation}>
                <input
                  className="input"
                  type="text"
                  placeholder="Nota opcional (per a qui és?)"
                  aria-label="Nota de la invitació"
                  value={note}
                  maxLength={120}
                  onChange={(event) => setNote(event.target.value)}
                />
                <button
                  type="submit"
                  className="btn primary"
                  disabled={creatingInvitation}
                  aria-busy={creatingInvitation}
                >
                  {creatingInvitation ? (
                    <span className="button-spinner" aria-hidden="true" />
                  ) : null}
                  {creatingInvitation ? "Creant…" : "Genera una invitació"}
                </button>
              </form>

              {invitations.length === 0 ? (
                <p className="hint">Encara no hi ha cap invitació generada.</p>
              ) : (
                <div className="admin-list">
                  {invitations.map((invitation) => {
                    const active = invitation.status === "active";
                    return (
                      <article className="admin-item" key={invitation.id}>
                        <div className="admin-item-head">
                          <div className="result-actions">
                            <span className={`badge ${active ? "physical" : "subtle"}`}>
                              {active ? "Activa" : "Utilitzada"}
                            </span>
                            {invitation.note ? <strong>{invitation.note}</strong> : null}
                          </div>
                          <button
                            type="button"
                            className="btn ghost small"
                            onClick={() => void handleRevokeInvitation(invitation)}
                            disabled={revokingId === invitation.id}
                          >
                            {revokingId === invitation.id
                              ? "Eliminant…"
                              : active
                                ? "Revoca"
                                : "Elimina"}
                          </button>
                        </div>
                        <p className="admin-item-meta">
                          Creada el {formatDateTime(invitation.createdAt)}
                          {invitation.usedAt
                            ? ` · Utilitzada el ${formatDateTime(invitation.usedAt)}`
                            : ""}
                          {invitation.usedByEmail
                            ? ` per ${invitation.usedByEmail}`
                            : ""}
                        </p>
                        {active ? (
                          <div className="share-url-row">
                            <input
                              className="input mono"
                              type="text"
                              readOnly
                              value={invitationUrl(invitation.token)}
                              aria-label="Enllaç d'invitació"
                              onFocus={(event) => event.currentTarget.select()}
                            />
                            <button
                              type="button"
                              className={`btn ghost ${copiedId === invitation.id ? "copied" : ""}`}
                              onClick={() => void copyInvitation(invitation)}
                            >
                              {copiedId === invitation.id ? "Copiat!" : "Copiar"}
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
                {regNotice}
              </div>
            ) : null}
          </>
        )}
      </section>

      <section className="panel" aria-labelledby="admin-prices-title">
        <div className="panel-head">
          <div className="panel-copy">
            <p className="eyebrow">Valoració</p>
            <h2 id="admin-prices-title" className="panel-title">
              Preus CSV
            </h2>
            <p className="panel-description">
              Puja un fitxer de preus per calcular la valoració aproximada de les
              biblioteques físiques.
            </p>
          </div>
        </div>

        {loading ? (
          <div className="loading-row" role="status">
            <div className="spinner" aria-hidden="true" />
            <span>Carregant els preus…</span>
          </div>
        ) : (
          <>
            {priceSummary ? (
              <div className="admin-section">
                <div className="admin-stats">
                  <div className="stat">
                    <span className="stat-value">{priceSummary.count}</span>
                    <span className="source-line">preus</span>
                  </div>
                  <div className="stat">
                    <span className="stat-value">{priceSummary.platforms.length}</span>
                    <span className="source-line">plataformes</span>
                  </div>
                  <div className="stat">
                    <span className="stat-value">
                      {formatDate(priceSummary.latestPriceDate) ?? "—"}
                    </span>
                    <span className="source-line">data dels preus</span>
                  </div>
                </div>
                {priceSummary.platforms.length > 0 ? (
                  <p className="admin-item-meta">
                    Plataformes: {priceSummary.platforms.join(", ")}
                  </p>
                ) : null}
                {priceSummary.lastImport ? (
                  <p className="admin-item-meta">
                    Darrer fitxer: <strong>{priceSummary.lastImport.filename}</strong> ·{" "}
                    {priceSummary.lastImport.importedRows}/
                    {priceSummary.lastImport.totalRows} files importades ·{" "}
                    {formatDateTime(priceSummary.lastImport.createdAt)}
                  </p>
                ) : (
                  <p className="hint">Encara no s'ha importat cap fitxer de preus.</p>
                )}
              </div>
            ) : null}

            <div className="admin-section">
              <div className="field">
                <label className="label" htmlFor="admin-price-file">
                  Fitxer CSV de preus
                </label>
                <input
                  id="admin-price-file"
                  className="admin-file-input"
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(event) => {
                    setPriceFile(event.target.files?.[0] ?? null);
                    setImportResult(null);
                    setPriceNotice(null);
                  }}
                />
                <p className="hint">
                  Capçalera esperada:{" "}
                  <span className="mono">
                    game,console,loose_val,complete_val,new_val,date(D/M/Y)
                  </span>
                  . Els valors buits o <span className="mono">N/A</span> s'ignoren, les
                  files sense cap preu se salten i les dates han de ser D/M/Y.
                </p>
              </div>
              <div className="result-actions">
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => void handleUploadPrices()}
                  disabled={!priceFile || uploadingPrices}
                  aria-busy={uploadingPrices}
                >
                  {uploadingPrices ? (
                    <span className="button-spinner" aria-hidden="true" />
                  ) : null}
                  {uploadingPrices ? "Important…" : "Importa els preus"}
                </button>
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => void handleClearPrices()}
                  disabled={
                    clearingPrices || !priceSummary || priceSummary.count === 0
                  }
                  aria-busy={clearingPrices}
                >
                  {clearingPrices ? "Esborrant…" : "Esborra tots els preus"}
                </button>
              </div>
            </div>

            {importResult && importResult.errors.length > 0 ? (
              <div className="error-banner" role="alert">
                <strong>Files ignorades:</strong>
                <ul className="admin-error-list">
                  {importResult.errors.slice(0, 8).map((item, index) => (
                    <li key={`${item.line}-${index}`}>
                      Línia {item.line}: {item.message}
                    </li>
                  ))}
                </ul>
                {importResult.errors.length > 8 ? (
                  <span>I {importResult.errors.length - 8} errors més.</span>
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
                {priceNotice}
              </div>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
