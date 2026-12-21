"use client";

import { useEffect, useState } from "react";

import { desktopDeviceSyncBridge, type DeviceSyncUiBridge } from "@/app/_ui/device-sync";
import type { ApplySummary } from "@/core/domain/device-sync";
import type { DeviceSyncState } from "@/lib/device-sync-types";
import { formatPublished } from "@/lib/format";

const POLL_MS = 1000;

export interface DeviceSyncScreenProps {
  /** "host" on the desktop PC the phone connects to; "guest" on the phone. */
  role?: "host" | "guest";
  bridge?: DeviceSyncUiBridge | null;
  initialState?: DeviceSyncState | null;
  now?: Date;
}

function summaryLine(result: ApplySummary): string {
  return `Метки: ${result.state}, теги: ${result.tags}, скрытые работодатели: ${result.hidden}, вакансии: ${result.stubs}`;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * «Синхронизация с телефоном»: the desktop side of the device sync. Idle shows
 * «Принимать телефон»; waiting shows the six-digit code, the manual address and
 * the paired phones; a pending replace asks «Подтвердить» / «Отклонить».
 */
export function DeviceSyncScreen({ bridge, initialState, now }: DeviceSyncScreenProps) {
  const [resolvedBridge] = useState<DeviceSyncUiBridge | null>(() =>
    bridge === undefined ? desktopDeviceSyncBridge() : bridge,
  );
  const [state, setState] = useState<DeviceSyncState | null>(initialState ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const clock = now ?? new Date();

  useEffect(() => {
    if (resolvedBridge === null) return;
    let cancelled = false;
    const load = (): void => {
      resolvedBridge
        .state()
        .then((next) => {
          if (!cancelled) setState(next);
        })
        .catch((thrown: unknown) => {
          if (!cancelled) setError(errorText(thrown));
        });
    };
    if (initialState === undefined || initialState === null) load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [resolvedBridge, initialState]);

  const run = (work: (active: DeviceSyncUiBridge) => Promise<DeviceSyncState>): void => {
    if (resolvedBridge === null || busy) return;
    setBusy(true);
    setError(null);
    work(resolvedBridge)
      .then((next) => setState(next))
      .catch((thrown: unknown) => setError(errorText(thrown)))
      .finally(() => setBusy(false));
  };

  if (resolvedBridge === null) {
    return (
      <main className="shell device-sync">
        <h1>Синхронизация с телефоном</h1>
        <p className="device-sync-lead">
          Синхронизация доступна в приложениях: в программе для компьютера и в приложении
          для Android.
        </p>
      </main>
    );
  }

  if (state === null) {
    return (
      <main className="shell device-sync">
        <h1>Синхронизация с телефоном</h1>
        <p className="device-sync-lead">Загрузка…</p>
      </main>
    );
  }

  const devices = state.devices.length > 0 && (
    <section className="device-sync-devices">
      <h2>Подключённые телефоны</h2>
      <ul>
        {state.devices.map((device) => (
          <li key={device.id}>
            <span className="device-sync-name">{device.name}</span>
            <span className="device-sync-when">
              {device.lastSyncAt === null
                ? "ещё не синхронизировался"
                : `последняя синхронизация: ${formatPublished(device.lastSyncAt, clock)}`}
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={() => run((active) => active.forget(device.id))}
            >
              Забыть
            </button>
          </li>
        ))}
      </ul>
    </section>
  );

  return (
    <main className="shell device-sync">
      <h1>Синхронизация с телефоном</h1>
      <p className="device-sync-lead">
        Метки, заметки, тэги и скрытые работодатели переезжают между этим компьютером и
        телефоном по домашней сети Wi-Fi. Интернет и аккаунты не нужны.
      </p>

      {error !== null && (
        <p className="device-sync-error" role="alert">
          {error}
        </p>
      )}

      {!state.open && (
        <section className="device-sync-idle">
          <button
            type="button"
            className="device-sync-start"
            disabled={busy}
            onClick={() => run((active) => active.open())}
          >
            Принимать телефон
          </button>
          <p className="device-sync-hint">
            Телефон должен быть в той же сети Wi-Fi. Пока окно закрыто, компьютер никого не
            слушает.
          </p>
          {state.lastSyncAt !== null && (
            <p className="device-sync-last">
              Последняя синхронизация: {formatPublished(state.lastSyncAt, clock)}
            </p>
          )}
        </section>
      )}

      {state.open && (
        <section className="device-sync-waiting">
          <p className="device-sync-label">Введите этот код на телефоне:</p>
          <p className="device-sync-code" aria-label="Код подключения">
            {state.code}
          </p>
          {state.expiresAt !== null && (
            <p className="device-sync-expires">
              Код действует до {formatPublished(state.expiresAt, clock)}
            </p>
          )}
          {state.url !== null && (
            <p className="device-sync-address">
              Если телефон не находит компьютер сам, введите адрес: <code>{state.url}</code>
            </p>
          )}

          {state.pendingReplace !== null && (
            <div className="device-sync-confirm" role="alertdialog" aria-label="Подтверждение замены">
              <p>
                Телефон «{state.pendingReplace.deviceName}» просит заменить данные на
                компьютере своими. Ваши метки, заметки и тэги на компьютере будут заменены.
              </p>
              <div className="device-sync-confirm-buttons">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => run((active) => active.answerReplace(true))}
                >
                  Подтвердить
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => run((active) => active.answerReplace(false))}
                >
                  Отклонить
                </button>
              </div>
            </div>
          )}

          {state.message !== null && <p className="device-sync-message">{state.message}</p>}

          {state.result !== null && (
            <p className="device-sync-result">
              Готово: {summaryLine(state.result)}.
            </p>
          )}

          <button
            type="button"
            className="device-sync-stop"
            disabled={busy}
            onClick={() => run((active) => active.close())}
          >
            {state.result !== null ? "Закрыть" : "Отменить"}
          </button>
        </section>
      )}

      {devices}
    </main>
  );
}
