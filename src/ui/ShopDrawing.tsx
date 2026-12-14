import { useMemo } from "react";
import { busyRanges, lengthMap, partDrawing, type Seg, type View } from "../core/drawing";
import { describeFeature, type Dims, type Feature } from "../core/features";
import { formatLength, inches } from "../core/units";
import { useShapesReady } from "../scene/PartMesh";

const MAX_WIDTH = 880;
const ML = 64; // room for the width and thickness dimensions
const G = 46; // gap between views
const MR = 30;
const MB = 56;

const fl = (inch: number) => formatLength(inches(inch));

function Dim({ x1, y1, x2, y2, label, side = -1 }: { x1: number; y1: number; x2: number; y2: number; label: string; side?: 1 | -1 }) {
  const vertical = Math.abs(x1 - x2) < 0.5;
  const a = 4;
  if (vertical) {
    const x = x1;
    return (
      <g className="dim">
        <line x1={x} y1={y1} x2={x} y2={y2} />
        <path d={`M${x - a / 1.5},${y1 + a * 1.6} L${x},${y1} L${x + a / 1.5},${y1 + a * 1.6}`} />
        <path d={`M${x - a / 1.5},${y2 - a * 1.6} L${x},${y2} L${x + a / 1.5},${y2 - a * 1.6}`} />
        <text x={x + side * 5} y={(y1 + y2) / 2} transform={`rotate(-90 ${x + side * 5} ${(y1 + y2) / 2})`} textAnchor="middle" dy={side < 0 ? 0 : 9}>
          {label}
        </text>
      </g>
    );
  }
  const y = y1;
  return (
    <g className="dim">
      <line x1={x1} y1={y} x2={x2} y2={y} />
      <path d={`M${x1 + a * 1.6},${y - a / 1.5} L${x1},${y} L${x1 + a * 1.6},${y + a / 1.5}`} />
      <path d={`M${x2 - a * 1.6},${y - a / 1.5} L${x2},${y} L${x2 - a * 1.6},${y + a / 1.5}`} />
      <text x={(x1 + x2) / 2} y={y + (side < 0 ? -4 : 12)} textAnchor="middle">
        {label}
      </text>
    </g>
  );
}

function Lines({ view, x0, y0, s, mapU }: { view: View; x0: number; y0: number; s: number; mapU: (u: number) => number }) {
  const path = (segs: Seg[]) =>
    segs
      .map(([u1, w1, u2, w2]) => `M${(x0 + mapU(u1) * s).toFixed(2)},${(y0 + w1 * s).toFixed(2)}L${(x0 + mapU(u2) * s).toFixed(2)},${(y0 + w2 * s).toFixed(2)}`)
      .join("");
  return (
    <>
      <path className="hidden-line" d={path(view.hidden)} />
      <path className="visible-line" d={path(view.visible)} />
    </>
  );
}

