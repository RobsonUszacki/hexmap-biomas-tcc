import { useCallback, useRef, useState } from "react";

const MAX_ENTRIES = 50;

/** Everything undoable lives in `cells`, so one stack covers painting,
 * generation and resizing. */
export function useHistory<T>(
  initial: T | (() => T),
): {
  value: T;
  set: (updater: T | ((prev: T) => T)) => void;
  /** Changes the current entry without a new one. */
  replace: (updater: T | ((prev: T) => T)) => void;
  undo: () => void;
  canUndo: boolean;
} {
  const [value, setValue] = useState(initial);
  // The stack is pushed here, not in a setState updater: React may run an
  // updater twice (StrictMode does), which pushed every entry twice.
  const currentRef = useRef(value);
  const stackRef = useRef<T[]>([]);
  const [canUndo, setCanUndo] = useState(false);

  const resolve = (updater: T | ((prev: T) => T)): T =>
    typeof updater === "function" ? (updater as (p: T) => T)(currentRef.current) : updater;

  const set = useCallback((updater: T | ((prev: T) => T)) => {
    const prev = currentRef.current;
    const next = resolve(updater);
    if (next === prev) return;
    stackRef.current.push(prev);
    if (stackRef.current.length > MAX_ENTRIES) stackRef.current.shift();
    setCanUndo(true);
    currentRef.current = next;
    setValue(next);
  }, []);

  const replace = useCallback((updater: T | ((prev: T) => T)) => {
    currentRef.current = resolve(updater);
    setValue(currentRef.current);
  }, []);

  const undo = useCallback(() => {
    const previous = stackRef.current.pop();
    if (previous === undefined) return;
    setCanUndo(stackRef.current.length > 0);
    currentRef.current = previous;
    setValue(previous);
  }, []);

  return { value, set, replace, undo, canUndo };
}
