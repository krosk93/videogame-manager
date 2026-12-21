export function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="1" y="1" width="30" height="30" fill="#111827" stroke="#38e8ff" strokeWidth="2" />
      <rect x="1" y="1" width="4" height="4" fill="#ff4fd8" />
      <rect x="27" y="1" width="4" height="4" fill="#ff4fd8" />
      <rect x="1" y="27" width="4" height="4" fill="#ffd447" />
      <rect x="27" y="27" width="4" height="4" fill="#ffd447" />
      <rect x="7" y="10" width="4" height="12" fill="#f4f7ff" />
      <rect x="8" y="12" width="2" height="4" fill="#38e8ff" />
      <rect x="13" y="7" width="5" height="15" fill="#f4f7ff" />
      <rect x="14" y="9" width="3" height="4" fill="#ff4fd8" />
      <rect x="20" y="12" width="4" height="10" fill="#f4f7ff" />
      <rect x="21" y="14" width="2" height="3" fill="#ffd447" />
      <rect x="5" y="22" width="22" height="3" fill="#38e8ff" />
      <rect x="5" y="25" width="22" height="1" fill="#0d1220" />
    </svg>
  );
}