/** A part's shop drawing: top, front and end views with sizes and numbered cuts. */
export function ShopDrawing({ dims, features }: { dims: Dims; features: Feature[] }) {
  const ready = useShapesReady();
  const data = useMemo(() => {
    if (!ready) return null;
    try {
      const drawing = partDrawing(dims, features);
      if (!drawing) return null;
      const [L, , W] = dims.map((x) => x / 64);
      const lm = L > 36 ? lengthMap(L, busyRanges(dims, features), Math.max(8, 2 * W), Math.max(2.5, W / 2)) : lengthMap(L, [], Infinity, 0);
      return { drawing, lm };
    } catch (e) {
      console.error("Couldn't make the drawing", e);
      return null;
    }
  }, [ready, dims, features]);

  if (!data) return <div className="muted small">Drawing…</div>;
  const { drawing, lm } = data;
  const [L, T, W] = dims.map((x) => x / 64);
  const stations = drawing.stations.length <= 14 ? drawing.stations : [];
  const MT = stations.length ? 64 : 26;
  const s = Math.min(40, (MAX_WIDTH - ML - G - MR) / (lm.length + W));
  const Ld = lm.length * s;
  const top = { x: ML, y: MT };
  const front = { x: ML, y: MT + W * s + G };
  const end = { x: ML + Ld + G, y: front.y };
  const width = end.x + W * s + MR;
  const height = front.y + T * s + MB;
  const id = (u: number) => u;
  const where = { top, front, end } as const;
  const mapFor = (v: "top" | "front" | "end") => (v === "end" ? id : lm.map);

  return (
    <svg className="shop-drawing" viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img">
      <Lines view={drawing.views.top} x0={top.x} y0={top.y} s={s} mapU={lm.map} />
      <Lines view={drawing.views.front} x0={front.x} y0={front.y} s={s} mapU={lm.map} />
      <Lines view={drawing.views.end} x0={end.x} y0={end.y} s={s} mapU={id} />

      {lm.breaks.map((b, i) => {
        const x = ML + b * s;
        const zig = (y0: number, h: number) => {
          const n = Math.max(2, Math.round(h / 8));
          const pts = Array.from({ length: n + 1 }, (_, k) => `${x + (k % 2 ? 3 : -3)},${y0 - 4 + ((h + 8) * k) / n}`);
          return pts.join(" ");
        };
        return (
          <g key={i} className="break">
            <rect x={x - 5} y={top.y - 6} width={10} height={W * s + 12} />
            <rect x={x - 5} y={front.y - 6} width={10} height={T * s + 12} />
            <polyline points={zig(top.y, W * s)} transform="translate(-5 0)" />
            <polyline points={zig(top.y, W * s)} transform="translate(5 0)" />
            <polyline points={zig(front.y, T * s)} transform="translate(-5 0)" />
            <polyline points={zig(front.y, T * s)} transform="translate(5 0)" />
          </g>
        );
      })}

      {/* Overall sizes */}
      <Dim x1={front.x} y1={front.y + T * s + 14} x2={front.x + Ld} y2={front.y + T * s + 14} label={fl(L)} side={1} />
      <Dim x1={top.x - 14} y1={top.y} x2={top.x - 14} y2={top.y + W * s} label={fl(W)} />
      <Dim x1={front.x - 14} y1={front.y} x2={front.x - 14} y2={front.y + T * s} label={fl(T)} />
      <Dim x1={end.x} y1={end.y + T * s + 14} x2={end.x + W * s} y2={end.y + T * s + 14} label={fl(W)} side={1} />

      {/* Where cuts are, measured from End 1 */}
      {stations.length > 0 && (
        <g className="stations">
          <line x1={top.x} y1={top.y - 14} x2={top.x + Ld} y2={top.y - 14} />
          <text x={top.x - 6} y={top.y - 17} textAnchor="end" className="station-note">
            from End 1
          </text>
          {stations.map((x) => {
            const px = top.x + lm.map(x) * s;
            return (
              <g key={x}>
                <line x1={px} y1={top.y - 18} x2={px} y2={top.y - 2} className="ext" />
                <text x={px + 3} y={top.y - 21} transform={`rotate(-90 ${px + 3} ${top.y - 21})`}>
                  {fl(x)}
                </text>
              </g>
            );
          })}
        </g>
      )}

      {/* View names */}
      <text className="view-name" x={front.x} y={front.y + T * s + 44}>
        FRONT (Edge 2) {lm.breaks.length > 0 && "· long parts drawn with breaks"}
      </text>
      <text className="view-name" x={end.x} y={end.y + T * s + 38}>
        END (End 2)
      </text>
      <text className="view-name" x={top.x + Ld + 8} y={top.y + 10}>
        TOP (Face 1)
      </text>

      {drawing.callouts.map((c) => {
        const o = where[c.view];
        const cx = o.x + mapFor(c.view)(c.u) * s;
        const cy = o.y + c.w * s;
        return (
          <g key={c.n} className="callout">
            <line x1={cx} y1={cy} x2={cx + 11} y2={cy - 11} />
            <circle className="dot" cx={cx} cy={cy} r={1.6} />
            <circle cx={cx + 16} cy={cy - 16} r={8} />
            <text x={cx + 16} y={cy - 12.5} textAnchor="middle">
              {c.n}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function FeatureNotes({ dims, features }: { dims: Dims; features: Feature[] }) {
  if (!features.length) return null;
  return (
    <ol className="feature-notes">
      {features.map((f) => (
        <li key={f.id}>{describeFeature(f, dims)}</li>
      ))}
    </ol>
  );
}
