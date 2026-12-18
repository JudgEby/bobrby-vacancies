import { useCallback, useEffect, useRef, useState } from "react";

import type { AppDataClient } from "@/app/_data/app-data";
import { useRuntime } from "@/app/_ui/runtime";

export interface Loaded<T> {
  /** Undefined until the first answer arrives; later reloads keep the old value. */
  data: T | undefined;
  failed: boolean;
  loading: boolean;
  reload(): void;
}

/**
 * Loads a screen model and re-reads it when the route's own inputs, the
 * runtime's refresh version or the retry button changes. Only the newest
 * request may apply its answer, so a slow earlier search never overwrites a
 * later one; the previous data stays on screen while a reload is in flight.
 */
export function useLoaded<T>(
  load: (client: AppDataClient) => Promise<T>,
  deps: readonly unknown[],
): Loaded<T> {
  const { client, version } = useRuntime();
  const [data, setData] = useState<T | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    const request = ++latest.current;
    setLoading(true);
    setFailed(false);
    loadRef.current(client)
      .then((result) => {
        if (request !== latest.current) return;
        setData(result);
        setLoading(false);
      })
      .catch(() => {
        if (request !== latest.current) return;
        setFailed(true);
        setLoading(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, version, attempt, ...deps]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  return { data, failed, loading, reload };
}
