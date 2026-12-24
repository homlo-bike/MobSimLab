import type { ReactNode } from "react";

/** Stroke icons drawn inline so they take the text colour. Decorative: always `aria-hidden`. */
function Icon({
  children,
  size = 20,
  className = "",
}: {
  children: ReactNode;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
    >
      {children}
    </svg>
  );
}

type P = { size?: number };
export const InfoIcon = (p: P) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v6M12 16.5v.5" />
  </Icon>
);
export const CloseIcon = (p: P) => (
  <Icon {...p}>
    <path d="M6 6l12 12M18 6 6 18" />
  </Icon>
);
export const MenuIcon = (p: P) => (
  <Icon {...p}>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </Icon>
);
export const PlusIcon = (p: P) => (
  <Icon {...p}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
);
export const SearchIcon = (p: P) => (
  <Icon {...p}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-4-4" />
  </Icon>
);
export const MoreIcon = (p: P) => (
  <Icon {...p}>
    <circle cx="5" cy="12" r="1.3" />
    <circle cx="12" cy="12" r="1.3" />
    <circle cx="19" cy="12" r="1.3" />
  </Icon>
);
export const LockIcon = (p: P) => (
  <Icon {...p}>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </Icon>
);
export const EyeIcon = (p: P) => (
  <Icon {...p}>
    <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" />
    <circle cx="12" cy="12" r="3" />
  </Icon>
);
/** Points to where reading starts, so it is mirrored in right-to-left languages. */
export const BackIcon = (p: P) => (
  <Icon {...p} className="rtl:-scale-x-100">
    <path d="m15 6-6 6 6 6" />
  </Icon>
);
export const ChevronDownIcon = (p: P) => (
  <Icon {...p}>
    <path d="m6 9 6 6 6-6" />
  </Icon>
);
export const UserIcon = (p: P) => (
  <Icon {...p}>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 21c1-4 4-6 8-6s7 2 8 6" />
  </Icon>
);
export const SlidersIcon = (p: P) => (
  <Icon {...p}>
    <path d="M4 6h16M4 12h16M4 18h10" />
  </Icon>
);
export const AgentIcon = (p: P) => (
  <Icon {...p}>
    <path d="M12 2v4M12 18v4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M2 12h4M18 12h4" />
  </Icon>
);
export const ShieldIcon = (p: P) => (
  <Icon {...p}>
    <path d="M12 3 4 7v6c0 4 3.5 7 8 8 4.5-1 8-4 8-8V7z" />
  </Icon>
);
export const GlobeIcon = (p: P) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18" />
  </Icon>
);
export const GithubIcon = (p: P) => (
  <Icon {...p}>
    <path d="M9 19c-4 1.5-4-2-6-2.5m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1-.3-3.4 1.3a11.6 11.6 0 0 0-6 0C6.8 1.3 5.8 1.6 5.8 1.6a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4.4 8c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21" />
  </Icon>
);
export const DocIcon = (p: P) => (
  <Icon {...p}>
    <path d="M4 4h12l4 4v12H4z" />
    <path d="M8 12h8M8 16h5" />
  </Icon>
);
export const LinkIcon = (p: P) => (
  <Icon {...p}>
    <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
  </Icon>
);
export const PlayIcon = (p: P) => (
  <Icon {...p}>
    <path d="M7 5v14l12-7z" />
  </Icon>
);
export const PenIcon = (p: P) => (
  <Icon {...p}>
    <path d="M4 20h4L19 9l-4-4L4 16z" />
  </Icon>
);
export const SchematicIcon = (p: P) => (
  <Icon {...p}>
    <path d="M3 17h6l6-10h6" />
    <circle cx="9" cy="17" r="2" />
    <circle cx="15" cy="7" r="2" />
  </Icon>
);
/** A folded map (the Story tab). */
export const StoryIcon = (p: P) => (
  <Icon {...p}>
    <path d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20z" />
    <path d="M9 4v13.5M15 6.5V20" />
  </Icon>
);
/** A drag handle: two columns of three dots. */
export const GripIcon = (p: P) => (
  <Icon {...p}>
    <circle cx="9" cy="6" r="1" fill="currentColor" />
    <circle cx="15" cy="6" r="1" fill="currentColor" />
    <circle cx="9" cy="12" r="1" fill="currentColor" />
    <circle cx="15" cy="12" r="1" fill="currentColor" />
    <circle cx="9" cy="18" r="1" fill="currentColor" />
    <circle cx="15" cy="18" r="1" fill="currentColor" />
  </Icon>
);
export const LayersIcon = (p: P) => (
  <Icon {...p}>
    <path d="m12 3 9 5-9 5-9-5z" />
    <path d="m3 13 9 5 9-5" />
  </Icon>
);
export const TableIcon = (p: P) => (
  <Icon {...p}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M3 10h18M9 10v10" />
  </Icon>
);
export const GearIcon = (p: P) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7 7 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z" />
  </Icon>
);
export const BusIcon = (p: P) => (
  <Icon {...p}>
    <rect x="4" y="3" width="16" height="15" rx="3" />
    <path d="M4 11h16M8 21v-3M16 21v-3" />
  </Icon>
);
export const CableIcon = (p: P) => (
  <Icon {...p}>
    <path d="M2 4l20 5" />
    <path d="M12 6.5V10" />
    <rect x="7" y="10" width="10" height="9" rx="2" />
    <path d="M7 14h10" />
  </Icon>
);
export const FerryIcon = (p: P) => (
  <Icon {...p}>
    <path d="M4 14h16l-2 4H6z" />
    <path d="M7 14V9h10v5M10 9V6h4v3" />
    <path d="M2 21c2 0 2-1 4-1s2 1 4 1 2-1 4-1 2 1 4 1 2-1 4-1" />
  </Icon>
);
export const HelpIcon = (p: P) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.3M12 17v.5" />
  </Icon>
);
/** A cargo tricycle: box in front on two wheels, rider's wheel behind. */
export const CargoBikeIcon = (p: P) => (
  <Icon {...p}>
    <rect x="2.5" y="8" width="8" height="6" rx="1" />
    <circle cx="5" cy="17.5" r="2.5" />
    <circle cx="19" cy="17.5" r="2.5" />
    <path d="M10.5 14h4l4.5 3.5M14.5 14l-1.5-6h2.5M13 8l-1.5-2.5" />
  </Icon>
);
export const BellIcon = (p: P) => (
  <Icon {...p}>
    <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" />
    <path d="M10 20.5a2 2 0 0 0 4 0" />
  </Icon>
);
export const UndoIcon = (p: P) => (
  <Icon {...p}>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
  </Icon>
);
export const RedoIcon = (p: P) => (
  <Icon {...p}>
    <path d="m15 14 5-5-5-5" />
    <path d="M20 9H10a6 6 0 0 0 0 12h3" />
  </Icon>
);
export const CameraIcon = (p: P) => (
  <Icon {...p}>
    <path d="M4 8h3l1.5-2h7L17 8h3v11H4z" />
    <circle cx="12" cy="13.5" r="3.5" />
  </Icon>
);
export const SatelliteIcon = (p: P) => (
  <Icon {...p}>
    <path d="m9 6 3-3 4 4-3 3M14 15l3-3 4 4-3 3" />
    <path d="m9.5 10.5 4 4M11 9l4 4-2 2-4-4z" />
    <path d="M5 15a4 4 0 0 0 4 4M3 15a6 6 0 0 0 6 6" />
  </Icon>
);
export const BoltIcon = (p: P) => (
  <Icon {...p}>
    <path d="M13 2 4 14h7l-1 8 9-12h-7z" />
  </Icon>
);
/* The vehicle picker of service lines: what a train is checked against (railways/TrainPicker.tsx). */
export const GaugeIcon = (p: P) => (
  <Icon {...p}>
    <path d="M7 3v18M17 3v18M7 8h10M7 16h10" />
  </Icon>
);
export const PlatformLengthIcon = (p: P) => (
  <Icon {...p}>
    <path d="M3 12h18M3 8v8M21 8v8M8 12v-2M13 12v-2" />
  </Icon>
);
export const StepIcon = (p: P) => (
  <Icon {...p}>
    <path d="M4 19h6v-6h6V7h4" />
  </Icon>
);
export const SoundIcon = (p: P) => (
  <Icon {...p}>
    <path d="M4 10v4h3l5 4V6L7 10z" />
    <path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" />
  </Icon>
);
export const PuzzleIcon = (p: P) => (
  <Icon {...p}>
    <path d="M5 7h3.5a2 2 0 1 1 4 0H16v3.5a2 2 0 1 1 0 4V18h-3.5a2 2 0 1 0-4 0H5v-3.5a2 2 0 1 0 0-4z" />
  </Icon>
);
export const ExternalIcon = (p: P) => (
  <Icon {...p}>
    <path d="M14 4h6v6M20 4l-9 9" />
    <path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
  </Icon>
);
export const CheckCircleIcon = (p: P) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="m8 12.5 2.8 2.8L16.5 9.5" />
  </Icon>
);
export const WarningIcon = (p: P) => (
  <Icon {...p}>
    <path d="M10.3 4.2 2.6 17.6A2 2 0 0 0 4.3 20.6h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z" />
    <path d="M12 9.5v4M12 16.8v.2" />
  </Icon>
);
export const ErrorIcon = (p: P) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="m9 9 6 6M15 9l-6 6" />
  </Icon>
);
export const SyncIcon = (p: P) => (
  <Icon {...p}>
    <path d="M20 11a8 8 0 0 0-14.6-4.5M4 13a8 8 0 0 0 14.6 4.5" />
    <path d="M5 3v4h4M19 21v-4h-4" />
  </Icon>
);

