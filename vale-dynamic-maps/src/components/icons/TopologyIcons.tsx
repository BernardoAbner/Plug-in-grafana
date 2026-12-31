import React from 'react';

export interface IconProps {
  size?: number;
  className?: string;
  color?: string;
  style?: React.CSSProperties;
}

const baseProps = (size: number, color?: string, className?: string, style?: React.CSSProperties) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: color ?? 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  className,
  style: { flexShrink: 0, display: 'inline-block', verticalAlign: 'middle', ...style },
  'aria-hidden': true as const,
});

/* ============================================================================
 * Equipamentos de Rede OT (estilo técnico NOC, legíveis em 28–32px)
 * ========================================================================== */

/** Core Switch L3: bloco de núcleo com setas bidirecionais cruzadas */
export const CoreSwitchIcon: React.FC<IconProps> = ({ size = 30, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <rect x="3" y="3" width="18" height="18" rx="3" />
    <path d="M8 12h8" />
    <path d="M12 8v8" />
    <path d="M10 9.5 12 7.5l2 2" />
    <path d="M10 14.5 12 16.5l2-2" />
    <path d="M9.5 10 7.5 12l2 2" />
    <path d="M14.5 10 16.5 12l-2 2" />
  </svg>
);

/** Distribution Switch: chassi com duas camadas e roteamento entre planos */
export const DistSwitchIcon: React.FC<IconProps> = ({ size = 28, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <rect x="3" y="4" width="18" height="6.5" rx="1.5" />
    <rect x="3" y="13.5" width="18" height="6.5" rx="1.5" />
    <path d="M7 7.25h4" />
    <path d="M16 7.25h1" />
    <path d="M7 16.75h1" />
    <path d="M11 16.75h1" />
    <path d="M15 16.75h2" />
    <path d="M9 10.5v3" />
    <path d="M15 10.5v3" />
  </svg>
);

/** Access Switch Industrial: chassi compacto com fileira de portas frontais */
export const AccessSwitchIcon: React.FC<IconProps> = ({ size = 28, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <rect x="2.5" y="7" width="19" height="10" rx="2" />
    <path d="M6 11v2" />
    <path d="M9 11v2" />
    <path d="M12 11v2" />
    <path d="M15 11v2" />
    <path d="M18 11.5v1" />
  </svg>
);

/** Torre / Antena de Rádio RF profissional com arcos de sinal */
export const RadioTowerIcon: React.FC<IconProps> = ({ size = 28, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <circle cx="12" cy="8.5" r="1.5" />
    <path d="M12 10v11" />
    <path d="M8.5 21h7" />
    <path d="M9.8 17.5h4.4" />
    <path d="M8.2 12.2a5.2 5.2 0 0 1 0-7.4" />
    <path d="M15.8 4.8a5.2 5.2 0 0 1 0 7.4" />
    <path d="M5.4 15a9 9 0 0 1 0-13" />
    <path d="M18.6 2a9 9 0 0 1 0 13" />
  </svg>
);

/** Dispositivo de Borda / Conector Industrial */
export const EdgeDeviceIcon: React.FC<IconProps> = ({ size = 16, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <rect x="5" y="5" width="14" height="14" rx="2" />
    <rect x="9" y="9" width="6" height="6" rx="1" />
    <path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3" />
  </svg>
);

/* ============================================================================
 * Ícones Semânticos e de UI (12–16px) — Zero Emojis
 * ========================================================================== */

export const AlertTriangleIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
    <path d="M12 9v4" />
    <path d="M12 17h.01" />
  </svg>
);

export const RootCauseIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <circle cx="12" cy="12" r="8" />
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
  </svg>
);

export const LockIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </svg>
);

export const UnlockIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 7.6-1.7" />
  </svg>
);

export const ClockIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </svg>
);

export const PlugIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <path d="M12 22v-5" />
    <path d="M9 8V2" />
    <path d="M15 8V2" />
    <path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
  </svg>
);

export const ExternalLinkIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <path d="M15 3h6v6" />
    <path d="M10 14 21 3" />
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
  </svg>
);

