/**
 * Furniture's line icons: one 20x20 grid, 1.6 stroke, round joins. Drawn for
 * this app; nothing here is copied from another product.
 */
import type { ReactNode, SVGProps } from "react";

const P: Record<string, ReactNode> = {
  add: <path d="M10 4v12M4 10h12" />,
  board: (
    <>
      <path d="M3 8.5 12.5 5 17 7v4.5L7.5 15 3 13z" />
      <path d="M3 8.5 7.5 10.5 17 7M7.5 10.5V15" />
    </>
  ),
  parts: (
    <>
      <rect x="3.5" y="3.5" width="5.5" height="5.5" rx="1.2" />
      <rect x="11" y="3.5" width="5.5" height="5.5" rx="1.2" />
      <rect x="3.5" y="11" width="5.5" height="5.5" rx="1.2" />
      <rect x="11" y="11" width="5.5" height="5.5" rx="1.2" />
    </>
  ),
  params: (
    <>
      <path d="M4 6h7M15 6h1M4 14h1M9 14h7" />
      <circle cx="13" cy="6" r="2" />
      <circle cx="7" cy="14" r="2" />
    </>
  ),
  attach: (
    <>
      <rect x="2.5" y="11" width="15" height="5.5" rx="1.2" />
      <path d="M6 3.5 13.5 6 12 10.5 4.5 8z" />
      <path d="M8 10v1M12 10.5v.5" />
    </>
  ),
  move: <path d="M10 2.5v15M2.5 10h15M10 2.5 7.8 4.7M10 2.5l2.2 2.2M10 17.5l-2.2-2.2M10 17.5l2.2-2.2M2.5 10l2.2-2.2M2.5 10l2.2 2.2M17.5 10l-2.2-2.2M17.5 10l-2.2 2.2" />,
  rotate: (
    <>
      <path d="M15.5 7.5A6 6 0 1 0 16 11" />
      <path d="M16 3.5v4h-4" />
    </>
  ),
  pushpull: (
    <>
      <path d="M4 12.5h12v3.5H4z" />
      <path d="M10 10V3M7.5 5.5 10 3l2.5 2.5" />
    </>
  ),
  measure: (
    <>
      <path d="M2.8 12.6 12.6 2.8l4.6 4.6-9.8 9.8z" />
      <path d="M6 9.5 7.5 11M8.4 7.1l1.5 1.5M10.8 4.7l1.5 1.5" />
    </>
  ),
  xray: (
    <>
      <path d="M4 7.5 10 4l6 3.5v6L10 17l-6-3.5z" strokeDasharray="2 1.6" />
      <path d="M4 7.5 10 11l6-3.5M10 11v6" />
    </>
  ),
  tag: (
    <>
      <path d="M3.5 10.2V4.5a1 1 0 0 1 1-1h5.7l6.3 6.3-6.7 6.7z" />
      <circle cx="7" cy="7" r="1.2" />
    </>
  ),
  section: (
    <>
      <path d="M4 7.5 10 4l6 3.5v6L10 17l-6-3.5z" />
      <path d="M2.5 11.5 17.5 8.5" strokeWidth="2" />
    </>
  ),
  grid2d: (
    <>
      <rect x="3.5" y="3.5" width="13" height="13" rx="1.5" />
      <path d="M3.5 7.8h13M3.5 12.2h13M7.8 3.5v13M12.2 3.5v13" opacity="0.55" />
    </>
  ),
  dimension: (
    <>
      <path d="M3.5 6v8M16.5 6v8M3.5 10h13" />
      <path d="M5.5 8 3.5 10l2 2M14.5 8l2 2-2 2" />
    </>
  ),
  lookAt: (
    <>
      <rect x="5.5" y="5.5" width="9" height="9" rx="1" />
      <path d="M10 2.5v3M10 14.5v3M2.5 10h3M14.5 10h3" />
    </>
  ),
  turnLeft: (
    <>
      <path d="M5 9.5a6 6 0 1 1 1.7 4.6" />
      <path d="M2.8 6.6 5 9.6l3-2" />
    </>
  ),
  turnRight: (
    <>
      <path d="M15 9.5a6 6 0 1 0-1.7 4.6" />
      <path d="M17.2 6.6 15 9.6l-3-2" />
    </>
  ),
  cube: (
    <>
      <path d="M4 7 10 3.8 16 7v6.5L10 16.7 4 13.5z" />
      <path d="M4 7l6 3.2L16 7M10 10.2v6.5" />
    </>
  ),
  top: (
    <>
      <rect x="4" y="4" width="12" height="12" rx="1.5" />
      <path d="M4 8h12" />
    </>
  ),
  front: (
    <>
      <rect x="4" y="4" width="12" height="12" rx="1.5" />
      <path d="M4 12.5h12" />
    </>
  ),
  side: (
    <>
      <rect x="4" y="4" width="12" height="12" rx="1.5" />
      <path d="M12.5 4v12" />
    </>
  ),
  frame: <path d="M3.5 7V4.5a1 1 0 0 1 1-1H7M13 3.5h2.5a1 1 0 0 1 1 1V7M16.5 13v2.5a1 1 0 0 1-1 1H13M7 16.5H4.5a1 1 0 0 1-1-1V13" />,
  undo: (
    <>
      <path d="M7.5 5 4 8.5 7.5 12" />
      <path d="M4 8.5h7.5a4.5 4.5 0 0 1 0 9H9" />
    </>
  ),
  redo: (
    <>
      <path d="M12.5 5 16 8.5 12.5 12" />
      <path d="M16 8.5H8.5a4.5 4.5 0 0 0 0 9H11" />
    </>
  ),
  render: (
    <>
      <circle cx="10" cy="10" r="3.2" />
      <path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4" />
    </>
  ),
  help: (
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="M8 8a2 2 0 1 1 2.8 1.8c-.5.2-.8.7-.8 1.2v.5" />
      <circle cx="10" cy="14" r=".4" fill="currentColor" />
    </>
  ),
  menu: <path d="M3.5 5.5h13M3.5 10h13M3.5 14.5h13" />,
  cut: (
    <>
      <circle cx="6" cy="14" r="2.2" />
      <circle cx="14" cy="14" r="2.2" />
      <path d="M7.5 12.4 15 3.5M12.5 12.4 5 3.5" />
    </>
  ),
  mirror: (
    <>
      <path d="M10 3v14" strokeDasharray="1.8 1.8" />
      <path d="M7.5 6 3.5 14h4zM12.5 6l4 8h-4z" />
    </>
  ),
  print3d: (
    <>
      <path d="M3 17h14M4.5 17V3.5h11V17" />
      <path d="M8.5 3.5v3.2L10 8.5l1.5-1.8V3.5" />
      <path d="M7.5 17v-4.5h5V17" />
    </>
  ),
  duplicate: (
    <>
      <rect x="7" y="7" width="9.5" height="9.5" rx="1.5" />
      <path d="M13 7V4.5a1 1 0 0 0-1-1H4.5a1 1 0 0 0-1 1V12a1 1 0 0 0 1 1H7" />
    </>
  ),
  array: (
    <>
      <rect x="2.5" y="6" width="3.5" height="8" rx="0.8" />
      <rect x="8.25" y="6" width="3.5" height="8" rx="0.8" />
      <rect x="14" y="6" width="3.5" height="8" rx="0.8" />
    </>
  ),
  align: (
    <>
      <path d="M3.5 3v14" />
      <rect x="6" y="5" width="9" height="3.5" rx="0.8" />
      <rect x="6" y="11.5" width="6" height="3.5" rx="0.8" />
    </>
  ),
  distribute: (
    <>
      <path d="M3 3v14M17 3v14" />
      <rect x="7" y="6" width="2" height="8" rx="0.6" />
      <rect x="11" y="6" width="2" height="8" rx="0.6" />
    </>
  ),
  group: (
    <>
      <rect x="2.5" y="2.5" width="15" height="15" rx="2.5" strokeDasharray="2.2 1.8" />
      <rect x="5.5" y="5.5" width="4" height="4" rx="0.8" />
      <rect x="10.5" y="10.5" width="4" height="4" rx="0.8" />
    </>
  ),
  ungroup: (
    <>
      <rect x="3" y="3" width="6" height="6" rx="1" />
      <rect x="11" y="11" width="6" height="6" rx="1" />
      <path d="M12 4.5h3.5V8M8 15.5H4.5V12" />
    </>
  ),
  join: (
    <>
      <rect x="2.5" y="8" width="7.5" height="4" rx="0.8" />
      <rect x="10" y="3" width="4" height="14" rx="0.8" />
      <path d="M6 10h8" strokeDasharray="1.5 1.5" />
    </>
  ),
  hide: (
    <>
      <path d="M2.5 10s2.8-5 7.5-5 7.5 5 7.5 5-2.8 5-7.5 5-7.5-5-7.5-5z" />
      <path d="M4 16 16 4" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 10s2.8-5 7.5-5 7.5 5 7.5 5-2.8 5-7.5 5-7.5-5-7.5-5z" />
      <circle cx="10" cy="10" r="2.2" />
    </>
  ),
  isolate: (
    <>
      <circle cx="10" cy="10" r="3" />
      <path d="M10 2.5v2.5M10 15v2.5M2.5 10H5M15 10h2.5" />
    </>
  ),
  trash: (
    <>
      <path d="M4 5.5h12M8 5.5V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M5.5 5.5l.8 10.6a1 1 0 0 0 1 .9h5.4a1 1 0 0 0 1-.9l.8-10.6" />
    </>
  ),
  floor: (
    <>
      <path d="M3 16.5h14" />
      <path d="M10 3.5v9M7 9.5l3 3 3-3" />
    </>
  ),
  sketch: (
    <>
      <path d="M3.5 15.5c2-5 4-1 6-5s4-4 7-6" />
      <circle cx="3.5" cy="15.5" r="1.2" />
      <circle cx="16.5" cy="4.5" r="1.2" />
    </>
  ),
  wizard: (
    <>
      <path d="M4 16 13 7M11.5 5.5l3 3" />
      <path d="M15 2.5v2M14 3.5h2M5.5 3v2M4.5 4h2M16 11v2M15 12h2" />
    </>
  ),
  chevron: <path d="m7.5 5 5 5-5 5" />,
  chevronDown: <path d="m5 7.5 5 5 5-5" />,
  close: <path d="M5 5l10 10M15 5 5 15" />,
  file: (
    <>
      <path d="M5 2.5h6.5L15 6v11.5H5z" />
      <path d="M11.5 2.5V6H15" />
    </>
  ),
  plan: (
    <>
      <path d="M5 2.5h10v15H5z" />
      <path d="M7.5 6h5M7.5 9h5M7.5 12h3" />
    </>
  ),
  wrench: <path d="M12.5 3a4 4 0 0 0-3.8 5.3L3.5 13.5a1.6 1.6 0 0 0 2.3 2.3L11 10.6A4 4 0 0 0 16.3 6l-2.4 2.4-2.1-.4-.4-2.1L13.8 3.5c-.4-.3-.8-.5-1.3-.5z" />,
  check: <path d="m4.5 10.5 3.5 3.5 7.5-8" />,
  library: (
    <>
      <path d="M4 3.5v13M7.5 3.5v13" />
      <path d="m11 4 3.8 12.2" />
    </>
  ),
  dot: <circle cx="10" cy="10" r="2.5" fill="currentColor" />,
  moon: <path d="M15.5 12.2A6.2 6.2 0 0 1 7.8 4.5a6.2 6.2 0 1 0 7.7 7.7z" />,
  sun: (
    <>
      <circle cx="10" cy="10" r="3.2" />
      <path d="M10 2.5v1.6M10 15.9v1.6M2.5 10h1.6M15.9 10h1.6M4.7 4.7l1.1 1.1M14.2 14.2l1.1 1.1M4.7 15.3l1.1-1.1M14.2 5.8l1.1-1.1" />
    </>
  ),
  appearance: (
    <>
      <circle cx="10" cy="10" r="6.5" />
      <path d="M10 3.5v13a6.5 6.5 0 0 0 0-13z" fill="currentColor" />
    </>
  ),
  box: (
    <>
      <path d="M10 3 16.5 6.5v7L10 17l-6.5-3.5v-7z" />
      <path d="M3.5 6.5 10 10l6.5-3.5M10 10v7" />
    </>
  ),
  cylinder: (
    <>
      <ellipse cx="10" cy="5.5" rx="5.5" ry="2.2" />
      <path d="M4.5 5.5v9c0 1.2 2.5 2.2 5.5 2.2s5.5-1 5.5-2.2v-9" />
    </>
  ),
  roundEdge: <path d="M4 16.5V10a6 6 0 0 1 6-6h6.5M4 16.5h12.5V4" strokeDasharray="0" />,
  smooth: <path d="M2.5 13.5c2.5-6 4.5-6 7.5 0s5 6 7.5 0" />,
  fit: (
    <>
      <path d="M3 4.5h7v11H3z" />
      <path d="M10 8h7.5M10 12h7.5" />
      <path d="m13 6 2 2-2 2" />
    </>
  ),
  pointer: <path d="M5 3.5v12l3.4-3.2 2.4 5 2.1-1-2.4-4.9H15z" />,
  line: (
    <>
      <path d="M4.5 15.5 15.5 4.5" />
      <circle cx="4.5" cy="15.5" r="1.3" />
      <circle cx="15.5" cy="4.5" r="1.3" />
    </>
  ),
  rect: <rect x="3.5" y="5" width="13" height="10" rx="0.6" />,
  circle: (
    <>
      <circle cx="10" cy="10" r="6.2" />
      <path d="M10 10h6.2" />
    </>
  ),
  curve: (
    <>
      <path d="M3.5 15c2-7 4.5-8.5 6.5-5s4.5 2 6.5-5" />
      <circle cx="3.5" cy="15" r="1.1" />
      <circle cx="16.5" cy="5" r="1.1" />
    </>
  ),
  hole: (
    <>
      <path d="M3 7.5 10 4.5l7 3v5l-7 3-7-3z" />
      <ellipse cx="10" cy="7.6" rx="2.4" ry="1.1" />
      <path d="M7.6 7.6v3.2M12.4 7.6v3.2" strokeDasharray="1.2 1.4" />
    </>
  ),
  holeRow: (
    <>
      <rect x="3" y="7" width="14" height="6" rx="0.8" />
      <circle cx="6.5" cy="10" r="1" />
      <circle cx="10" cy="10" r="1" />
      <circle cx="13.5" cy="10" r="1" />
    </>
  ),
  taper: <path d="M6 3.5h8l-2.5 13h-3z" />,
  miter: <path d="M3.5 6.5h13l-5 7h-8z" />,
  notch: <path d="M3.5 6h4v3.5h5V6h4v8h-13z" />,
  dado: <path d="M3 7h5.5v3h3V7H17v6.5H3z" />,
  groove: (
    <>
      <path d="M3 6.5h14v7H3z" />
      <path d="M3 9.2h14M3 10.8h14" />
    </>
  ),
  rabbet: <path d="M3.5 6.5H13v3h3.5v4h-13z" />,
  arc: <path d="M3 6.5h14v7h-2.5c-.6-2.6-2.4-4-4.5-4s-3.9 1.4-4.5 4H3z" />,
  chamfer: <path d="M4 16V8l4-4h8" />,
  /** A box with one corner brought down: moving points. */
  vertex: (
    <>
      <path d="M3.5 7.5 10 4.5l6.5 3v6.5L10 17l-6.5-3z" />
      <path d="M3.5 7.5 10 10.5l6.5-3M10 10.5V17" opacity=".55" />
      <circle cx="16.5" cy="7.5" r="1.9" fill="currentColor" />
    </>
  ),
  fillet: <path d="M4 16V9.5A5.5 5.5 0 0 1 9.5 4H16" />,
  editPart: (
    <>
      <path d="M3 8.5 10 5.5l5 2" />
      <path d="M3 8.5v5l7 3V11.5zM10 11.5l1.8-.8" />
      <path d="m12.5 14.5 5-5-1.6-1.6-5 5-.5 2.1z" />
    </>
  ),
  copyTo: (
    <>
      <rect x="3" y="3" width="9" height="9" rx="1.2" />
      <path d="M8 15.5h8.5V7" />
      <path d="m14 13.5 2.5 2-2.5 2" />
    </>
  ),
  warn: (
    <>
      <path d="M10 3.2 17.5 16.3H2.5z" />
      <path d="M10 8v3.6M10 13.8v.2" />
    </>
  ),
};

export type IconName = keyof typeof P;

export function Icon({ name, size = 18, ...rest }: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 20 20"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="icon"
      {...rest}
    >
      {P[name]}
    </svg>
  );
}
