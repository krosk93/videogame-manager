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

const CAMERA_ERROR_KEY =
  "No s'ha pogut obrir la càmera. Cal permís i un context segur (HTTPS o localhost).";
const SUCCESS_COOLDOWN_MS = 700;
const DUPLICATE_WINDOW_MS = 3000;

export function Scanner({ id, active, continuous = false, onDetected, onClose }: Props) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const callbackRef = useRef(onDetected);
  callbackRef.current = onDetected;

  const [error, setError] = useState<string | null>(null);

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

    if (!navigator.mediaDevices?.getUserMedia) {
      setError(t(CAMERA_ERROR_KEY));
      return;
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
        stream.getTracks().forEach((track) => track.stop());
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
      setError(null);
      try {
        if (typeof BarcodeDetector !== "undefined") {
          try {
            await startNative();
            return;
          } catch {
            stream?.getTracks().forEach((track) => track.stop());
            stream = null;
            if (cancelled) return;
          }
        }
        // iOS Safari (and any browser where native BarcodeDetector fails) uses ZXing.
        await startZxingFallback();
      } catch {
        if (!cancelled) setError(t(CAMERA_ERROR_KEY));
      }
    }

    void start();

    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      if (resumeTimer !== undefined) window.clearTimeout(resumeTimer);
      stream?.getTracks().forEach((track) => track.stop());
      try {
        zxingControls?.stop();
      } catch {
        // Ignore cleanup errors.
      }
    };
  }, [active, continuous]);

  if (!active) return null;

  return (
    <div id={id} className="scanner" role="region" aria-label={t("Escàner de codis de barres")}>
      <div className="scanner-frame">
        <video
          ref={videoRef}
          className="scanner-video"
          muted
          playsInline
          aria-label={t("Vista de la càmera per escanejar codis")}
        />
        <span className={`scanner-status ${error ? "error" : ""}`}>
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
      <button type="button" className="btn ghost" onClick={onClose}>
        {t("Tancar escàner")}
      </button>
    </div>
  );
}
