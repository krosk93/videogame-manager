import { useEffect, useRef, useState } from "react";

interface Props {
  active: boolean;
  onDetected: (code: string) => void;
  onClose: () => void;
}

export function Scanner({ active, onDetected, onClose }: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const callbackRef = useRef(onDetected);
  callbackRef.current = onDetected;

  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;

    let cancelled = false;
    let stream: MediaStream | null = null;
    let timer: number | undefined;
    let detector: BarcodeDetector | null = null;

    async function start() {
      setError(null);

      if (typeof BarcodeDetector === "undefined") {
        setError(
          "Aquest navegador no suporta la lectura de codis amb càmera. En pots escriure el número manualment.",
        );
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setError("No s'ha pogut accedir a la càmera en aquest context.");
        return;
      }

      try {
        detector = new BarcodeDetector({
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

        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();

        const tick = async () => {
          if (cancelled || !video || !detector) return;
          try {
            const codes = await detector.detect(video);
            const value = codes.find((candidate) => candidate.rawValue)?.rawValue;
            if (value) {
              const digits = value.replace(/\D/g, "");
              if (digits) {
                callbackRef.current(digits);
                return;
              }
            }
          } catch {
            // Ignore transient frame decoding errors.
          }
          timer = window.setTimeout(() => void tick(), 250);
        };
        void tick();
      } catch {
        if (!cancelled) {
          setError("No s'ha pogut obrir la càmera. Cal permís i un context segur (HTTPS o localhost).");
        }
      }
    }

    void start();

    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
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
