"use client";

import { useState } from "react";

import { useRuntime } from "@/app/_ui/runtime";
import type { AndroidActions } from "@/lib/android-actions";
import { buildVacancyShareText, type ShareContact } from "@/lib/share-text";

/**
 * «позвонить» beside a phone on Android: opens the dialer with the number
 * already typed in (`Intent.ACTION_DIAL`). Other runtimes have no `actions`,
 * so the button renders nothing there.
 */
export function CallButton({ number }: { number: string }) {
  const { actions } = useRuntime();
  const [error, setError] = useState<string | null>(null);
  if (actions === undefined) return null;

  async function dial(bridge: AndroidActions): Promise<void> {
    setError(null);
    try {
      await bridge.dial(number.replace(/[^\d+]/g, ""));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось открыть набор номера");
    }
  }

  return (
    <>
      <button
        type="button"
        className="contact-call"
        aria-label={`Позвонить: ${number}`}
        onClick={() => void dial(actions)}
      >
        позвонить
      </button>
      {error === null ? null : (
        <span className="contact-action-error" role="alert">
          {error}
        </span>
      )}
    </>
  );
}

/**
 * The share icon of a vacancy on Android: opens the system share sheet with
 * the title, full description, phones, e-mail and the bobr.by link, built the
 * same way on the card and on the detail page. Renders nothing elsewhere.
 */
export function ShareButton({
  title,
  descriptionText,
  url,
  contacts,
}: {
  title: string;
  descriptionText: string;
  url: string;
  contacts: readonly ShareContact[];
}) {
  const { actions } = useRuntime();
  const [error, setError] = useState<string | null>(null);
  if (actions === undefined) return null;

  async function share(bridge: AndroidActions): Promise<void> {
    setError(null);
    try {
      await bridge.share(
        buildVacancyShareText({ title, descriptionText, url, contacts }),
        title,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось открыть окно «Поделиться»");
    }
  }

  return (
    <span className="share-control">
      <button
        type="button"
        className="share-button"
        aria-label="Поделиться вакансией"
        title="Поделиться"
        onClick={() => void share(actions)}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="18" cy="5" r="3" />
          <circle cx="6" cy="12" r="3" />
          <circle cx="18" cy="19" r="3" />
          <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
          <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
        </svg>
      </button>
      {error === null ? null : (
        <span className="contact-action-error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
