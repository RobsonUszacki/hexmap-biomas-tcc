import { useCallback, useEffect, useRef, useState } from "react";

export interface MapView {
  zoom: number;
  /** The map's top-left corner, in pane pixels. */
  x: number;
  y: number;
}

const FIT_MARGIN = 32;
const MAX_ZOOM = 8;
/** The zoomed map's area, under which the browser paints it without
 * stalling: a large map stops zooming in before MAX_ZOOM. */
const MAX_ZOOMED_PIXELS = 2 ** 25;
/** How far out past the fit the wheel goes. */
const MIN_ZOOM_OF_FIT = 0.5;

/**
 * The 2D map's zoom and pan over the pane: fit when the map's size changes
 * (or on `fit`), wheel to zoom at the cursor, and drag to pan with the
 * middle button, with Space held, or from the pane's empty background. The
 * left and right buttons stay with painting and selecting.
 *
 * `measure` returns the map's unzoomed size, or null when there is none.
 */
export function useMapView(
  paneRef: React.RefObject<HTMLDivElement | null>,
  measure: () => { width: number; height: number } | null,
  enabled: boolean,
  mapKey: unknown,
) {
  const [view, setView] = useState<MapView>({ zoom: 1, x: 0, y: 0 });
  const [panCursor, setPanCursor] = useState<"grab" | "grabbing" | null>(null);
  const fitZoomRef = useRef(1);
  const spaceRef = useRef(false);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const measureRef = useRef(measure);
  measureRef.current = measure;

  const fit = useCallback(() => {
    const pane = paneRef.current;
    const size = measureRef.current();
    if (!pane || !size || size.width === 0 || size.height === 0) return;
    const zoom = Math.min(
      (pane.clientWidth - 2 * FIT_MARGIN) / size.width,
      (pane.clientHeight - 2 * FIT_MARGIN) / size.height,
    );
    if (!(zoom > 0)) return;
    fitZoomRef.current = zoom;
    setView({
      zoom,
      x: (pane.clientWidth - zoom * size.width) / 2,
      y: (pane.clientHeight - zoom * size.height) / 2,
    });
  }, [paneRef]);

  // By size, not by cells: a paint stroke must keep the user's view.
  const lastSize = useRef("");
  useEffect(() => {
    const size = measureRef.current();
    const key = size ? `${size.width}x${size.height}` : "";
    if (key === lastSize.current) return;
    lastSize.current = key;
    fit();
  }, [mapKey, fit]);

  // Only the user moves the map: when the side panel opens or closes, the
  // pane's corner moves and the view follows it, so the map stays put.
  useEffect(() => {
    const pane = paneRef.current;
    if (!pane) return;
    const last = { left: pane.getBoundingClientRect().left };
    const observer = new ResizeObserver(() => {
      const now = pane.getBoundingClientRect().left;
      const dx = last.left - now;
      last.left = now;
      if (dx !== 0) setView((v) => ({ ...v, x: v.x + dx }));
    });
    observer.observe(pane);
    return () => observer.disconnect();
  }, [paneRef]);

  // Native and not passive: React's onWheel cannot stop the page from
  // zooming on Ctrl+wheel (a trackpad pinch).
  useEffect(() => {
    const pane = paneRef.current;
    if (!pane) return;
    const onWheel = (e: WheelEvent) => {
      const target = e.target as Element;
      if (!enabledRef.current || (target !== pane && !target.closest(".map-stack"))) return;
      e.preventDefault();
      const rect = pane.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      const step = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 33 : e.deltaY;
      const size = measureRef.current();
      const areaCap = size ? Math.sqrt(MAX_ZOOMED_PIXELS / Math.max(1, size.width * size.height)) : MAX_ZOOM;
      setView((v) => {
        const min = fitZoomRef.current * MIN_ZOOM_OF_FIT;
        const max = Math.max(Math.min(MAX_ZOOM, areaCap), fitZoomRef.current);
        const zoom = Math.min(max, Math.max(min, v.zoom * Math.exp(-step * 0.0015)));
        const k = zoom / v.zoom;
        return { zoom, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
      });
    };
    pane.addEventListener("wheel", onWheel, { passive: false });
    return () => pane.removeEventListener("wheel", onWheel);
  }, [paneRef]);

  useEffect(() => {
    const typing = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
    };
    const down = (e: KeyboardEvent) => {
      if (e.key !== " " || !enabledRef.current || typing(e)) return;
      // Also keeps Space from pressing the focused button.
      e.preventDefault();
      if (spaceRef.current) return;
      spaceRef.current = true;
      setPanCursor((c) => c ?? "grab");
    };
    const up = (e: KeyboardEvent) => {
      if (e.key !== " ") return;
      spaceRef.current = false;
      setPanCursor((c) => (c === "grab" ? null : c));
    };
    const reset = () => {
      spaceRef.current = false;
      setPanCursor(null);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", reset);
    };
  }, []);

  // Capture phase: a pan that starts on a cell must not paint it.
  const onMouseDownCapture = (e: React.MouseEvent) => {
    if (!enabled) return;
    const background = e.button === 0 && e.target === e.currentTarget;
    if (e.button !== 1 && !(e.button === 0 && spaceRef.current) && !background) return;
    e.preventDefault();
    e.stopPropagation();
    let last = { x: e.clientX, y: e.clientY };
    setPanCursor("grabbing");
    const move = (ev: MouseEvent) => {
      const dx = ev.clientX - last.x;
      const dy = ev.clientY - last.y;
      last = { x: ev.clientX, y: ev.clientY };
      setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      setPanCursor(spaceRef.current ? "grab" : null);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  return { view, fit, panCursor, onMouseDownCapture };
}
