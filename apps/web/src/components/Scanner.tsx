import { useEffect, useRef, useState } from "react";
import type { IScannerControls } from "@zxing/browser";
import type { DecodeHintType } from "@zxing/library";
import { useI18n } from "../i18n";

interface Props {
  id?: string;
  active: boolean;
  continuous?: boolean;
  onDetected: (code: string) => void | Promise<void>;
  onClose: () => void;
}

const GENERIC_ERROR_KEY = "No s'ha pogut obrir la càmera. Pots introduir el codi manualment.";
const PERMISSION_ERROR_KEY =
  "Permís de càmera denegat. Activa'l al navegador o introdueix el codi manualment.";
const INSECURE_ERROR_KEY =
  "La càmera necessita HTTPS o localhost. Pots introduir el codi manualment.";
const UNAVAILABLE_ERROR_KEY =
  "No hi ha cap càmera disponible en aquest dispositiu. Pots introduir el codi manualment.";
const SUCCESS_COOLDOWN_MS = 700;
const DUPLICATE_WINDOW_MS = 3000;

function cameraErrorKey(err: unknown): string | null {
  if (!err || typeof err !== "object" || !("name" in err)) return null;
  const name = String((err as { name?: unknown }).name ?? "");
  if (
    name === "NotAllowedError" ||
    name === "PermissionDeniedError" ||
    name === "SecurityError"
  ) {
    return PERMISSION_ERROR_KEY;
  }
  if (
    name === "NotFoundError" ||
    name === "DevicesNotFoundError" ||
    name === "OverconstrainedError"
  ) {
    return UNAVAILABLE_ERROR_KEY;
  }
  return null;
}

export function Scanner({ id, active, continuous = false, onDetected, onClose }: Props) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const callbackRef = useRef(onDetected);
  callbackRef.current = onDetected;

  const [errorKey, setErrorKey] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;

    let cancelled = false;
    let singleDone = false;
    let stream: MediaStream | null = null;
    let zxingControls: IScannerControls | null = null;
    let timer: number | undefined;
    let resumeTimer: number | undefined;
    let lastCode = "";
    let lastAt = 0;
    let paused = false;

    if (typeof window !== "undefined" && window.isSecureContext === false) {
      setErrorKey(INSECURE_ERROR_KEY);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorKey(UNAVAILABLE_ERROR_KEY);
      return;
    }

    function stopStream() {
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
    }

    /** Returns true when the scanner should stop after this detection. */
    async function dispatch(digits: string): Promise<boolean> {
      if (cancelled) return true;
      if (continuous) {
        const now = Date.now();
        if (digits === lastCode && now - lastAt < DUPLICATE_WINDOW_MS) return false;
        lastCode = digits;
        lastAt = now;
        paused = true;
        window.clearTimeout(resumeTimer);
        resumeTimer = window.setTimeout(() => {
          paused = false;
        }, SUCCESS_COOLDOWN_MS);
        try {
          await callbackRef.current(digits);
        } catch {
          // The parent handles errors and keeps scanning.
        }
        return false;
      }

      if (singleDone) return true;
      singleDone = true;
      try {
        await callbackRef.current(digits);
      } catch {
        // Ignore callback errors.
      }
      return true;
    }

    async function startNative(): Promise<void> {
      const video = videoRef.current;
      if (!video) return;

      const detector = new BarcodeDetector({
        formats: ["ean_13", "upc_a", "upc_e", "ean_8"],
      });
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });

      if (cancelled) {
        stopStream();
        return;
      }

      video.srcObject = stream;
      await video.play();

      const tick = async () => {
        if (cancelled || singleDone) return;
        if (paused) {
          timer = window.setTimeout(() => void tick(), 120);
          return;
        }
        try {
          const codes = await detector.detect(video);
          const value = codes.find((candidate) => candidate.rawValue)?.rawValue;
          if (value) {
            const digits = value.replace(/\D/g, "");
            if (digits) {
              const stop = await dispatch(digits);
              if (stop || cancelled) return;
              timer = window.setTimeout(() => void tick(), SUCCESS_COOLDOWN_MS);
              return;
            }
          }
        } catch {
          // Ignore transient frame decoding errors.
        }
        timer = window.setTimeout(() => void tick(), 200);
      };
      void tick();
    }

    async function startZxingFallback(): Promise<void> {
      const video = videoRef.current;
      if (!video) return;

      const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType: HintType }] =
        await Promise.all([import("@zxing/browser"), import("@zxing/library")]);

      const hints = new Map<DecodeHintType, unknown>();
      hints.set(HintType.POSSIBLE_FORMATS, [
        BarcodeFormat.EAN_13,
        BarcodeFormat.EAN_8,
        BarcodeFormat.UPC_A,
        BarcodeFormat.UPC_E,
      ]);
      hints.set(HintType.TRY_HARDER, true);

      const reader = new BrowserMultiFormatReader(hints, {
        delayBetweenScanAttempts: 150,
        delayBetweenScanSuccess: 250,
      });

      const controls = await reader.decodeFromConstraints(
        {
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        },
        video,
        (result, _decodeError, scanControls) => {
          if (!result || cancelled || singleDone || paused) return;
          const digits = result.getText().replace(/\D/g, "");
          if (!digits) return;
          if (!continuous) {
            singleDone = true;
            scanControls.stop();
          }
          void dispatch(digits);
        },
      );

      if (cancelled) {
        controls.stop();
        return;
      }
      zxingControls = controls;
    }

    async function start() {
      setErrorKey(null);
      try {
        if (typeof BarcodeDetector !== "undefined") {
          try {
            await startNative();
            return;
          } catch (err) {
            stopStream();
            if (cancelled) return;
            const classified = cameraErrorKey(err);
            if (classified) {
              setErrorKey(classified);
              return;
            }
          }
        }
        // iOS Safari (and any browser where native BarcodeDetector fails) uses ZXing.
        try {
          await startZxingFallback();
        } catch (err) {
          if (!cancelled) {
            setErrorKey(cameraErrorKey(err) ?? GENERIC_ERROR_KEY);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setErrorKey(cameraErrorKey(err) ?? GENERIC_ERROR_KEY);
        }
      }
    }

    void start();

    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      if (resumeTimer !== undefined) window.clearTimeout(resumeTimer);
      stopStream();
      try {
        zxingControls?.stop();
      } catch {
        // Ignore cleanup errors.
      }
    };
  }, [active, continuous]);

  if (!active) return null;

  const error = errorKey ? t(errorKey) : null;

  return (
    <div id={id} className="scanner" role="region" aria-label={t("Escàner de codis de barres")}>
      <div className={`scanner-frame ${error ? "scanner-frame--error" : ""}`}>
        <video
          ref={videoRef}
          className="scanner-video"
          muted
          playsInline
          aria-label={t("Vista de la càmera per escanejar codis")}
        />
        <span className={`scanner-status ${error ? "is-error" : ""}`}>
          <span aria-hidden="true" />
          {error ? t("Càmera no disponible") : t("Càmera activa")}
        </span>
        {!error ? <div className="scanner-line" aria-hidden="true" /> : null}
      </div>
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : (
        <p className="hint">
          {continuous
            ? t("Escaneig ràpid actiu: apunta la càmera al següent codi sense tancar-la.")
            : t("Apunta la càmera al codi de barres de la caixa i mantén-lo dins el marc.")}
        </p>
      )}
      <button type="button" className="btn btn-secondary btn-small" onClick={onClose}>
        {t("Tancar escàner")}
      </button>
    </div>
  );
}
