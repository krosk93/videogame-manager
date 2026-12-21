import { useEffect, useState } from "react";
import { initials, placeholderTone, safeCoverUrl } from "../format";

interface Props {
  url: string | null | undefined;
  name: string;
  className?: string;
}

/**
 * Fixed-aspect cover slot with a local, deterministic fallback. Broken or
 * disallowed image URLs never leak into the DOM and never shift the layout.
 */
export function Cover({ url, name, className = "" }: Props) {
  const src = safeCoverUrl(url);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  return (
    <div
      className={`cover ${className}`.trim()}
      data-tone={placeholderTone(name)}
      aria-hidden="true"
    >
      {src && !failed ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="cover-initials">{initials(name)}</span>
      )}
    </div>
  );
}