/* The map tools' buttons under the zoom and north buttons (map/MapTools.tsx). */
export const CreateLineIcon = (p: P) => (
  <Icon {...p}>
    <path d="M4 18c3 0 4-8 8-8M17 4v6m-3-3h6M4 18h.01" />
  </Icon>
);
export const SuggestIcon = (p: P) => (
  <Icon {...p}>
    <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.9V16h5v-.2c0-.8.4-1.5 1-1.9A6 6 0 0 0 12 3z" />
  </Icon>
);
export const SplitIcon = (p: P) => (
  <Icon {...p}>
    <path d="M3 12h7m4 0h7M10 7v10m4-10v10" />
  </Icon>
);
export const JoinIcon = (p: P) => (
  <Icon {...p}>
    <path d="M3 12h18M9 8l3 4-3 4m6-8-3 4 3 4" />
  </Icon>
);
export const AddPointIcon = (p: P) => (
  <Icon {...p}>
    <path d="M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11zM12 7v6m-3-3h6" />
  </Icon>
);
export const DrawAreaIcon = (p: P) => (
  <Icon {...p}>
    <path d="M4 18 9 6l8 3 3 9zM15 3l3 3" />
  </Icon>
);
export const ImportPlaceIcon = (p: P) => (
  <Icon {...p}>
    <path d="M12 3a9 9 0 1 0 9 9M12 3c-2.5 3-2.5 15 0 18M3 12h9m6-9v6m-3-3 3 3 3-3" />
  </Icon>
);
/** A folded map: a story chapter without a map view of its own. */
export const MapIcon = (p: P) => (
  <Icon {...p}>
    <path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14m6-12v14" />
  </Icon>
);
/** A folded map with a pin: a story chapter has its map view set. */
export const MapViewIcon = (p: P) => (
  <Icon {...p}>
    <path d="M3 6l6-2 6 2 6-2v6M3 6v14l6-2 4 1.3M9 4v14m6-12v4" />
    <path d="M18 21s-3.5-3-3.5-5.5a3.5 3.5 0 017 0C21.5 18 18 21 18 21z" />
    <circle cx="18" cy="15.5" r="1" />
  </Icon>
);
export const CommentPinIcon = (p: P) => (
  <Icon {...p}>
    <path d="M4 5h16v11H9l-5 4zM12 8v5m-2.5-2.5h5" />
  </Icon>
);
export const SelectIcon = (p: P) => (
  <Icon {...p}>
    <path d="M5 3l14 8-6 2-2 6z" />
  </Icon>
);
export const AddStationIcon = (p: P) => (
  <Icon {...p}>
    <path d="M4 20h16M7 20V9h10v11M12 4v3m-2-1.5h4" />
  </Icon>
);
export const PierIcon = (p: P) => (
  <Icon {...p}>
    <path d="M4 14h16M7 14v6m5-6v6m5-6v6M9 14V6l6 3-6 3" />
  </Icon>
);
export const ViaIcon = (p: P) => (
  <Icon {...p}>
    <path d="M4 19c4-1 5-6 8-7s5-5 8-6M12 12h.01" />
  </Icon>
);
export const SpeedZoneIcon = (p: P) => (
  <Icon {...p}>
    <path d="M4 6h16v12H4zM8 15l3-6 2 4 1-2 2 4" />
  </Icon>
);
export const HistoryIcon = (p: P) => (
  <Icon {...p}>
    <path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5" />
    <path d="M4 4v4.5h4.5M12 8v4l3 2" />
  </Icon>
);
export const UnplugIcon = (p: P) => (
  <Icon {...p}>
    <path d="m4 20 3-3M20 4l-3 3M3 3l18 18" />
    <path d="M9.5 6.5 11 5a4 4 0 0 1 5.7 0l2.3 2.3a4 4 0 0 1 0 5.7l-1.5 1.5M14.5 17.5 13 19a4 4 0 0 1-5.7 0L5 16.7a4 4 0 0 1 0-5.7l1.5-1.5" />
  </Icon>
);
export const KeyIcon = (p: P) => (
  <Icon {...p}>
    <circle cx="8" cy="15" r="4" />
    <path d="m11 12 8-8M16 7l2.5 2.5M14 9l2 2" />
  </Icon>
);
export const InboxIcon = (p: P) => (
  <Icon {...p}>
    <path d="M4 13 6.5 5h11L20 13v6H4z" />
    <path d="M4 13h4.5l1 2h5l1-2H20" />
  </Icon>
);
export const TrashIcon = (p: P) => (
  <Icon {...p}>
    <path d="M4 7h16M10 7V4.5h4V7M6 7l1 13h10l1-13" />
    <path d="M10 11v5M14 11v5" />
  </Icon>
);