export const ArrowDownRightIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <path d="M6 5v9a2 2 0 0 0 2 2h10" />
    <path d="m14 12 4 4-4 4" />
  </svg>
);

export const CheckCircleIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <circle cx="12" cy="12" r="9" />
    <path d="m9 12 2 2 4-4" />
  </svg>
);

export const XCircleIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <circle cx="12" cy="12" r="9" />
    <path d="m15 9-6 6" />
    <path d="m9 9 6 6" />
  </svg>
);

export const CloseIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </svg>
);

export const XIcon: React.FC<IconProps> = CloseIcon;

export const PinIcon: React.FC<IconProps> = ({ size = 12, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <path d="M12 17v5" />
    <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
  </svg>
);

export const HelpCircleIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <circle cx="12" cy="12" r="9" />
    <path d="M9.5 9.2a2.6 2.6 0 0 1 5 .9c0 1.7-2.5 2.2-2.5 3.4" />
    <path d="M12 17h.01" />
  </svg>
);

export const SunIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4" />
  </svg>
);

export const MoonIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z" />
  </svg>
);

export const MaximizeIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <path d="M8 3H5a2 2 0 0 0-2 2v3" />
    <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
    <path d="M3 16v3a2 2 0 0 0 2 2h3" />
    <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
  </svg>
);

export const MinimizeIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <path d="M8 3v3a2 2 0 0 1-2 2H3" />
    <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
    <path d="M3 16h3a2 2 0 0 1 2 2v3" />
    <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
  </svg>
);

export const RingIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <circle cx="12" cy="12" r="8" />
    <circle cx="12" cy="4" r="1.5" />
    <circle cx="19" cy="15.5" r="1.5" />
    <circle cx="5" cy="15.5" r="1.5" />
  </svg>
);

export const BranchIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <circle cx="12" cy="5" r="2" />
    <circle cx="6" cy="19" r="2" />
    <circle cx="18" cy="19" r="2" />
    <path d="M12 7v4l-6 6" />
    <path d="M12 11l6 6" />
  </svg>
);

export const SignalIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <circle cx="12" cy="12" r="1.5" />
    <path d="M8.5 8.5a5 5 0 0 0 0 7" />
    <path d="M15.5 8.5a5 5 0 0 1 0 7" />
    <path d="M5.5 5.5a9 9 0 0 0 0 13" />
    <path d="M18.5 5.5a9 9 0 0 1 0 13" />
  </svg>
);

export const ChevronRightIcon: React.FC<IconProps> = ({ size = 13, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <path d="m9 18 6-6-6-6" />
  </svg>
);

export const ChevronDownIcon: React.FC<IconProps> = ({ size = 13, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <path d="m6 9 6 6 6-6" />
  </svg>
);

export const SearchIcon: React.FC<IconProps> = ({ size = 13, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </svg>
);

export const RouteIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <circle cx="6" cy="19" r="3" />
    <circle cx="18" cy="5" r="3" />
    <path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15" />
  </svg>
);

export const ArrowLeftIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <path d="M19 12H5" />
    <path d="m12 19-7-7 7-7" />
  </svg>
);

export const MapIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21" />
    <line x1="9" y1="3" x2="9" y2="18" />
    <line x1="15" y1="6" x2="15" y2="21" />
  </svg>
);

export const CopyIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <rect x="9" y="9" width="13" height="13" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

export const ChartLineIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <path d="M3 3v18h18" />
    <path d="m7 15 4-4 3 3 5-6" />
  </svg>
);

export const SidebarPanelIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <line x1="15" y1="3" x2="15" y2="21" />
  </svg>
);

export const WrenchIcon: React.FC<IconProps> = ({ size = 14, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76Z" />
  </svg>
);

export const ChevronLeftIcon: React.FC<IconProps> = ({ size = 13, color, className, style }) => (
  <svg {...baseProps(size, color, className, style)}>
    <path d="m15 18-6-6 6-6" />
  </svg>
);
