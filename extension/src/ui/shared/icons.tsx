type IconProps = { className?: string };

const Svg = ({ className, strokeWidth = 2, children }: IconProps & { strokeWidth?: number; children: React.ReactNode }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} className={className}>
    {children}
  </svg>
);

export const CheckIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M20 6 9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const InfoIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <circle cx="12" cy="12" r="10" />
    <path d="M12 16v-4" strokeLinecap="round" />
    <circle cx="12" cy="8" r="1.25" fill="currentColor" stroke="none" />
  </Svg>
);

export const WarnIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" strokeLinejoin="round" />
    <path d="M12 9v4" strokeLinecap="round" />
    <circle cx="12" cy="17" r="1.25" fill="currentColor" stroke="none" />
  </Svg>
);

export const QuestionIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <circle cx="12" cy="12" r="10" />
    <path d="M9.5 9a2.5 2.5 0 0 1 4.9.75c0 1.5-2.15 1.9-2.4 3.25" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="12" cy="17" r="1.25" fill="currentColor" stroke="none" />
  </Svg>
);

export const ErrorIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <circle cx="12" cy="12" r="10" />
    <path d="m15 9-6 6M9 9l6 6" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const ChevronDownIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

// A circular arrow: undo a change (revert a scene, take a flag back).
export const RevertIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M3 12a9 9 0 1 0 2.64-6.36L3 8.3" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M3 3v5.3h5.3" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const TrashIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const SoundIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M11 5 6 9H3v6h3l5 4V5Z" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

// Outlined like the other icons, and centred in its box.
export const PlayIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M6.5 5v14l11-7-11-7Z" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const PauseIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M8 5v14M16 5v14" strokeLinecap="round" />
  </Svg>
);

export const BackIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M19 12H5M11 6l-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

// Two chain links: share a link.
export const LinkIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <path
      d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

// A heart: supporting PureStream.
export const HeartIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <path
      d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const CloseIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M18 6 6 18M6 6l12 12" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const EditIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <path
      d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931z"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const MuteIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M11 5 6 9H3v6h3l5 4V5Z" strokeLinecap="round" strokeLinejoin="round" />
    <path d="m16 9 6 6M22 9l-6 6" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const ClipboardIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <rect x="6" y="4" width="12" height="17" rx="2" />
    <rect x="9" y="2" width="6" height="3" rx="1" />
    <path d="M9 10h6M9 14h6M9 18h3" strokeLinecap="round" />
  </Svg>
);

export const BugIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M9 4a3 3 0 1 1 6 0" strokeLinecap="round" />
    <rect x="7" y="9" width="10" height="11" rx="5" />
    <path d="M3 12h4M17 12h4M5 6l2.5 2.5M19 6l-2.5 2.5M5 18l2.5-2.5M19 18l-2.5-2.5M12 9v11" strokeLinecap="round" />
  </Svg>
);

export const GearIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <path
      d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="12" cy="12" r="3" />
  </Svg>
);

export const ChevronRightIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="m9 18 6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const ChevronLeftIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="m15 18-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

// Opens a page in a new tab.
export const ExternalIcon = ({ className }: IconProps) => (
  <Svg className={className}>
    <path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);
