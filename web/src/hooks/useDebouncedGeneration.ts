import { useEffect, useRef, useState } from "react";
import { generateProject } from "../api/client";
import type { AxialCoord, ProjectJSON } from "../domain/hexmap";

const DEBOUNCE_MS = 300;

interface GenerateRequest {
  project: ProjectJSON;
  selection?: AxialCoord[];
}

interface UseDebouncedGenerationArgs {
  buildRequest: () => GenerateRequest;
  deps: unknown[];
  /** False before the first "Gerar": there is nothing to preview yet. */
  enabled: boolean;
  /** True during a brush stroke: changes wait for its end, so a slow drag
   * over a large map does not regenerate once per cell. */
  hold: boolean;
  onSuccess: (project: ProjectJSON) => void;
  onError: (error: unknown) => void;
}

interface UseDebouncedGenerationResult {
  pending: boolean;
  /** The override lets a caller use state set in the same tick. */
  runNow: (overrideBuildRequest?: () => GenerateRequest) => void;
  /** For a change with nothing to regenerate. Also drops the request in
   * flight, computed from the state being replaced; a change still waiting
   * to be generated is then generated on the new state instead. */
  skipNextRun: () => void;
}

/** Only the latest response is applied: older requests are aborted, and a
 * request id discards stale ones. */
export function useDebouncedGeneration({
  buildRequest,
  deps,
  enabled,
  hold,
  onSuccess,
  onError,
}: UseDebouncedGenerationArgs): UseDebouncedGenerationResult {
  const [pending, setPending] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);
  const buildRequestRef = useRef(buildRequest);
  buildRequestRef.current = buildRequest;
  // Set before onSuccess writes into state that feeds `deps`, so the effect
  // run that causes is skipped; otherwise every response would regenerate
  // forever.
  const skipNextRunRef = useRef(false);
  // True from the moment a run is scheduled until its response lands.
  const busyRef = useRef(false);

  const fire = (overrideBuildRequest?: () => GenerateRequest) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const myId = ++requestIdRef.current;
    busyRef.current = true;
    setPending(true);

    const { project, selection } = (overrideBuildRequest ?? buildRequestRef.current)();
    generateProject(project, selection, controller.signal)
      .then((result) => {
        if (requestIdRef.current !== myId) return;
        skipNextRunRef.current = true;
        onSuccess(result);
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        if (requestIdRef.current !== myId) return;
        onError(e);
      })
      .finally(() => {
        if (requestIdRef.current !== myId) return;
        busyRef.current = false;
        setPending(false);
      });
  };

  // A change during a stroke is remembered, not scheduled; the stroke's end
  // schedules it.
  const heldChangeRef = useRef(false);
  const holdRef = useRef(hold);
  holdRef.current = hold;

  useEffect(() => {
    if (!enabled) return;
    // Before the hold: a response landing mid-stroke must still use up its
    // skip, or the stroke's own changes would be the run skipped.
    if (skipNextRunRef.current) {
      skipNextRunRef.current = false;
      return;
    }
    if (holdRef.current) {
      heldChangeRef.current = true;
      return;
    }
    busyRef.current = true;
    const timer = setTimeout(() => fire(), DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, ...deps]);

  useEffect(() => {
    if (hold || !heldChangeRef.current) return;
    heldChangeRef.current = false;
    busyRef.current = true;
    const timer = setTimeout(() => fire(), DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hold]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const skipNextRun = () => {
    abortRef.current?.abort();
    requestIdRef.current++;
    setPending(false);
    if (!busyRef.current) skipNextRunRef.current = true;
  };

  return { pending, runNow: fire, skipNextRun };
}
