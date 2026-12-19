import { useEffect, useRef, useState } from "react";
import type { IScannerControls } from "@zxing/browser";
import type { DecodeHintType } from "@zxing/library";

interface Props {
  active: boolean;
  onDetected: (code: string) => void;
  onClose: () => void;
}

const CAMERA_ERROR =
  "No s'ha pogut obrir la càmera. Cal permís i un context segur (HTTPS o localhost).";

export function Scanner({ active, onDetected, onClose }: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const callbackRef = useRef(onDetected);
  callbackRef.current = onDetected;

  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;

    let cancelled = false;
    let detected = false;
    let stream: MediaStream | null = null;
    let zxingControls: IScannerControls | null = null;
    let timer: number | undefined;

    if (!navigator.mediaDevices?.getUserMedia) {
      setError(CAMERA_ERROR);
      return;
    }

    function report(digits: string) {
      if (cancelled || detected) return;
      detected = true;
      callbackRef.current(digits);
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
        if (cancelled || !video) return;
        try {
          const codes = await detector.detect(video);
          const value = codes.find((candidate) => candidate.rawValue)?.rawValue;
          if (value) {
            const digits = value.replace(/\D/g, "");
            if (digits) {
              report(digits);
              return;
            }
          }
        } catch {
          // Ignore transient frame decoding errors.
        }
        timer = window.setTimeout(() => void tick(), 250);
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
        delayBetweenScanAttempts: 250,
        delayBetweenScanSuccess: 500,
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
          if (!result || cancelled || detected) return;
          const digits = result.getText().replace(/\D/g, "");
          if (!digits) return;
          scanControls.stop();
          report(digits);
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
        if (!cancelled) setError(CAMERA_ERROR);
      }
    }

    void start();

    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      try {
        zxingControls?.stop();
      } catch {
        // Ignore cleanup errors.
      }
    };
  }, [active]);

  if (!active) return null;

  return (
    <div className="scanner">
      <div className="scanner-frame">
        <video ref={videoRef} className="scanner-video" muted playsInline />
        <div className="scanner-line" aria-hidden="true" />
      </div>
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : (
        <p className="hint">Apunta la càmera al codi de barres de la caixa i mantén-lo dins el marc.</p>
      )}
      <button type="button" className="btn ghost" onClick={onClose}>
        Tancar escàner
      </button>
    </div>
  );
}
