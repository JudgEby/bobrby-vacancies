"use client";

import { useEffect, useRef, useState } from "react";

import { desktopDeviceSyncBridge, type DeviceSyncUiBridge } from "@/app/_ui/device-sync";
import type {
  DeviceSyncGuestBridge,
  DeviceSyncGuestState,
  SyncMode,
} from "@/lib/device-sync-types";
import type { ApplySummary, SyncProgress } from "@/core/domain/device-sync";
import type { DeviceSyncState } from "@/lib/device-sync-types";
import { formatPublished } from "@/lib/format";

const POLL_MS = 1000;

function progressLine(progress: SyncProgress): string {
  if (progress.stage === "inventory") return "Сверка данных…";
  if (progress.stage === "exchange") return "Обмен данными…";
  if (progress.stage === "images") return `Картинки: ${progress.done} из ${progress.total}`;
  return "Сохранение данных…";
}

export interface DeviceSyncScreenProps {
  /** "host" on the desktop PC the phone connects to; "guest" on the phone. */
  role?: "host" | "guest";
  bridge?: DeviceSyncUiBridge | null;
  guestBridge?: DeviceSyncGuestBridge | null;
  initialState?: DeviceSyncState | null;
  initialGuestState?: DeviceSyncGuestState | null;
  /** Tests render the first-sync choice dialog open without clicking. */
  initialChoiceOpen?: boolean;
  now?: Date;
}

