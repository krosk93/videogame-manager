import { useRef, useState, type FormEvent } from "react";
import { canonicalizePlatform } from "@vgm/providers";
import {
  api,
  ApiError,
  type GameMetadataCandidate,
  type LibraryItem,
  type LookupSuccess,
  type Ownership,
  type WishlistItem,
} from "../api";
import { initBeep, playBeep } from "../beep";
import { CONDITIONS, PLATFORMS, REGIONS } from "../constants";
import { useI18n } from "../i18n";
import { Cover } from "./Cover";
import {
  IconCamera,
  IconEdit,
  IconPlus,
} from "./Icons";
import { Scanner } from "./Scanner";
import {
  InlineLoading,
  Modal,
  ModalCloseButton,
  SegmentedControl,
} from "./ui";

export type AddMode = "library" | "wishlist";
type EntryMode = "code" | "name" | "manual";
type ManualOrigin = "code" | "name" | "manual";

type RapidStatus = "pending" | "added" | "not_found" | "error";

interface RapidEntry {
  key: string;
  code: string;
  status: RapidStatus;
  title: string | null;
  subtitle: string;
}

interface RapidJob {
  key: string;
  code: string;
  ownership: Ownership;
}

interface RapidCounts {
  pending: number;
  added: number;
  notFound: number;
  errors: number;
}

const EMPTY_RAPID_COUNTS: RapidCounts = { pending: 0, added: 0, notFound: 0, errors: 0 };

function sourceLabel(source: string, t: (key: string) => string): string {
  if (source === "launchbox") return t("LaunchBox offline");
  if (source === "igdb") return "IGDB";
  if (source === "title_code") return t("Codi de títol");
  if (source === "titlescreen") return "Title Screen";
  if (source === "game") return t("Catàleg local");
  return source;
}

interface PreviewFields {
  ownership: Ownership;
  region: string;
  condition: string;
  notes: string;
}

interface ManualDraft {
  code: string;
  title: string;
  platform: string;
  ownership: Ownership;
  region: string;
  condition: string;
  notes: string;
}

const EMPTY_PREVIEW: PreviewFields = {
  ownership: "physical",
  region: "",
  condition: "",
  notes: "",
};

interface FlowProps {
  mode: AddMode;
  onClose: () => void;
  onAdded: (item: LibraryItem | WishlistItem) => void;
}