/* The Sim Lab's saved simulation: stop it while it runs (features/sim-lab/SimLabTest.tsx). */
export const StopIcon = (p: P) => (
  <Icon {...p}>
    <rect x="6" y="6" width="12" height="12" rx="1.5" />
  </Icon>
);

/* Depot gates (features/depots): a gate on the outline with the way vehicles go through it. */
export const GateInIcon = (p: P) => (
  <Icon {...p}>
    <path d="M14 4h5v16h-5M3 12h10m-3-3 3 3-3 3" />
  </Icon>
);
export const GateOutIcon = (p: P) => (
  <Icon {...p}>
    <path d="M10 4H5v16h5M11 12h10m-3-3 3 3-3 3" />
  </Icon>
);
export const GateBothIcon = (p: P) => (
  <Icon {...p}>
    <path d="M12 3v4m0 10v4M3 9h18m-3-3 3 3-3 3M21 15H3m3-3-3 3 3 3" />
  </Icon>
);
export const CopyIcon = (p: P) => (
  <Icon {...p}>
    <rect x="8" y="8" width="12" height="12" rx="2" />
    <path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" />
  </Icon>
);
export const MoveIcon = (p: P) => (
  <Icon {...p}>
    <path d="M12 3v18M3 12h18M12 3 9.5 5.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5" />
  </Icon>
);
export const CheckIcon = (p: P) => (
  <Icon {...p}>
    <path d="m5 12.5 4.5 4.5L19 7" />
  </Icon>
);
/** The whole area as one zone: a shape filled to its edges. */
export const WholeAreaIcon = (p: P) => (
  <Icon {...p}>
    <path d="M4 18 9 6l8 3 3 9z" />
    <path d="M8 15l3-6M11 16l4-6M15 16l2-5" />
  </Icon>
);
/** Lay out automatically: a grid of bays. */
export const LayoutIcon = (p: P) => (
  <Icon {...p}>
    <rect x="3" y="4" width="18" height="16" rx="1.5" />
    <path d="M3 12h18M8 4v8m5-8v8m5-8v8M8 12v8m5-8v8m5-8v8" />
  </Icon>
);
/** Size to a fleet: a measuring frame. */
export const RulerIcon = (p: P) => (
  <Icon {...p}>
    <path d="M3 17 17 3l4 4L7 21zM7 13l2 2m1-5 2 2m1-5 2 2" />
  </Icon>
);
/** A bay angle: two lines meeting at an angle. */
export const AngleIcon = (p: P) => (
  <Icon {...p}>
    <path d="M4 20h16M4 20 15 5M9 20a6 6 0 0 0-1.5-4.4" />
  </Icon>
);
/** Vehicles one behind another in a lane. */
export const LaneIcon = (p: P) => (
  <Icon {...p}>
    <rect x="3" y="9" width="7" height="6" rx="1" />
    <rect x="14" y="9" width="7" height="6" rx="1" />
    <path d="M3 5h18M3 19h18" />
  </Icon>
);
/** A bus stop sign with a plus: add a stop. */
export const AddStopIcon = (p: P) => (
  <Icon {...p}>
    <path d="M8 21V11M4 3h8v8H4zM6.5 6h3M16 14v6m-3-3h6" />
  </Icon>
);
/** A garage with a door: a road depot. */
export const DepotIcon = (p: P) => (
  <Icon {...p}>
    <path d="M3 21V9l9-6 9 6v12M7 21v-7h10v7M7 17h10" />
  </Icon>
);
