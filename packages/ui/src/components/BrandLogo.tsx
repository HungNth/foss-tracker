interface BrandLogoProps {
  size?: number;
  className?: string;
}

/** Canonical FOSS Tracker geometric vector emblem matching assets/brand/logo.svg. */
export function BrandLogo({ size = 32, className = "" }: BrandLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 128 128"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      data-testid="brand-logo"
      className={className}
    >
      <rect x="4" y="4" width="120" height="120" rx="28" fill="#141417" />
      <rect x="5" y="5" width="118" height="118" rx="27" stroke="#ffffff" strokeOpacity="0.14" strokeWidth="2" />
      <path d="M32 30H64L98 64L66 96L32 62V30Z" fill="#5b7cfa" />
      <path d="M32 30L64 30L81 47L49 79L32 62V30Z" fill="#7b96ff" />
      <circle cx="48" cy="46" r="7" fill="#141417" />
      <circle cx="94" cy="34" r="16" fill="#34c48b" fillOpacity="0.24" />
      <circle cx="94" cy="34" r="10" fill="#34c48b" />
    </svg>
  );
}
