/** Pictogrammes au trait (24 × 24), couleur héritée du texte. */
type P = { size?: number; className?: string };

const base = (size = 20, className?: string) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  className,
  "aria-hidden": true,
});

export const SunIcon = ({ size, className }: P) => (
  <svg {...base(size, className)}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
);

export const CloudSunIcon = ({ size, className }: P) => (
  <svg {...base(size, className)}>
    <path d="M12 2v2M4.9 4.9l1.4 1.4M20 12h2M19.1 4.9l-1.4 1.4" />
    <path d="M15.9 13A4 4 0 0 0 8.1 11" />
    <path d="M13 22H7a5 5 0 1 1 4.9-6H13a3 3 0 0 1 0 6Z" />
  </svg>
);

export const CloudIcon = ({ size, className }: P) => (
  <svg {...base(size, className)}>
    <path d="M17.5 19H9a7 7 0 1 1 6.7-9h1.8a4.5 4.5 0 1 1 0 9Z" />
  </svg>
);

export const ShadeIcon = ({ size, className }: P) => (
  <svg {...base(size, className)}>
    <path d="M3 21h18M6 21V9l6-4 6 4v12" />
    <path d="M10 21v-5h4v5" />
  </svg>
);

export const MoonIcon = ({ size, className }: P) => (
  <svg {...base(size, className)}>
    <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
  </svg>
);

export const SearchIcon = ({ size, className }: P) => (
  <svg {...base(size, className)}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </svg>
);

export const CompassIcon = ({ size = 22, className }: P) => (
  <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
    <path d="M12 2l4 10H8z" fill="#f0465a" />
    <path d="M12 22l4-10H8z" fill="#968d7e" />
  </svg>
);

export const BenchIcon = ({ size, className }: P) => (
  <svg {...base(size, className)}>
    <path d="M4 10h16M4 14h16M6 14v5M18 14v5M6 10V6M18 10V6M5 6h14" />
  </svg>
);

export const DropIcon = ({ size, className }: P) => (
  <svg {...base(size, className)}>
    <path d="M12 3s6 6.6 6 11a6 6 0 0 1-12 0c0-4.4 6-11 6-11Z" />
  </svg>
);

export const TreeIcon = ({ size, className }: P) => (
  <svg {...base(size, className)}>
    <path d="M12 22v-6M8 16h8a4 4 0 0 0 1.2-7.8A5 5 0 0 0 7 7.5 4.3 4.3 0 0 0 8 16Z" />
  </svg>
);

export const GearIcon = ({ size, className }: P) => (
  <svg {...base(size, className)}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
  </svg>
);

export const LocateIcon = ({ size, className }: P) => (
  <svg {...base(size, className)}>
    <path d="M3 11 21 3l-8 18-2-8-8-2Z" />
  </svg>
);

export const HeartIcon = ({ size, className, filled }: P & { filled?: boolean }) => (
  <svg {...base(size, className)} fill={filled ? "currentColor" : "none"}>
    <path d="M19.5 12.6 12 20l-7.5-7.4A5 5 0 1 1 12 6a5 5 0 1 1 7.5 6.6Z" />
  </svg>
);

export const StarIcon = ({ size, className, filled }: P & { filled?: boolean }) => (
  <svg {...base(size, className)} fill={filled ? "currentColor" : "none"}>
    <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9L12 3Z" />
  </svg>
);

export const BackIcon = ({ size, className }: P) => (
  <svg {...base(size, className)}>
    <path d="M15 18 9 12l6-6" />
  </svg>
);

export const CloseIcon = ({ size, className }: P) => (
  <svg {...base(size, className)}>
    <path d="M18 6 6 18M6 6l12 12" />
  </svg>
);

/** Pictogramme de l'état d'ensoleillement. */
export function ExposureIcon({ state, size = 18 }: { state?: string; size?: number }) {
  switch (state) {
    case "sun":
      return <SunIcon size={size} />;
    case "partial":
      return <CloudSunIcon size={size} />;
    case "overcast":
      return <CloudIcon size={size} />;
    case "shade":
      return <ShadeIcon size={size} />;
    case "night":
      return <MoonIcon size={size} />;
    default:
      return <SunIcon size={size} />;
  }
}