export function AddGameFlow({ mode, onClose, onAdded }: FlowProps) {
  const { t } = useI18n();
  const isWishlist = mode === "wishlist";
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<LookupSuccess | null>(null);
  const [previewFields, setPreviewFields] = useState<PreviewFields>(EMPTY_PREVIEW);
  const [preferredRegion, setPreferredRegion] = useState("");
  const [manual, setManual] = useState<ManualDraft | null>(null);
  const [manualOrigin, setManualOrigin] = useState<ManualOrigin>("code");
  const [scanning, setScanning] = useState(false);
  const [entryMode, setEntryMode] = useState<EntryMode>("code");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchPlatform, setSearchPlatform] = useState("");
  const [searchResults, setSearchResults] = useState<GameMetadataCandidate[]>([]);
  const [searchSource, setSearchSource] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<GameMetadataCandidate | null>(null);
  const [selectedPlatform, setSelectedPlatform] = useState("");
  const [rapidMode, setRapidMode] = useState(false);
  const [rapidOwnership, setRapidOwnership] = useState<Ownership>("physical");
  const [rapidFeed, setRapidFeed] = useState<RapidEntry[]>([]);
  const [rapidCounts, setRapidCounts] = useState<RapidCounts>(EMPTY_RAPID_COUNTS);
  const [rapidProcessing, setRapidProcessing] = useState(false);
  const rapidQueueRef = useRef<RapidJob[]>([]);
  const rapidProcessingRef = useRef(false);

  const modalBusy =
    busy || searching || rapidProcessing || rapidCounts.pending > 0;

  function handleClose() {
    if (modalBusy) return;
    setScanning(false);
    onClose();
  }

  function clearRapidSession() {
    if (rapidProcessingRef.current || rapidCounts.pending > 0) return;
    rapidQueueRef.current = [];
    setRapidFeed([]);
    setRapidCounts(EMPTY_RAPID_COUNTS);
  }

  function handleRapidModeChange(checked: boolean) {
    setRapidMode(checked);
    setScanning(false);
    setError(null);
  }

  async function processRapidQueue() {
    if (rapidProcessingRef.current) return;
    rapidProcessingRef.current = true;
    setRapidProcessing(true);
    try {
      while (rapidQueueRef.current.length > 0) {
        const job = rapidQueueRef.current.shift();
        if (!job) break;
        try {
          const res = await api.addByCode({ code: job.code, ownership: job.ownership });
          onAdded(res.item);
          setRapidFeed((previous) =>
            previous.map((entry) =>
              entry.key === job.key
                ? {
                    ...entry,
                    status: "added" as const,
                    title: res.item.game.name,
                    subtitle: `${t(res.item.platform)} · ${
                      res.item.ownership === "physical" ? t("Físic") : t("Digital")
                    }`,
                  }
                : entry,
            ),
          );
          setRapidCounts((previous) => ({
            ...previous,
            pending: Math.max(0, previous.pending - 1),
            added: previous.added + 1,
          }));
          playBeep("success");
        } catch (err) {
          if (err instanceof ApiError && err.code === "LOOKUP_NOT_FOUND") {
            setRapidFeed((previous) =>
              previous.map((entry) =>
                entry.key === job.key
                  ? { ...entry, status: "not_found", title: null, subtitle: t("Codi no trobat") }
                  : entry,
              ),
            );
            setRapidCounts((previous) => ({
              ...previous,
              pending: Math.max(0, previous.pending - 1),
              notFound: previous.notFound + 1,
            }));
          } else {
            const message = err instanceof Error ? err.message : t("Error en afegir el joc");
            setRapidFeed((previous) =>
              previous.map((entry) =>
                entry.key === job.key
                  ? { ...entry, status: "error", title: null, subtitle: message }
                  : entry,
              ),
            );
            setRapidCounts((previous) => ({
              ...previous,
              pending: Math.max(0, previous.pending - 1),
              errors: previous.errors + 1,
            }));
          }
          playBeep("error");
        }
      }
    } finally {
      rapidProcessingRef.current = false;
      setRapidProcessing(false);
    }
  }

  function handleRapidDetected(detected: string) {
    const key = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const job: RapidJob = { key, code: detected, ownership: rapidOwnership };
    rapidQueueRef.current.push(job);
    setRapidFeed((previous) =>
      [
        {
          key,
          code: detected,
          status: "pending" as const,
          title: null,
          subtitle: t("Processant…"),
        },
        ...previous,
      ].slice(0, 60),
    );
    setRapidCounts((previous) => ({ ...previous, pending: previous.pending + 1 }));
    void processRapidQueue();
  }

  function toggleScanning() {
    if (scanning) {
      setScanning(false);
      return;
    }
    if (rapidMode) {
      initBeep();
      if (rapidCounts.pending === 0 && !rapidProcessing) {
        rapidQueueRef.current = [];
        setRapidFeed([]);
        setRapidCounts(EMPTY_RAPID_COUNTS);
      }
      setPreview(null);
      setManual(null);
      setError(null);
    }
    setError(null);
    setScanning(true);
  }

  function clearSearch() {
    setSearchResults([]);
    setSearchSource(null);
    setSelected(null);
    setSearching(false);
  }

  function blankManual(overrides: Partial<ManualDraft> = {}): ManualDraft {
    return {
      code: "",
      title: "",
      platform: "",
      ownership: isWishlist ? "physical" : "physical",
      region: preferredRegion,
      condition: "",
      notes: "",
      ...overrides,
    };
  }

  function reset() {
    setCode("");
    setPreview(null);
    setPreviewFields(EMPTY_PREVIEW);
    setManual(null);
    setManualOrigin("code");
    setError(null);
    setSearchQuery("");
    clearSearch();
  }

  function changeEntryMode(next: EntryMode) {
    setEntryMode(next);
    setError(null);
    setPreview(null);
    setManual(next === "manual" ? blankManual({ code: code.trim() }) : null);
    setManualOrigin("manual");
    setScanning(false);
    clearSearch();
  }

  function openManualFromRapid(initialCode: string) {
    setScanning(false);
    setRapidMode(false);
    setError(null);
    setPreview(null);
    setEntryMode("manual");
    setCode(initialCode);
    setManual(blankManual({ code: initialCode }));
    setManualOrigin("code");
  }

  function openManualFromName(name: string) {
    setManual(
      blankManual({
        title: name,
        platform: canonicalizePlatform(searchPlatform) ?? "",
      }),
    );
    setEntryMode("manual");
    setManualOrigin("name");
  }

  async function runSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = searchQuery.trim();
    if (query.length < 2) {
      setError(t("Cal indicar almenys 2 caràcters per cercar."));
      return;
    }
    setSearching(true);
    setError(null);
    setSearchResults([]);
    setSearchSource(null);
    setSelected(null);
    setManual(null);
    setManualOrigin("code");
    try {
      const res = await api.searchGames(query, searchPlatform || undefined);
      setSearchResults(res.results);
      setSearchSource(res.source);
      if (res.results.length === 0) {
        openManualFromName(query);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("No s'ha pogut cercar el joc"));
    } finally {
      setSearching(false);
    }
  }

  function pickPlatformForCandidate(candidate: GameMetadataCandidate): string {
    const preferred = canonicalizePlatform(selectedPlatform);
    if (preferred) return preferred;
    const filter = canonicalizePlatform(searchPlatform);
    if (filter) return filter;
    const candidatePlatforms = candidate.platforms
      .map((platform) => canonicalizePlatform(platform))
      .filter((platform): platform is string => Boolean(platform));
    return candidatePlatforms[0] ?? PLATFORMS[0] ?? "Other";
  }

  function selectCandidate(candidate: GameMetadataCandidate) {
    setSelected(candidate);
    setSelectedPlatform(pickPlatformForCandidate(candidate));
    setPreviewFields({ ...EMPTY_PREVIEW, region: preferredRegion });
    setError(null);
  }

  function optionsForCandidate(candidate: GameMetadataCandidate): string[] {
    const options = new Set<string>();
    for (const platform of candidate.platforms) {
      const canonical = canonicalizePlatform(platform);
      if (canonical) options.add(canonical);
    }
    for (const platform of PLATFORMS) options.add(platform);
    const current = canonicalizePlatform(selectedPlatform);
    if (current) options.add(current);
    return [...options];
  }

  function finishAdded() {
    setScanning(false);
    onClose();
  }

  async function addSelected() {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      const platform =
        canonicalizePlatform(selectedPlatform || selected.platforms[0]) ?? "Other";
      if (isWishlist) {
        const res = await api.addWishlistByMetadata({
          candidate: selected,
          platform,
          notes: previewFields.notes.trim() || undefined,
        });
        onAdded(res.item);
      } else {
        const res = await api.addByMetadata({
          candidate: selected,
          platform,
          ownership: previewFields.ownership,
          region:
            previewFields.ownership === "physical"
              ? previewFields.region.trim() || undefined
              : undefined,
          condition: previewFields.condition || undefined,
          notes: previewFields.notes.trim() || undefined,
        });
        onAdded(res.item);
      }
      finishAdded();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("No s'ha pogut afegir el joc"));
    } finally {
      setBusy(false);
    }
  }

  async function runLookup(raw: string) {
    const value = raw.trim();
    if (!value) {
      setError(t("Introdueix un codi EAN/UPC o escaneja'l."));
      return;
    }
    setBusy(true);
    setError(null);
    setPreview(null);
    setManual(null);
    try {
      const result = await api.lookup(value);
      if (result.found) {
        setPreview(result);
        setPreviewFields({
          ...EMPTY_PREVIEW,
          region: result.product?.region ?? result.titleCode?.region ?? preferredRegion,
        });
      } else {
        setEntryMode("manual");
        setManual(
          blankManual({
            code: result.code || value,
            region: preferredRegion,
          }),
        );
        setManualOrigin("code");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("No s'ha pogut consultar el codi"));
    } finally {
      setBusy(false);
    }
  }

  function handleLookupSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void runLookup(code);
  }

  async function addPreview() {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      if (isWishlist) {
        const res = await api.addWishlistByCode({
          code: preview.code,
          notes: previewFields.notes.trim() || undefined,
        });
        onAdded(res.item);
      } else {
        const res = await api.addByCode({
          code: preview.code,
          ownership: previewFields.ownership,
          region:
            previewFields.ownership === "physical"
              ? previewFields.region.trim() || undefined
              : undefined,
          condition: previewFields.condition || undefined,
          notes: previewFields.notes.trim() || undefined,
        });
        onAdded(res.item);
      }
      finishAdded();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("No s'ha pogut afegir el joc"));
    } finally {
      setBusy(false);
    }
  }

  async function submitManual(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!manual) return;
    if (!manual.title.trim()) {
      setError(t("Cal indicar un títol per afegir-lo manualment."));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (isWishlist) {
        const res = await api.addWishlistManual({
          title: manual.title.trim(),
          code: manual.code.trim() || undefined,
          platform: canonicalizePlatform(manual.platform) ?? undefined,
          notes: manual.notes.trim() || undefined,
        });
        onAdded(res.item);
      } else {
        const res = await api.addManual({
          title: manual.title.trim(),
          code: manual.code.trim() || undefined,
          platform: canonicalizePlatform(manual.platform) ?? undefined,
          ownership: manual.ownership,
          region:
            manual.ownership === "physical" ? manual.region.trim() || undefined : undefined,
          condition: manual.condition || undefined,
          notes: manual.notes.trim() || undefined,
        });
        onAdded(res.item);
      }
      finishAdded();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("No s'ha pogut afegir el joc"));
    } finally {
      setBusy(false);
    }
  }

  const titleId = "add-flow-title";
  const title = rapidMode
    ? t("Escaneig ràpid")
    : isWishlist
      ? t("Afegir a desitjos")
      : t("Afegir un joc");

  return (
    <Modal
      open
      onClose={handleClose}
      busy={modalBusy}
      labelledBy={titleId}
      variant={rapidMode ? "fullscreen" : "dialog"}
    >
      <div className={`add-flow ${rapidMode ? "add-flow--rapid" : ""}`}>
        <div className="modal-header">
          <div>
            <p className="page-eyebrow">
              {rapidMode ? t("Escàner") : isWishlist ? t("Desitjos") : t("Afegir")}
            </p>
            <h2 id={titleId} className="modal-title">
              {title}
            </h2>
            {!rapidMode ? (
              <p className="page-description">
                {t("Busca per codi o per nom i revisa les dades abans de desar.")}
              </p>
            ) : null}
          </div>
          <ModalCloseButton onClose={handleClose} disabled={modalBusy} />
        </div>

        {rapidMode ? (
          <div className="modal-body rapid-view">
            <div className="rapid-toolbar">
              <div className="rapid-counts" aria-live="polite">
                <strong>
                  {rapidCounts.added} {rapidCounts.added === 1 ? t("afegit") : t("afegits")}
                </strong>
                <span className="rapid-count-detail">
                  {rapidCounts.pending > 0 ? ` · ${rapidCounts.pending} ${t("pendents")}` : ""}
                  {rapidCounts.notFound > 0
                    ? ` · ${rapidCounts.notFound} ${t("no trobats")}`
                    : ""}
                  {rapidCounts.errors > 0 ? ` · ${rapidCounts.errors} ${t("errors")}` : ""}
                </span>
              </div>
              <div className="rapid-actions">
                <label className="field field--inline" htmlFor="rapid-ownership">
                  <span className="label">{t("Format")}</span>
                  <select
                    id="rapid-ownership"
                    className="input input--compact"
                    value={rapidOwnership}
                    onChange={(event) => setRapidOwnership(event.target.value as Ownership)}
                    disabled={busy || rapidProcessing}
                  >
                    <option value="physical">{t("Físic")}</option>
                    <option value="digital">{t("Digital")}</option>
                  </select>
                </label>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={toggleScanning}
                  disabled={busy}
                >
                  <IconCamera size={16} />
                  {scanning ? t("Atura la càmera") : t("Inicia l'escàner")}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  onClick={() =>
                    openManualFromRapid(
                      rapidFeed.find((entry) => entry.status === "not_found")?.code ??
                        rapidFeed[0]?.code ??
                        "",
                    )
                  }
                  disabled={busy || rapidProcessing}
                >
                  <IconEdit size={15} />
                  {t("Manual")}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  onClick={clearRapidSession}
                  disabled={rapidProcessing || rapidCounts.pending > 0}
                >
                  {t("Netejar")}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  onClick={() => handleRapidModeChange(false)}
                  disabled={modalBusy}
                >
                  {t("Tornar a l'alta")}
                </button>
              </div>
            </div>

            <Scanner
              id={`rapid-scanner-${mode}`}
              active={scanning}
              continuous
              onClose={() => setScanning(false)}
              onDetected={(detected) => handleRapidDetected(detected)}
            />

            <div className="rapid-feed-wrap">
              <div className="rapid-feed-head">
                <h3 className="section-title">{t("Cua d'escaneig")}</h3>
                <span className="hint">
                  {t(
                    "Cada lectura s'afegeix sola i la càmera continua oberta per al següent.",
                  )}
                </span>
              </div>
              {rapidFeed.length === 0 ? (
                <p className="hint">
                  {t(
                    "Esperant el primer codi… Prem «Inicia l'escàner» i apunta la càmera al codi de barres.",
                  )}
                </p>
              ) : (
                <ul className="scan-feed">
                  {rapidFeed.map((entry) => (
                    <li key={entry.key} className={`scan-feed-item scan-feed-item--${entry.status}`}>
                      <span className="scan-feed-status">
                        {entry.status === "pending"
                          ? t("Pendent")
                          : entry.status === "added"
                            ? t("Afegit")
                            : entry.status === "not_found"
                              ? t("No trobat")
                              : t("Error")}
                      </span>
                      <span className="scan-feed-body">
                        <strong>{entry.title ?? entry.code}</strong>
                        <small>
                          {entry.title ? `${entry.code} · ${entry.subtitle}` : entry.subtitle}
                        </small>
                      </span>
                      {entry.status === "not_found" ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-small"
                          onClick={() => openManualFromRapid(entry.code)}
                        >
                          {t("Manual")}
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : (
          <div className="modal-body add-flow-body">
            <SegmentedControl
              ariaLabel={t("Mètode d'alta")}
              value={entryMode}
              onChange={changeEntryMode}
              options={[
                { value: "code", label: t("Codi de barres") },
                { value: "name", label: t("Per nom") },
                { value: "manual", label: t("Manual") },
              ]}
            />

            {error ? (
              <div className="error-banner" role="alert">
                {error}
              </div>
            ) : null}

            {entryMode === "code" ? (
              <>
                <form className="lookup-form" onSubmit={handleLookupSubmit}>
                  <div className="field">
                    <label className="label" htmlFor={`barcode-input-${mode}`}>
                      {t("EAN / UPC / codi de títol")}
                    </label>
                    <div className="lookup-row">
                      <input
                        id={`barcode-input-${mode}`}
                        className="input mono"
                        autoComplete="off"
                        autoCapitalize="characters"
                        spellCheck={false}
                        placeholder={t("Ex. 5021290092723 o SLES-53044")}
                        value={code}
                        onChange={(event) => setCode(event.target.value)}
                        disabled={busy || scanning}
                      />
                      <button
                        type="button"
                        className={`btn btn-secondary scan-btn ${scanning ? "is-active" : ""}`}
                        onClick={toggleScanning}
                        disabled={busy}
                        aria-pressed={scanning}
                        aria-expanded={scanning}
                        aria-controls={`scanner-${mode}`}
                      >
                        <IconCamera size={16} />
                        {scanning ? t("Tancar") : t("Escanejar")}
                      </button>
                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={busy || scanning || !code.trim()}
                      >
                        {busy && !preview && !manual ? t("Buscant…") : t("Buscar")}
                      </button>
                    </div>
                    <p className="hint">
                      {t(
                        "Accepta EAN-13, UPC-A, EAN-8, GTIN-14 o codis de títol com SLES-53044 / SLUS-20872. Primer es consulta el catàleg local compartit; només si no hi és es crida al proveïdor extern.",
                      )}
                    </p>
                    <div className="scan-options">
                      <label className="check-inline">
                        <input
                          type="checkbox"
                          checked={rapidMode}
                          onChange={(event) => handleRapidModeChange(event.target.checked)}
                          disabled={busy}
                        />
                        <span>{t("Escaneig ràpid (afegeix sol i continua amb el següent)")}</span>
                      </label>
                    </div>
                  </div>
                </form>

                <Scanner
                  id={`scanner-${mode}`}
                  active={scanning}
                  onClose={() => setScanning(false)}
                  onDetected={(detected) => {
                    setScanning(false);
                    setCode(detected);
                    void runLookup(detected);
                  }}
                />

                {preview ? (
                  <div className="result-card">
                    <div className="result-head">
                      <div>
                        <p className="page-eyebrow">
                          {preview.cached
                            ? t("Trobat a la cau local")
                            : t("Obtingut d'un proveïdor extern")}
                        </p>
                        <h3 className="result-title">{preview.game.name}</h3>
                        {preview.product && preview.product.title !== preview.game.name ? (
                          <p className="result-sub">{preview.product.title}</p>
                        ) : null}
                      </div>
                      <div className="inline-badges">
                        {preview.verified ? (
                          <span className="badge">{t("Verificat")}</span>
                        ) : (
                          <span className="badge badge--muted">
                            {t("{confidence}% confiança", { confidence: preview.confidence })}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="inline-badges">
                      <span className="badge">
                        {t(
                          canonicalizePlatform(
                            preview.product?.platform ?? preview.titleCode?.platform,
                          ) ?? "Plataforma desconeguda",
                        )}
                      </span>
                      {preview.product?.region ?? preview.titleCode?.region ? (
                        <span className="badge badge--muted">
                          {preview.product?.region ?? preview.titleCode?.region}
                        </span>
                      ) : null}
                      {preview.product?.edition ? (
                        <span className="badge badge--muted">{preview.product.edition}</span>
                      ) : null}
                      <span className="badge badge--muted mono">
                        {preview.product?.code ?? preview.titleCode?.code ?? preview.code}
                      </span>
                    </div>
                    <p className="source-line">
                      {t("Font: {source} · {codeLabel}", {
                        source: sourceLabel(preview.source, t),
                        codeLabel: preview.titleCode
                          ? t("Codi de títol {code}", { code: preview.titleCode.code })
                          : `GTIN ${preview.gtin ?? ""}`,
                      })}
                    </p>

                    <div className="form-grid">
                      {!isWishlist ? (
                        <>
                          <div className="field">
                            <label className="label" htmlFor="preview-ownership">
                              {t("Format")}
                            </label>
                            <select
                              id="preview-ownership"
                              className="input"
                              value={previewFields.ownership}
                              onChange={(event) =>
                                setPreviewFields({
                                  ...previewFields,
                                  ownership: event.target.value as Ownership,
                                })
                              }
                            >
                              <option value="physical">{t("Físic")}</option>
                              <option value="digital">{t("Digital")}</option>
                            </select>
                          </div>
                          <div className="field">
                            <label className="label" htmlFor="preview-condition">
                              {t("Condició")}
                            </label>
                            <select
                              id="preview-condition"
                              className="input"
                              value={previewFields.condition}
                              onChange={(event) =>
                                setPreviewFields({ ...previewFields, condition: event.target.value })
                              }
                            >
                              <option value="">{t("No especificada")}</option>
                              {CONDITIONS.map((condition) => (
                                <option key={condition} value={condition}>
                                  {t(condition)}
                                </option>
                              ))}
                            </select>
                          </div>
                          {previewFields.ownership === "physical" ? (
                            <div className="field">
                              <label className="label" htmlFor="preview-region">
                                {t("Regió")}
                              </label>
                              <input
                                id="preview-region"
                                className="input"
                                type="text"
                                list="region-options"
                                placeholder={t("PAL ES, US, JP…")}
                                value={previewFields.region}
                                onChange={(event) => {
                                  const region = event.target.value;
                                  setPreviewFields({ ...previewFields, region });
                                  setPreferredRegion(region);
                                }}
                              />
                            </div>
                          ) : null}
                        </>
                      ) : null}
                      <div className={`field ${isWishlist ? "" : "span-2"}`}>
                        <label className="label" htmlFor="preview-notes">
                          {t("Notes")}
                        </label>
                        <input
                          id="preview-notes"
                          className="input"
                          type="text"
                          placeholder={
                            isWishlist
                              ? t("Prioritat, preu objectiu, botiga on el vas veure…")
                              : t("Edició, botiga, estat de la caixa…")
                          }
                          value={previewFields.notes}
                          onChange={(event) =>
                            setPreviewFields({ ...previewFields, notes: event.target.value })
                          }
                        />
                      </div>
                    </div>

                    <div className="result-actions">
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => void addPreview()}
                        disabled={busy}
                        aria-busy={busy || undefined}
                      >
                        {busy ? <span className="button-spinner" aria-hidden="true" /> : null}
                        {busy
                          ? t("Afegint…")
                          : isWishlist
                            ? t("Afegir a desitjos")
                            : t("Afegir a la biblioteca")}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={reset}
                        disabled={busy}
                      >
                        {t("Cancel·lar")}
                      </button>
                    </div>
                  </div>
                ) : null}
              </>
            ) : null}

            {entryMode === "name" ? (
              <>
                <form className="lookup-form" onSubmit={runSearch}>
                  <div className="field">
                    <label className="label" htmlFor={`name-input-${mode}`}>
                      {t("Nom del joc")}
                    </label>
                    <div className="lookup-row">
                      <input
                        id={`name-input-${mode}`}
                        className="input"
                        type="search"
                        autoComplete="off"
                        placeholder={t("Ex. Zelda, Forspoken, Black Ops 4…")}
                        value={searchQuery}
                        onChange={(event) => setSearchQuery(event.target.value)}
                        disabled={searching || busy}
                      />
                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={searching || busy || searchQuery.trim().length < 2}
                      >
                        {searching ? t("Buscant…") : t("Buscar")}
                      </button>
                    </div>
                  </div>
                  <div className="field">
                    <label className="label" htmlFor={`search-platform-${mode}`}>
                      {t("Plataforma (opcional)")}
                    </label>
                    <select
                      id={`search-platform-${mode}`}
                      className="input"
                      value={searchPlatform}
                      onChange={(event) => {
                        const next = event.target.value;
                        setSearchPlatform(next);
                        if (next) setSelectedPlatform(next);
                      }}
                      disabled={searching || busy}
                    >
                      <option value="">{t("Qualsevol plataforma")}</option>
                      {PLATFORMS.map((platform) => (
                        <option key={platform} value={platform}>
                          {t(platform)}
                        </option>
                      ))}
                    </select>
                    <p className="hint">
                      {t(
                        "Es consulta primer el catàleg LaunchBox offline; si no hi ha resultats, IGDB (si està configurat).",
                      )}
                    </p>
                  </div>
                </form>

                {searching ? <InlineLoading label={t("Buscant…")} /> : null}

                {searchResults.length > 0 ? (
                  <div
                    className="search-results"
                    role="group"
                    aria-label={t("Resultats de la cerca")}
                  >
                    {searchResults.map((candidate) => {
                      const key = `${candidate.source}:${candidate.externalId}`;
                      const isSelected =
                        selected !== null &&
                        selected.source === candidate.source &&
                        selected.externalId === candidate.externalId;
                      return (
                        <button
                          key={key}
                          type="button"
                          className={`search-result ${isSelected ? "is-active" : ""}`}
                          aria-pressed={isSelected}
                          onClick={() => selectCandidate(candidate)}
                        >
                          <Cover
                            url={candidate.coverUrl}
                            name={candidate.name}
                            className="search-result-cover"
                          />
                          <span className="search-result-body">
                            <span className="search-result-title">{candidate.name}</span>
                            <span className="search-result-meta">
                              {[
                                candidate.platforms[0] ? t(candidate.platforms[0]) : null,
                                candidate.releaseDate?.slice(0, 4),
                                sourceLabel(candidate.source, t),
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          </span>
                          {isSelected ? <span className="badge">{t("Seleccionat")}</span> : null}
                        </button>
                      );
                    })}
                    {searchSource ? (
                      <p className="source-line">
                        {t("Resultats de: {source}", { source: sourceLabel(searchSource, t) })}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {selected ? (
                  <div className="result-card">
                    <div className="result-head">
                      <div className="result-with-cover">
                        <Cover
                          url={selected.coverUrl}
                          name={selected.name}
                          className="result-cover"
                        />
                        <div>
                          <p className="page-eyebrow">
                            {t("Seleccionat · {source}", {
                              source: sourceLabel(selected.source, t),
                            })}
                          </p>
                          <h3 className="result-title">{selected.name}</h3>
                          {selected.summary ? (
                            <p className="result-sub result-summary">{selected.summary}</p>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="inline-badges">
                      {selected.developer ? (
                        <span className="badge badge--muted">{selected.developer}</span>
                      ) : null}
                      {selected.releaseDate ? (
                        <span className="badge badge--muted">{selected.releaseDate}</span>
                      ) : null}
                      {selected.genres.slice(0, 3).map((genre) => (
                        <span key={genre} className="badge badge--muted">
                          {genre}
                        </span>
                      ))}
                    </div>

                    <div className="form-grid">
                      <div className="field">
                        <label className="label" htmlFor="selected-platform">
                          {t("Plataforma")}
                        </label>
                        <select
                          id="selected-platform"
                          className="input"
                          value={selectedPlatform}
                          onChange={(event) => setSelectedPlatform(event.target.value)}
                          disabled={busy}
                        >
                          {optionsForCandidate(selected).map((platform) => (
                            <option key={platform} value={platform}>
                              {t(platform)}
                            </option>
                          ))}
                        </select>
                        <p className="hint">
                          {t(
                            "Pots canviar-la a qualsevol plataforma, encara que la metadata en mostri una altra.",
                          )}
                        </p>
                      </div>
                      {!isWishlist ? (
                        <>
                          <div className="field">
                            <label className="label" htmlFor="selected-ownership">
                              {t("Format")}
                            </label>
                            <select
                              id="selected-ownership"
                              className="input"
                              value={previewFields.ownership}
                              onChange={(event) =>
                                setPreviewFields({
                                  ...previewFields,
                                  ownership: event.target.value as Ownership,
                                })
                              }
                              disabled={busy}
                            >
                              <option value="physical">{t("Físic")}</option>
                              <option value="digital">{t("Digital")}</option>
                            </select>
                          </div>
                          <div className="field">
                            <label className="label" htmlFor="selected-condition">
                              {t("Condició")}
                            </label>
                            <select
                              id="selected-condition"
                              className="input"
                              value={previewFields.condition}
                              onChange={(event) =>
                                setPreviewFields({
                                  ...previewFields,
                                  condition: event.target.value,
                                })
                              }
                              disabled={busy}
                            >
                              <option value="">{t("No especificada")}</option>
                              {CONDITIONS.map((condition) => (
                                <option key={condition} value={condition}>
                                  {t(condition)}
                                </option>
                              ))}
                            </select>
                          </div>
                          {previewFields.ownership === "physical" ? (
                            <div className="field">
                              <label className="label" htmlFor="selected-region">
                                {t("Regió")}
                              </label>
                              <input
                                id="selected-region"
                                className="input"
                                type="text"
                                list="region-options"
                                placeholder={t("PAL ES, US, JP…")}
                                value={previewFields.region}
                                onChange={(event) => {
                                  const region = event.target.value;
                                  setPreviewFields({ ...previewFields, region });
                                  setPreferredRegion(region);
                                }}
                                disabled={busy}
                              />
                            </div>
                          ) : null}
                        </>
                      ) : null}
                      <div className={`field ${isWishlist ? "" : "span-2"}`}>
                        <label className="label" htmlFor="selected-notes">
                          {t("Notes")}
                        </label>
                        <input
                          id="selected-notes"
                          className="input"
                          type="text"
                          placeholder={
                            isWishlist
                              ? t("Prioritat, preu objectiu, botiga on el vas veure…")
                              : t("Edició, botiga, estat de la caixa…")
                          }
                          value={previewFields.notes}
                          onChange={(event) =>
                            setPreviewFields({ ...previewFields, notes: event.target.value })
                          }
                          disabled={busy}
                        />
                      </div>
                    </div>

                    <div className="result-actions">
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => void addSelected()}
                        disabled={busy}
                        aria-busy={busy || undefined}
                      >
                        {busy ? <span className="button-spinner" aria-hidden="true" /> : null}
                        {busy
                          ? t("Afegint…")
                          : isWishlist
                            ? t("Afegir a desitjos")
                            : t("Afegir a la biblioteca")}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => {
                          setSelected(null);
                          setError(null);
                        }}
                        disabled={busy}
                      >
                        {t("Cancel·lar")}
                      </button>
                    </div>
                  </div>
                ) : null}
              </>
            ) : null}

            {entryMode === "manual" && manual ? (
              <form className="result-card manual-card" onSubmit={submitManual} aria-busy={busy}>
                <div className="result-head">
                  <div>
                    <p className="page-eyebrow">
                      {manualOrigin === "name"
                        ? t("Cap coincidència")
                        : manualOrigin === "manual"
                          ? t("Alta manual")
                          : t("Codi desconegut")}
                    </p>
                    <h3 className="result-title">{t("Afegir manualment")}</h3>
                    {manualOrigin === "name" ? (
                      <p className="result-sub">
                        {isWishlist
                          ? t(
                              "No hem trobat cap joc per aquest nom. El títol ja està omplert amb la cerca; el pots editar i completar la resta de dades. Es guardarà com a entrada a la teva llista de desitjos.",
                            )
                          : t(
                              "No hem trobat cap joc per aquest nom. El títol ja està omplert amb la cerca; el pots editar i completar la resta de dades. Es guardarà com a entrada a la biblioteca.",
                            )}
                      </p>
                    ) : manualOrigin === "code" ? (
                      <p className="result-sub">
                        {t("No hem trobat")}{" "}
                        <span className="mono">{manual.code || t("aquest codi")}</span>{" "}
                        {isWishlist
                          ? t(
                              "al catàleg local ni als proveïdors. Omple les dades i es guardarà com a entrada verificada a la teva llista de desitjos.",
                            )
                          : t(
                              "al catàleg local ni als proveïdors. Omple les dades i es guardarà com a entrada verificada.",
                            )}
                      </p>
                    ) : (
                      <p className="result-sub">
                        {t(
                          "Introdueix les dades del joc si no apareix al catàleg. Es desarà a la teva col·lecció.",
                        )}
                      </p>
                    )}
                  </div>
                </div>

                <div className="form-grid">
                  <div className="field">
                    <label className="label" htmlFor="manual-title">
                      {t("Títol *")}
                    </label>
                    <input
                      id="manual-title"
                      className="input"
                      type="text"
                      required
                      placeholder={t("Ex. Call of Duty: Black Ops 4")}
                      value={manual.title}
                      onChange={(event) => setManual({ ...manual, title: event.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label className="label" htmlFor="manual-platform">
                      {t("Plataforma")}
                    </label>
                    <input
                      id="manual-platform"
                      className="input"
                      type="text"
                      list="platform-options"
                      placeholder={t("PlayStation 5, Xbox One…")}
                      value={manual.platform}
                      onChange={(event) => setManual({ ...manual, platform: event.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label className="label" htmlFor="manual-code">
                      {t("Codi EAN/UPC o de títol")}
                    </label>
                    <input
                      id="manual-code"
                      className="input mono"
                      autoCapitalize="characters"
                      spellCheck={false}
                      placeholder={t("Opcional")}
                      value={manual.code}
                      onChange={(event) => setManual({ ...manual, code: event.target.value })}
                    />
                  </div>
                  {!isWishlist ? (
                    <>
                      <div className="field">
                        <label className="label" htmlFor="manual-ownership">
                          {t("Format")}
                        </label>
                        <select
                          id="manual-ownership"
                          className="input"
                          value={manual.ownership}
                          onChange={(event) =>
                            setManual({ ...manual, ownership: event.target.value as Ownership })
                          }
                        >
                          <option value="physical">{t("Físic")}</option>
                          <option value="digital">{t("Digital")}</option>
                        </select>
                      </div>
                      <div className="field">
                        <label className="label" htmlFor="manual-condition">
                          {t("Condició")}
                        </label>
                        <select
                          id="manual-condition"
                          className="input"
                          value={manual.condition}
                          onChange={(event) =>
                            setManual({ ...manual, condition: event.target.value })
                          }
                        >
                          <option value="">{t("No especificada")}</option>
                          {CONDITIONS.map((condition) => (
                            <option key={condition} value={condition}>
                              {t(condition)}
                            </option>
                          ))}
                        </select>
                      </div>
                      {manual.ownership === "physical" ? (
                        <div className="field">
                          <label className="label" htmlFor="manual-region">
                            {t("Regió")}
                          </label>
                          <input
                            id="manual-region"
                            className="input"
                            type="text"
                            list="region-options"
                            placeholder={t("PAL ES, US, JP…")}
                            value={manual.region}
                            onChange={(event) => {
                              const region = event.target.value;
                              setManual({ ...manual, region });
                              setPreferredRegion(region);
                            }}
                          />
                        </div>
                      ) : null}
                    </>
                  ) : null}
                  <div className={`field ${isWishlist ? "" : "span-2"}`}>
                    <label className="label" htmlFor="manual-notes">
                      {t("Notes")}
                    </label>
                    <input
                      id="manual-notes"
                      className="input"
                      type="text"
                      placeholder={t("Opcional")}
                      value={manual.notes}
                      onChange={(event) => setManual({ ...manual, notes: event.target.value })}
                    />
                  </div>
                </div>

                <div className="result-actions">
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={busy}
                    aria-busy={busy || undefined}
                  >
                    {busy ? <span className="button-spinner" aria-hidden="true" /> : null}
                    {busy
                      ? t("Afegint…")
                      : isWishlist
                        ? t("Afegir a desitjos")
                        : t("Afegir manualment")}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => changeEntryMode("code")}
                    disabled={busy}
                  >
                    {t("Cancel·lar")}
                  </button>
                </div>
              </form>
            ) : null}

            {entryMode === "code" && !preview ? (
              <div className="add-flow-tip">
                <IconPlus size={16} />
                <span>{t("Pots escanejar el codi amb la càmera o introduir-lo a mà.")}</span>
              </div>
            ) : null}
          </div>
        )}

        <datalist id="platform-options">
          {PLATFORMS.map((platform) => (
            <option key={platform} value={platform} />
          ))}
        </datalist>
        <datalist id="region-options">
          {REGIONS.map((region) => (
            <option key={region} value={region} />
          ))}
        </datalist>
      </div>
    </Modal>
  );
}