function summaryLine(result: ApplySummary): string {
  const vacancies = result.vacancies + result.stubs;
  return `Метки: ${result.state}, теги: ${result.tags}, скрытые работодатели: ${result.hidden}, вакансии: ${vacancies}, контакты: ${result.contacts}, картинки: ${result.images}, OCR: ${result.ocr}`;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * «Синхронизация с телефоном»: the desktop side of the device sync. Idle shows
 * «Принимать телефон»; waiting shows the six-digit code, the manual address and
 * the paired phones; a pending replace asks «Подтвердить» / «Отклонить».
 */
export function DeviceSyncScreen({
  role = "host",
  bridge,
  guestBridge,
  initialState,
  initialGuestState,
  initialChoiceOpen = false,
  now,
}: DeviceSyncScreenProps) {
  if (role === "guest") {
    return (
      <GuestSyncScreen
        bridge={guestBridge ?? null}
        initialState={initialGuestState ?? null}
        initialChoiceOpen={initialChoiceOpen}
        now={now}
      />
    );
  }
  return (
    <HostSyncScreen
      bridge={bridge}
      initialState={initialState}
      now={now}
    />
  );
}

function HostSyncScreen({
  bridge,
  initialState,
  now,
}: {
  bridge?: DeviceSyncUiBridge | null;
  initialState?: DeviceSyncState | null;
  now?: Date;
}) {
  const [resolvedBridge] = useState<DeviceSyncUiBridge | null>(() =>
    bridge === undefined ? desktopDeviceSyncBridge() : bridge,
  );
  const [state, setState] = useState<DeviceSyncState | null>(initialState ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const clock = now ?? new Date();
  const bridgeRef = useRef(resolvedBridge);

  // The receiver listens only while this screen is open: leaving «Синхронизация»
  // for any other screen closes it.
  useEffect(() => {
    const active = bridgeRef.current;
    return () => {
      if (active !== null) void active.close().catch(() => {});
    };
  }, []);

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
        Метки, заметки, тэги, скрытые работодатели, вакансии, контакты и картинки переезжают
        между этим компьютером и телефоном по домашней сети Wi-Fi. Интернет и аккаунты не
        нужны.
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

          {state.progress !== null && state.result === null && (
            <p className="device-sync-message" role="status">
              {progressLine(state.progress)}
            </p>
          )}

          {state.pendingReplace !== null && (
            <div className="device-sync-confirm" role="alertdialog" aria-label="Подтверждение замены">
              <p>
                Телефон «{state.pendingReplace.deviceName}» просит заменить данные на
                компьютере своими. Ваши метки, заметки, тэги, вакансии и картинки на
                компьютере будут заменены.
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

const CHOICE_LABELS: { mode: SyncMode; label: string; note: string }[] = [
  {
    mode: "merge",
    label: "Объединить данные",
    note: "Метки, заметки и тэги с обоих устройств сложатся вместе; недостающие вакансии и картинки приедут с другой стороны; более поздняя правка побеждает.",
  },
  {
    mode: "server-source",
    label: "Заменить данные на телефоне данными с компьютера",
    note: "Вакансии, контакты и картинки на телефоне станут как на компьютере; всё, что вы отметили на телефоне, будет удалено.",
  },
  {
    mode: "client-source",
    label: "Заменить данные на компьютере данными с телефона",
    note: "Компьютер попросит подтверждение; после него его вакансии, метки, заметки и тэги станут как на телефоне.",
  },
];

function GuestSyncScreen({
  bridge,
  initialState,
  initialChoiceOpen,
  now,
}: {
  bridge: DeviceSyncGuestBridge | null;
  initialState: DeviceSyncGuestState | null;
  initialChoiceOpen: boolean;
  now?: Date;
}) {
  const [state, setState] = useState<DeviceSyncGuestState | null>(initialState);
  const [address, setAddress] = useState("");
  const [code, setCode] = useState("");
  const [choiceOpen, setChoiceOpen] = useState(initialChoiceOpen);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const clock = now ?? new Date();

  useEffect(() => {
    if (bridge === null) return;
    let cancelled = false;
    const load = (): void => {
      bridge
        .state()
        .then((next) => {
          if (!cancelled) setState(next);
        })
        .catch((thrown: unknown) => {
          if (!cancelled) setError(errorText(thrown));
        });
    };
    load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [bridge]);

  const run = (work: (active: DeviceSyncGuestBridge) => Promise<DeviceSyncGuestState>): void => {
    if (bridge === null || busy) return;
    setBusy(true);
    setError(null);
    work(bridge)
      .then((next) => setState(next))
      .catch((thrown: unknown) => {
        setError(errorText(thrown));
        return bridge.state().then((next) => setState(next));
      })
      .finally(() => setBusy(false));
  };

  if (bridge === null) {
    return (
      <main className="shell device-sync">
        <h1>Синхронизация с компьютером</h1>
        <p className="device-sync-lead">
          Синхронизация доступна в приложении для Android и в программе для компьютера.
        </p>
      </main>
    );
  }

  if (state === null) {
    return (
      <main className="shell device-sync">
        <h1>Синхронизация с компьютером</h1>
        <p className="device-sync-lead">Загрузка…</p>
      </main>
    );
  }

  const paired = state.paired;

  if (paired === null) {
    return (
      <main className="shell device-sync">
        <h1>Синхронизация с компьютером</h1>
        <p className="device-sync-lead">
          На компьютере откройте «Синхронизация» и нажмите «Принимать телефон». Оба устройства
          должны быть в одной сети Wi-Fi.
        </p>

        {error !== null && error !== state.message && (
          <p className="device-sync-error" role="alert">
            {error}
          </p>
        )}

        <section className="device-sync-guest-list">
          <button
            type="button"
            className="device-sync-start"
            disabled={busy || state.searching}
            onClick={() => run((active) => active.discover())}
          >
            {state.searching ? "Ищу компьютеры…" : "Найти компьютер"}
          </button>
          {state.discovered.length > 0 && (
            <ul>
              {state.discovered.map((computer) => {
                const target = `${computer.address}:${computer.port}`;
                return (
                  <li key={target}>
                    <button type="button" onClick={() => setAddress(target)}>
                      {computer.name} — {target}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <form
          className="device-sync-guest-form"
          onSubmit={(event) => {
            event.preventDefault();
            run((active) => active.pair(address, code));
          }}
        >
          <label>
            Адрес компьютера
            <input
              type="text"
              value={address}
              placeholder="192.168.1.5:51823"
              onChange={(event) => setAddress(event.target.value)}
            />
          </label>
          <label>
            Код с компьютера
            <input
              type="text"
              className="device-sync-code-input"
              inputMode="numeric"
              value={code}
              placeholder="000000"
              onChange={(event) => setCode(event.target.value)}
            />
          </label>
          <button type="submit" disabled={busy || address.trim() === "" || code.trim() === ""}>
            Подключить
          </button>
        </form>
        {state.message !== null && <p className="device-sync-error">{state.message}</p>}
      </main>
    );
  }

  return (
    <main className="shell device-sync">
      <h1>Синхронизация с компьютером</h1>
      <p className="device-sync-lead">
        Компьютер: <strong>{paired.name}</strong>
        <br />
        {paired.lastSyncAt === null
          ? "Ещё не синхронизировались"
          : `Последняя синхронизация: ${formatPublished(paired.lastSyncAt, clock)}`}
      </p>

      {error !== null && error !== state.message && (
        <p className="device-sync-error" role="alert">
          {error}
        </p>
      )}
      {state.message !== null && <p className="device-sync-error">{state.message}</p>}
      {state.warning !== null && <p className="device-sync-message">{state.warning}</p>}

      {state.waitingForConfirm && (
        <p className="device-sync-message" role="status">
          Подтвердите замену на компьютере…
        </p>
      )}
      {state.syncing && !state.waitingForConfirm && (
        <p className="device-sync-message" role="status">
          {state.progress !== null ? progressLine(state.progress) : "Синхронизирую…"}
        </p>
      )}
      {state.result !== null && (
        <p className="device-sync-result">
          Готово: {summaryLine(state.result)}.
        </p>
      )}

      {choiceOpen ? (
        <section className="device-sync-idle" aria-label="Что сделать с данными">
          <h2>Что сделать с данными?</h2>
          {CHOICE_LABELS.map((option) => (
            <div key={option.mode} className="device-sync-choice">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setChoiceOpen(false);
                  run((active) => active.sync(option.mode));
                }}
              >
                {option.label}
              </button>
              <p className="device-sync-hint">{option.note}</p>
            </div>
          ))}
          <button
            type="button"
            className="device-sync-stop"
            disabled={busy}
            onClick={() => setChoiceOpen(false)}
          >
            Отмена
          </button>
        </section>
      ) : (
        <section className="device-sync-idle">
          <button
            type="button"
            className="device-sync-start"
            disabled={busy || state.syncing}
            onClick={() =>
              paired.firstSync
                ? setChoiceOpen(true)
                : run((active) => active.sync("merge"))
            }
          >
            Синхронизировать
          </button>
          <p>
            <button
              type="button"
              className="device-sync-stop"
              disabled={busy || state.syncing}
              onClick={() => setChoiceOpen(true)}
            >
              Заменить данные…
            </button>
          </p>
          <p>
            <button
              type="button"
              className="device-sync-stop"
              disabled={busy || state.syncing}
              onClick={() => run((active) => active.discover())}
            >
              Найти компьютер заново
            </button>
          </p>
          <p>
            <button
              type="button"
              className="device-sync-stop"
              disabled={busy || state.syncing}
              onClick={() => run((active) => active.forget())}
            >
              Забыть компьютер
            </button>
          </p>
        </section>
      )}
    </main>
  );
}
