import { useEffect, useRef, useState } from "react";
import type { GrowMargins } from "../api/client";
import { Orientation } from "../domain/hexmap";
import { MAX_GRID_SIZE, MIN_GRID_SIZE } from "./ControlsPanel";

interface GrowGridDialogProps {
  /** Shrinking chooses where the hexagons leave, as growing chooses where
   * they come in. */
  mode: "grow" | "shrink";
  /** The edited axis: the change starts on the right or at the bottom. */
  axis: "width" | "height";
  amount: number;
  width: number;
  height: number;
  orientation: Orientation;
  onConfirm: (margins: GrowMargins) => void;
  onCancel: () => void;
}

type Side = keyof GrowMargins;

const SQRT3 = Math.sqrt(3);

const SIDE_LABELS: Record<Side, string> = { left: "à esquerda", right: "à direita", top: "em cima", bottom: "embaixo" };
/** Each arrow points where the edge moves: outward grows, inward shrinks. */
const ARROWS: Record<Side, [add: string, remove: string]> = {
  left: ["◀", "▶"],
  right: ["▶", "◀"],
  top: ["▲", "▼"],
  bottom: ["▼", "▲"],
};

/** Adds hexagons on any of the four sides, each set on its own. A native
 * modal <dialog>: Esc cancels. */
export function GrowGridDialog({ mode, axis, amount, width, height, orientation, onConfirm, onCancel }: GrowGridDialogProps) {
  const shrink = mode === "shrink";
  const ref = useRef<HTMLDialogElement>(null);
  const editedRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current && !ref.current.open) ref.current.showModal();
    // Not a button: the Enter that confirmed the width or height would
    // press it.
    editedRef.current?.focus();
    editedRef.current?.select();
  }, []);
  // As growing worked before: everything after.
  const [margins, setMargins] = useState<GrowMargins>({
    left: 0,
    top: 0,
    right: axis === "width" ? amount : 0,
    bottom: axis === "height" ? amount : 0,
  });
  const sign = shrink ? -1 : 1;
  const newWidth = width + sign * (margins.left + margins.right);
  const newHeight = height + sign * (margins.top + margins.bottom);

  const setSide = (side: Side, v: number) =>
    setMargins((m) => {
      const opposite = { left: "right", right: "left", top: "bottom", bottom: "top" }[side] as Side;
      const base = side === "left" || side === "right" ? width : height;
      const max = shrink ? base - MIN_GRID_SIZE - m[opposite] : MAX_GRID_SIZE - base - m[opposite];
      return { ...m, [side]: Math.min(max, Math.max(0, Math.round(v) || 0)) };
    });

  const stepper = (side: Side) => {
    const [outward, inward] = ARROWS[side];
    const [add, remove] = shrink ? [inward, outward] : [outward, inward];
    const addBtn = (
      <button type="button" className="grow-arrow" aria-label={`Mais um ${SIDE_LABELS[side]}`} title={`Mais um ${SIDE_LABELS[side]}`} onClick={() => setSide(side, margins[side] + 1)}>
        {add}
      </button>
    );
    const removeBtn = (
      <button type="button" className="grow-arrow" aria-label={`Um a menos ${SIDE_LABELS[side]}`} title={`Um a menos ${SIDE_LABELS[side]}`} disabled={margins[side] === 0} onClick={() => setSide(side, margins[side] - 1)}>
        {remove}
      </button>
    );
    const edited = side === (axis === "width" ? "right" : "bottom");
    return (
      <div className={`grow-step grow-step-${side}`}>
        {side === "left" ? addBtn : removeBtn}
        <input
          ref={edited ? editedRef : undefined}
          type="number"
          min={0}
          value={margins[side]}
          aria-label={`Hexágonos ${shrink ? "removidos" : "novos"} ${SIDE_LABELS[side]}`}
          onChange={(e) => setSide(side, Number(e.target.value))}
        />
        {side === "left" ? removeBtn : addBtn}
      </div>
    );
  };

  const changes = newWidth !== width || newHeight !== height;
  return (
    <dialog ref={ref} className="vtt-dialog grow-dialog" onClose={onCancel} aria-labelledby="grow-dialog-title">
      <h2 id="grow-dialog-title">{shrink ? "Diminuir o mapa" : "Aumentar o mapa"}</h2>
      <p className="grow-dialog-size">
        {width} × {height} → <strong>{newWidth} × {newHeight}</strong> hexágonos
      </p>
      <div className="grow-dialog-layout">
        {stepper("top")}
        {stepper("left")}
        <GrowSketch width={width} height={height} margins={margins} orientation={orientation} shrink={shrink} />
        {stepper("right")}
        {stepper("bottom")}
      </div>
      <p className="grow-dialog-legend">
        <HexSwatch orientation={orientation} className="grow-hex-old" /> {shrink ? "mapa que fica" : "mapa atual"}
        <HexSwatch orientation={orientation} className="grow-hex-new" /> {shrink ? "hexágonos removidos" : "hexágonos novos"}
      </p>
      <div className="grow-dialog-actions">
        <button type="button" className="btn" onClick={() => ref.current?.close()}>
          Cancelar
        </button>
        <button type="button" className="btn btn-primary" disabled={!changes} onClick={() => onConfirm(margins)}>
          {shrink ? "Diminuir" : "Aumentar"}
        </button>
      </div>
    </dialog>
  );
}

