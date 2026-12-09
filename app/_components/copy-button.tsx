"use client";

import { useEffect, useRef, useState } from "react";

type CopyState = "idle" | "copied" | "failed";

/**
 * Copies one contact to the clipboard. The label reports the result in place —
 * the owner is about to paste it into a message and must know whether the
 * number is really there. The clipboard is unavailable on an insecure origin,
 * so a rejection says so instead of pretending.
 */
export function CopyButton({ value, what }: { value: string; what: string }) {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, []);

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      setState("failed");
    }
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 2000);
  }

  return (
    <button
      type="button"
      className="copy-button"
      onClick={copy}
      aria-label={`Скопировать ${what}: ${value}`}
    >
      <span aria-live="polite">
        {state === "copied" ? "скопировано" : state === "failed" ? "не удалось" : "копировать"}
      </span>
    </button>
  );
}
