export function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect x="1.5" y="1.5" width="29" height="29" rx="8" fill="url(#lg)" />
      <rect
        x="1.5"
        y="1.5"
        width="29"
        height="29"
        rx="8"
        stroke="rgba(255,255,255,0.18)"
      />
      <path
        d="M11.2 12.4h9.6a4.2 4.2 0 0 1 3.9 5.8l-1 2.4a2.1 2.1 0 0 1-3.4.8l-1.6-1.5h-5.4l-1.6 1.5a2.1 2.1 0 0 1-3.4-.8l-1-2.4a4.2 4.2 0 0 1 3.9-5.8Z"
        fill="#fff"
        fillOpacity=".94"
      />
      <rect x="10.4" y="15.2" width="4.1" height="1.3" rx=".65" fill="#5f45f0" />
      <rect x="11.8" y="13.8" width="1.3" height="4.1" rx=".65" fill="#5f45f0" />
      <circle cx="19.8" cy="15" r="1.05" fill="#5f45f0" />
      <circle cx="21.4" cy="16.8" r="1.05" fill="#5f45f0" />
      <defs>
        <linearGradient id="lg" x1="0" y1="0" x2="32" y2="32">
          <stop stopColor="#8466ff" />
          <stop offset="1" stopColor="#2fd0aa" />
        </linearGradient>
      </defs>
    </svg>
  );
}