function hexCorners(size: number, orientation: Orientation): [number, number][] {
  const offset = orientation === Orientation.PointyTop ? Math.PI / 6 : 0;
  return Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 3) * i + offset;
    return [size * Math.cos(a), size * Math.sin(a)];
  });
}

function HexSwatch({ orientation, className }: { orientation: Orientation; className: string }) {
  const points = hexCorners(6, orientation).map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  return (
    <svg className="grow-swatch" viewBox="-7 -7 14 14" aria-hidden="true">
      <polygon className={className} points={points} />
    </svg>
  );
}

/** Filled hexagons where the map is (or stays), empty ones where the new
 * cells go (or the cut ones were), one per cell. Two paths instead of a
 * polygon each: a 150 by 150 map is 22 500 hexagons, redrawn at every step. */
function GrowSketch({ width, height, margins, orientation, shrink }: { width: number; height: number; margins: GrowMargins; orientation: Orientation; shrink: boolean }) {
  // Shrinking draws the current map, with the cut margins inside it.
  const left = shrink ? 0 : margins.left;
  const top = shrink ? 0 : margins.top;
  const cols = shrink ? width : left + width + margins.right;
  const rows = shrink ? height : top + height + margins.bottom;

  const size = 10;
  const pointy = orientation === Orientation.PointyTop;
  const corners = hexCorners(size * 0.92, orientation);
  const oldPath: string[] = [];
  const newPath: string[] = [];
  for (let col = 0; col < cols; col++) {
    for (let row = 0; row < rows; row++) {
      // Staggered from the current map's first row or column, so adding on
      // the left or at the top moves it without flipping its zigzag.
      const odd = pointy ? (row - top) & 1 : (col - left) & 1;
      const x = pointy ? SQRT3 * size * (col + (odd ? 0.5 : 0)) : 1.5 * size * col;
      const y = pointy ? 1.5 * size * row : SQRT3 * size * (row + (odd ? 0.5 : 0));
      const old = shrink
        ? col >= margins.left && col < width - margins.right && row >= margins.top && row < height - margins.bottom
        : col >= left && col < left + width && row >= top && row < top + height;
      (old ? oldPath : newPath).push(
        "M" + corners.map(([cx, cy]) => `${(x + cx).toFixed(1)},${(y + cy).toFixed(1)}`).join("L") + "Z",
      );
    }
  }
  const w = pointy ? SQRT3 * size * (cols + 0.5) : 1.5 * size * (cols - 1) + 2 * size;
  const h = pointy ? 1.5 * size * (rows - 1) + 2 * size : SQRT3 * size * (rows + 0.5);
  const x0 = pointy ? -SQRT3 * size / 2 : -size;
  const y0 = pointy ? -size : -SQRT3 * size / 2;
  return (
    <figure className="grow-sketch">
      <svg viewBox={`${x0} ${y0} ${w} ${h}`} role="img" aria-label={shrink ? "Esquema do mapa diminuído" : "Esquema do mapa aumentado"}>
        <path className="grow-hex-old" d={oldPath.join("")} />
        <path className="grow-hex-new" d={newPath.join("")} />
      </svg>
    </figure>
  );
}
