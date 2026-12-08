import type {
  AxialCoord,
  CellJSON,
  ProjectJSON,
} from "../domain/hexmap";
import { applyChangedCells } from "../domain/hexmap";
import type { RiverJSON } from "../domain/rivers";

const API_BASE = import.meta.env.VITE_API_BASE ?? (import.meta.env.DEV ? "http://localhost:8080" : "");

/** `message` is the technical one-liner; the user-facing text comes from
 * apiErrorMessage.ts. */
export class ApiError extends Error {
  readonly path: string;
  /** Undefined when the server was never reached. */
  readonly status: number | undefined;
  readonly detail: string;

  constructor(path: string, status: number | undefined, detail: string) {
    super(status === undefined ? `${path}: ${detail}` : `${path} failed (${status}): ${detail}`);
    this.name = "ApiError";
    this.path = path;
    this.status = status;
    this.detail = detail;
  }

  /** These are the errors worth retrying unchanged. */
  get isNetworkFailure(): boolean {
    return this.status === undefined;
  }
}

async function postJSON<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    // An abort is the caller superseding itself: rethrow untouched so the
    // hook's signal.aborted check stays silent.
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ApiError(path, undefined, e instanceof Error ? e.message : String(e));
  }
  if (!res.ok) {
    throw new ApiError(path, res.status, (await res.text()).trim());
  }
  return res.json() as Promise<T>;
}

/** A scoped request gets back only the changed cells, merged here, so
 * callers always see the full list. */
export async function generateProject(
  project: ProjectJSON,
  selection?: AxialCoord[],
  signal?: AbortSignal,
): Promise<ProjectJSON> {
  const scoped = selection !== undefined && selection.length > 0;
  const body = scoped ? { ...project, selection } : project;
  if (!scoped) {
    return postJSON<ProjectJSON>("/projects/generate", body, signal);
  }
  // Rivers come back whole even when scoped: a course can start outside the
  // selection and run through it.
  const { changedCells, rivers } = await postJSON<{
    changedCells: CellJSON[];
    rivers?: RiverJSON[];
  }>("/projects/generate", body, signal);
  return {
    ...project,
    cells: applyChangedCells(project.cells, changedCells),
    rivers,
  };
}

/** Columns and rows to add on each side. */
export interface GrowMargins {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Does not generate: a generation scoped to the new cells fills them in.
 * Growing left or up renumbers every cell and moves the noise origin. */
export function expandProject(project: ProjectJSON, margins: GrowMargins): Promise<ProjectJSON> {
  return postJSON<ProjectJSON>("/projects/expand", { ...project, ...margins });
}
