"use client";

import { useEffect, useRef, useState } from "react";

import { DeviceSyncProgress } from "@/app/_components/device-sync-progress";
import { desktopDeviceSyncBridge, type DeviceSyncUiBridge } from "@/app/_ui/device-sync";
import { useRuntime } from "@/app/_ui/runtime";
import type {
  DeviceSyncGuestBridge,
  DeviceSyncGuestState,
  DeviceSyncMessageTone,
  SyncMode,
} from "@/lib/device-sync-types";
import type { DeviceSyncState } from "@/lib/device-sync-types";
import {
  formatElapsed,
  hostProgressLine,
  phoneActivityLine,
  progressLine,
  reportBody,
  reportHeadline,
  serverActionLine,
  syncFinished,
} from "@/lib/device-sync-view";
import { formatPublished } from "@/lib/format";

const POLL_MS = 1000;

/** Called when the desktop sync screen is shown: the «finished while away» result is acknowledged. */
export function syncScreenEntered(bridge: DeviceSyncUiBridge | null): void {
  if (bridge !== null) void bridge.acknowledge().catch(() => {});
}

/** Called when the desktop sync screen is left: an idle receiver closes, a running sync continues. */
export function syncScreenLeft(bridge: DeviceSyncUiBridge | null): void {
  if (bridge !== null) void bridge.leave().catch(() => {});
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
  /** Tests render the empty-search hint after a search found nothing. */
  initialSearched?: boolean;
  now?: Date;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Moves focus into an in-page alert dialog when it opens and back when it closes. */
function useDialogFocus<T extends HTMLElement>(open: boolean) {
  const ref = useRef<T | null>(null);
  const restore = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) return;
    restore.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    ref.current?.focus({ preventScroll: true });
    return () => {
      const target = restore.current;
      restore.current = null;
      if (target !== null && target.isConnected) target.focus({ preventScroll: true });
    };
  }, [open]);
  return ref;
}

function ToneMessage({ message, tone }: { message: string; tone: DeviceSyncMessageTone | null }) {
  if (tone === "info" || tone === "warning") {
    return (
      <p
        className={tone === "info" ? "device-sync-notice is-info" : "device-sync-notice is-warning"}
        role="status"
      >
        {message}
      </p>
    );
  }
  return (
    <p className="device-sync-error" role="alert">
      {message}
    </p>
  );
}

function ReportBlock({ report }: { report: NonNullable<DeviceSyncState["result"]> }) {
  const body = reportBody(report);
  return (
    <div className="device-sync-result">
      <p className="device-sync-result-headline">{reportHeadline(report)}</p>
      {body.kind === "empty" ? (
        <p className="device-sync-result-empty">{body.text}</p>
      ) : (
        <div className="device-sync-result-directions">
          {body.directions.map((direction) => (
            <div key={direction.label} className="device-sync-result-direction">
              <p className="device-sync-result-label">{direction.label}</p>
              {direction.items.length === 0 ? (
                <p className="device-sync-result-empty">изменений нет</p>
              ) : (
                <ul className="device-sync-result-counts">
                  {direction.items.map((item) => (
                    <li key={item} className="device-sync-count">
                      {item}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
      {report.error !== null && (
        <p className="device-sync-error" role="alert">
          {report.error}
        </p>
      )}
      {report.warning !== null && (
        <p className="device-sync-notice is-warning" role="status">
          {report.warning}
        </p>
      )}
    </div>
  );
}

/**
 * «Синхронизация с телефоном»: the desktop side of the device sync. Idle shows
 * «Принимать телефон» and the saved last report; waiting shows the six-digit
 * code with its countdown (or «Код истёк» with «Новый код»), the manual address
 * and the paired phones; a running sync shows the shared progress block and the
 * phone's activity; a pending replace asks «Подтвердить» / «Отклонить».
 */
export function DeviceSyncScreen({
  role = "host",
  bridge,
  guestBridge,
  initialState,
  initialGuestState,
  initialChoiceOpen = false,
  initialSearched = false,
  now,
}: DeviceSyncScreenProps) {
  if (role === "guest") {
    return (
      <GuestSyncScreen
        bridge={guestBridge ?? null}
        initialState={initialGuestState ?? null}
        initialChoiceOpen={initialChoiceOpen}
        initialSearched={initialSearched}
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
  const [forgetConfirmId, setForgetConfirmId] = useState<string | null>(null);
  const clock = now ?? new Date();
  const bridgeRef = useRef(resolvedBridge);
  const { refresh } = useRuntime();
  const wasSyncing = useRef(false);
  const syncing =
    state !== null && state.result === null && (state.phase === "syncing" || state.progress !== null);
  const pendingReplaceRef = useDialogFocus<HTMLElement>(state?.pendingReplace != null);

  // The receiver listens only while this screen is open: leaving while idle
  // closes it, leaving during a sync lets the sync finish and closes then.
  useEffect(() => {
    const active = bridgeRef.current;
    syncScreenEntered(active);
    return () => syncScreenLeft(active);
  }, []);

  // A finished sync may have changed vacancies, tags or marks behind the
  // sidebar: reload the shell once so its counts follow the new data.
  useEffect(() => {
    if (syncFinished(wasSyncing.current, syncing)) refresh();
    wasSyncing.current = syncing;
  }, [syncing, refresh]);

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

  const forget = (id: string): void => {
    if (busy || syncing) return;
    setForgetConfirmId(null);
    run((active) => active.forget(id));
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

  const codeLive = state.code !== null && !state.codeExpired && !state.codeBlocked;
  const remainingMs =
    state.expiresAt === null ? null : Math.max(0, Date.parse(state.expiresAt) - clock.getTime());

  const devices = state.devices.length > 0 && (
    <section className="device-sync-card device-sync-devices">
      <h2>Подключённые телефоны</h2>
      <ul>
        {state.devices.map((device) => (
          <li key={device.id}>
            <div className="device-sync-device-line">
              <span className="device-sync-name">{device.name}</span>
              <span className="device-sync-when">
                {device.lastSyncAt === null
                  ? "ещё не синхронизировался"
                  : `последняя синхронизация: ${formatPublished(device.lastSyncAt, clock)}`}
              </span>
            </div>
            {forgetConfirmId === device.id ? (
              <div className="device-sync-row-confirm">
                <span>Забыть телефон «{device.name}»?</span>
                <div className="device-sync-choice-actions">
                  <button
                    type="button"
                    className="device-sync-button device-sync-button-danger"
                    disabled={busy || syncing}
                    onClick={() => forget(device.id)}
                  >
                    Забыть
                  </button>
                  <button
                    type="button"
                    className="device-sync-button device-sync-button-secondary"
                    disabled={busy}
                    onClick={() => setForgetConfirmId(null)}
                  >
                    Отмена
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="device-sync-button device-sync-button-danger-quiet"
                disabled={busy || syncing}
                onClick={() => setForgetConfirmId(device.id)}
              >
                Забыть
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );

  return (
    <main className="shell device-sync">
      <header className="device-sync-header">
        <h1>Синхронизация с телефоном</h1>
        <p className="device-sync-lead">
          Метки, заметки, теги, скрытые работодатели, вакансии, контакты и картинки переезжают
          между этим компьютером и телефоном по домашней сети Wi-Fi. Интернет и аккаунты не
          нужны.
        </p>
      </header>

      {error !== null && (
        <p className="device-sync-error" role="alert">
          {error}
        </p>
      )}

      {!state.open && (
        <>
          <section className="device-sync-card device-sync-idle">
            <button
              type="button"
              className="device-sync-button device-sync-button-primary"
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
          {state.lastReport !== null && (
            <section className="device-sync-card device-sync-last-report">
              <h2>Прошлая синхронизация</h2>
              <ReportBlock report={state.lastReport} />
              <p className="device-sync-when">
                {formatPublished(state.lastReport.completedAt, clock)}
              </p>
            </section>
          )}
        </>
      )}

      {state.open && (
        <>
          <section className="device-sync-card device-sync-waiting">
            {codeLive && (
              <div className="device-sync-code-block">
                <p className="device-sync-label">Введите этот код на телефоне:</p>
                <p className="device-sync-code" aria-label="Код подключения">
                  {state.code}
                </p>
                {remainingMs !== null && (
                  <p className="device-sync-expires">
                    Код действует ещё {formatElapsed(remainingMs)}
                  </p>
                )}
              </div>
            )}
            {!codeLive && (
              <div className="device-sync-renew">
                <p className="device-sync-code-expired" role="status">
                  {state.codeBlocked ? "Слишком много неверных попыток" : "Код истёк"}
                </p>
                <p className="device-sync-expires">
                  Нажмите «Новый код» — телефон вводит новый код без закрытия окна.
                </p>
                <button
                  type="button"
                  className="device-sync-button device-sync-button-primary"
                  disabled={busy}
                  onClick={() => run((active) => active.newCode())}
                >
                  Новый код
                </button>
              </div>
            )}
            {state.url !== null && (
              <div className="device-sync-address">
                <p className="device-sync-address-label">
                  Если телефон не находит компьютер сам, введите адрес:
                </p>
                <p className="device-sync-address-value">
                  <code>{state.url}</code>
                </p>
              </div>
            )}

            {syncing && (
              <div className="device-sync-progress-card">
                <DeviceSyncProgress
                  progress={state.progress}
                  stageLine={
                    state.progress !== null ? hostProgressLine(state.progress) : "Ожидаю телефон…"
                  }
                  peerLine={phoneActivityLine(state.peerActivity)}
                  startedAt={state.startedAt}
                  clock={clock}
                />
              </div>
            )}

            {state.message !== null && !syncing && (
              <p className="device-sync-message">{state.message}</p>
            )}

            {state.result !== null && (
              <div className="device-sync-result-card">
                <ReportBlock report={state.result} />
              </div>
            )}

            <div className="device-sync-waiting-footer">
              <button
                type="button"
                className="device-sync-button device-sync-button-secondary"
                disabled={busy}
                onClick={() => run((active) => active.close())}
              >
                {state.result !== null ? "Закрыть" : "Отменить"}
              </button>
            </div>
          </section>

          {state.pendingReplace !== null && (
            <section
              ref={pendingReplaceRef}
              tabIndex={-1}
              className="device-sync-card device-sync-confirm"
              role="alertdialog"
              aria-label="Подтверждение замены"
            >
              <h2 className="device-sync-card-title">Заменить данные на компьютере?</h2>
              <p>
                Телефон «{state.pendingReplace.deviceName}» просит заменить данные на
                компьютере своими. Ваши метки, заметки, теги, вакансии и картинки на
                компьютере будут заменены.
              </p>
              <div className="device-sync-confirm-buttons">
                <button
                  type="button"
                  className="device-sync-button device-sync-button-danger"
                  disabled={busy}
                  onClick={() => run((active) => active.answerReplace(true))}
                >
                  Подтвердить
                </button>
                <button
                  type="button"
                  className="device-sync-button device-sync-button-secondary"
                  disabled={busy}
                  onClick={() => run((active) => active.answerReplace(false))}
                >
                  Отклонить
                </button>
              </div>
            </section>
          )}
        </>
      )}

      {devices}
    </main>
  );
}

const CHOICE_LABELS: {
  mode: SyncMode;
  label: string;
  badge: string;
  tone: "accent" | "danger";
  note: string;
}[] = [
  {
    mode: "merge",
    label: "Объединить данные",
    badge: "Рекомендуется",
    tone: "accent",
    note: "Метки, заметки и теги с обоих устройств сложатся вместе; недостающие вакансии и картинки приедут с другой стороны; более поздняя правка побеждает.",
  },
  {
    mode: "server-source",
    label: "Заменить данные на телефоне данными с компьютера",
    badge: "Сотрёт данные телефона",
    tone: "danger",
    note: "Вакансии, контакты и картинки на телефоне станут как на компьютере; всё, что вы отметили на телефоне, будет удалено. Данные компьютера не изменятся.",
  },
  {
    mode: "client-source",
    label: "Заменить данные на компьютере данными с телефона",
    badge: "Сотрёт данные компьютера",
    tone: "danger",
    note: "Компьютер попросит подтверждение; после него его вакансии, метки, заметки и теги станут как на телефоне, а данные, которые есть только на компьютере, будут удалены.",
  },
];

const REPLACE_CONFIRM: Record<
  Exclude<SyncMode, "merge">,
  { title: string; text: string; confirmLabel: string }
> = {
  "server-source": {
    title: "Заменить данные на телефоне?",
    text: "Все метки, заметки, теги, вакансии и картинки, которые есть только на телефоне, будут удалены. После этого телефон станет копией компьютера. Данные на компьютере не изменятся.",
    confirmLabel: "Заменить данные на телефоне",
  },
  "client-source": {
    title: "Заменить данные на компьютере?",
    text: "Компьютер попросит подтверждение. После него его вакансии, метки, заметки и теги станут как на телефоне, а данные, которые есть только на компьютере, будут удалены.",
    confirmLabel: "Заменить данные на компьютере",
  },
};

function GuestSyncScreen({
  bridge,
  initialState,
  initialChoiceOpen,
  initialSearched,
  now,
}: {
  bridge: DeviceSyncGuestBridge | null;
  initialState: DeviceSyncGuestState | null;
  initialChoiceOpen: boolean;
  initialSearched: boolean;
  now?: Date;
}) {
  const [state, setState] = useState<DeviceSyncGuestState | null>(initialState);
  const [address, setAddress] = useState(() => initialState?.prefillAddress ?? "");
  const [code, setCode] = useState("");
  const [choiceOpen, setChoiceOpen] = useState(initialChoiceOpen);
  const [selectedMode, setSelectedMode] = useState<SyncMode>("merge");
  const [confirmMode, setConfirmMode] = useState<Exclude<SyncMode, "merge"> | null>(null);
  const [forgetOpen, setForgetOpen] = useState(false);
  const [finding, setFinding] = useState(false);
  const [searched, setSearched] = useState(initialSearched);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const clock = now ?? new Date();
  const { refresh } = useRuntime();
  const wasSyncing = useRef(false);
  const replaceConfirmRef = useDialogFocus<HTMLDivElement>(confirmMode !== null);
  const forgetConfirmRef = useDialogFocus<HTMLDivElement>(forgetOpen);
  const syncing = state?.syncing ?? false;
  const pairedId = state?.paired?.id ?? null;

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

  const prefill = state?.prefillAddress ?? null;
  useEffect(() => {
    if (prefill !== null && address === "") setAddress(prefill);
  }, [prefill, address]);

  // A lost pairing closes any choice or confirmation left open on the paired screen.
  useEffect(() => {
    if (pairedId === null) {
      setChoiceOpen(false);
      setConfirmMode(null);
      setForgetOpen(false);
    }
  }, [pairedId]);

  // A finished sync may have changed vacancies, tags or marks behind the
  // sidebar: reload the shell once so its counts follow the new data.
  useEffect(() => {
    if (syncFinished(wasSyncing.current, syncing)) refresh();
    wasSyncing.current = syncing;
  }, [syncing, refresh]);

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

  const find = (): void => {
    if (bridge === null || busy) return;
    setBusy(true);
    setError(null);
    setFinding(true);
    bridge
      .discover()
      .then((next) => {
        setState(next);
        setSearched(true);
      })
      .catch((thrown: unknown) => {
        setError(errorText(thrown));
      })
      .finally(() => {
        setBusy(false);
        setFinding(false);
      });
  };

  const openChoice = (): void => {
    setSelectedMode("merge");
    setConfirmMode(null);
    setChoiceOpen(true);
  };

  const closeChoice = (): void => {
    setChoiceOpen(false);
    setConfirmMode(null);
  };

  const continueChoice = (): void => {
    if (selectedMode === "merge") {
      closeChoice();
      run((active) => active.sync("merge"));
      return;
    }
    setConfirmMode(selectedMode);
  };

  const confirmReplace = (): void => {
    const mode = confirmMode;
    if (mode === null) return;
    closeChoice();
    run((active) => active.sync(mode));
  };

  const forgetComputer = (): void => {
    setForgetOpen(false);
    setSearched(false);
    run((active) => active.forget());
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
    const searching = finding || state.searching;
    return (
      <main className="shell device-sync">
        <header className="device-sync-header">
          <h1>Синхронизация с компьютером</h1>
          <ol className="device-sync-steps">
            <li>На компьютере откройте «Синхронизация» и нажмите «Принимать телефон».</li>
            <li>Оба устройства должны быть в одной сети Wi-Fi.</li>
          </ol>
        </header>

        {error !== null && error !== state.message && (
          <p className="device-sync-error" role="alert">
            {error}
          </p>
        )}
        {state.message !== null && (
          <ToneMessage message={state.message} tone={state.messageTone} />
        )}

        <section className="device-sync-card device-sync-search">
          <h2 className="device-sync-card-title">Найти компьютер в сети</h2>
          <button
            type="button"
            className="device-sync-button device-sync-button-primary"
            disabled={busy || searching}
            onClick={find}
          >
            {searching ? "Ищу компьютеры…" : "Найти компьютер"}
          </button>
          {state.discovered.length > 0 && (
            <>
              <h3 className="device-sync-subtitle">Найденные компьютеры</h3>
              <ul className="device-sync-found-list">
                {state.discovered.map((computer) => {
                  const target = `${computer.address}:${computer.port}`;
                  const selected = address.trim() === target;
                  return (
                    <li key={target}>
                      <button
                        type="button"
                        className={
                          selected ? "device-sync-found is-selected" : "device-sync-found"
                        }
                        aria-label={`${computer.name} — ${target}`}
                        aria-pressed={selected}
                        onClick={() => setAddress(target)}
                      >
                        <span className="device-sync-found-main">
                          <span className="device-sync-found-name">{computer.name}</span>
                          <span className="device-sync-found-address">{target}</span>
                        </span>
                        {selected && (
                          <span className="device-sync-found-mark" aria-hidden="true">
                            ✓
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {searched && !searching && state.discovered.length === 0 && state.message === null && (
            <p className="device-sync-hint" role="status">
              Компьютеры не найдены. Проверьте, что на компьютере открыт экран «Синхронизация»
              и нажата кнопка «Принимать телефон», а устройства в одной сети Wi-Fi.
            </p>
          )}
        </section>

        <p className="device-sync-or">или ввести вручную</p>

        <form
          className="device-sync-card device-sync-form"
          onSubmit={(event) => {
            event.preventDefault();
            setSearched(false);
            run((active) => active.pair(address, code));
          }}
        >
          <label className="device-sync-field">
            <span className="device-sync-field-label">Адрес компьютера</span>
            <input
              type="text"
              value={address}
              placeholder="192.168.1.5:51823"
              onChange={(event) => setAddress(event.target.value)}
            />
          </label>
          <label className="device-sync-field">
            <span className="device-sync-field-label">Код с компьютера</span>
            <input
              type="text"
              className="device-sync-code-input"
              inputMode="numeric"
              value={code}
              placeholder="000000"
              onChange={(event) => setCode(event.target.value)}
            />
          </label>
          <button
            type="submit"
            className="device-sync-button device-sync-button-primary"
            disabled={busy || address.trim() === "" || code.trim() === ""}
          >
            Подключить
          </button>
        </form>
      </main>
    );
  }

  const peerLine =
    serverActionLine(state.serverPhase) ??
    (state.peerActivity !== null ? hostProgressLine(state.peerActivity) : null);
  const findingNow = finding || state.searching;

  return (
    <main className="shell device-sync">
      <header className="device-sync-header">
        <h1>Синхронизация с компьютером</h1>
      </header>

      {error !== null && error !== state.message && (
        <p className="device-sync-error" role="alert">
          {error}
        </p>
      )}
      {state.message !== null && (
        <ToneMessage message={state.message} tone={state.messageTone} />
      )}

      <section className="device-sync-card device-sync-device-card">
        <p className="device-sync-device-label">Компьютер</p>
        <p className="device-sync-device-name">{paired.name}</p>
        <p className="device-sync-device-meta">
          {paired.lastSyncAt === null
            ? "Ещё не синхронизировались"
            : `Последняя синхронизация: ${formatPublished(paired.lastSyncAt, clock)}`}
        </p>
      </section>

      {state.waitingForConfirm && (
        <p className="device-sync-notice is-info" role="status">
          Подтвердите замену на компьютере…
        </p>
      )}
      {state.syncing && (
        <section className="device-sync-card">
          <DeviceSyncProgress
            progress={state.progress}
            stageLine={
              state.progress !== null
                ? progressLine(state.progress)
                : state.waitingForConfirm
                  ? null
                  : "Синхронизирую…"
            }
            peerLine={peerLine}
            startedAt={state.startedAt}
            clock={clock}
          />
        </section>
      )}
      {state.result !== null && (
        <section className="device-sync-card">
          <ReportBlock report={state.result} />
        </section>
      )}

      {state.lastReport !== null && !state.syncing && state.result === null && (
        <section className="device-sync-card device-sync-last-report">
          <h2>Прошлая синхронизация</h2>
          <ReportBlock report={state.lastReport} />
          <p className="device-sync-when">
            {formatPublished(state.lastReport.completedAt, clock)}
          </p>
        </section>
      )}

      {choiceOpen ? (
        <section className="device-sync-card device-sync-choices" aria-label="Что сделать с данными">
          {confirmMode === null ? (
            <fieldset className="device-sync-choice-set">
              <legend className="device-sync-card-title">Что сделать с данными?</legend>
              <p className="device-sync-hint">
                Это первая синхронизация с этим компьютером. Выберите, как поступить с данными.
              </p>
              {CHOICE_LABELS.map((option) => {
                const selected = selectedMode === option.mode;
                return (
                  <label
                    key={option.mode}
                    className={
                      selected ? "device-sync-choice is-selected" : "device-sync-choice"
                    }
                  >
                    <input
                      type="radio"
                      name="device-sync-mode"
                      value={option.mode}
                      checked={selected}
                      onChange={() => setSelectedMode(option.mode)}
                    />
                    <span className="device-sync-choice-body">
                      <span className="device-sync-choice-head">
                        <span className="device-sync-choice-title">{option.label}</span>
                        <span
                          className={
                            option.tone === "danger"
                              ? "device-sync-badge is-danger"
                              : "device-sync-badge"
                          }
                        >
                          {option.badge}
                        </span>
                      </span>
                      <span className="device-sync-choice-note">{option.note}</span>
                    </span>
                  </label>
                );
              })}
              <div className="device-sync-choice-actions">
                <button
                  type="button"
                  className="device-sync-button device-sync-button-primary"
                  disabled={busy}
                  onClick={continueChoice}
                >
                  Продолжить
                </button>
                <button
                  type="button"
                  className="device-sync-button device-sync-button-secondary"
                  disabled={busy}
                  onClick={closeChoice}
                >
                  Отмена
                </button>
              </div>
            </fieldset>
          ) : (
            <div
              ref={replaceConfirmRef}
              tabIndex={-1}
              className="device-sync-confirm-box"
              role="alertdialog"
              aria-label={REPLACE_CONFIRM[confirmMode].title}
            >
              <h2 className="device-sync-card-title">{REPLACE_CONFIRM[confirmMode].title}</h2>
              <p>{REPLACE_CONFIRM[confirmMode].text}</p>
              <div className="device-sync-choice-actions">
                <button
                  type="button"
                  className="device-sync-button device-sync-button-danger"
                  disabled={busy}
                  onClick={confirmReplace}
                >
                  {REPLACE_CONFIRM[confirmMode].confirmLabel}
                </button>
                <button
                  type="button"
                  className="device-sync-button device-sync-button-secondary"
                  disabled={busy}
                  onClick={() => setConfirmMode(null)}
                >
                  Назад
                </button>
              </div>
            </div>
          )}
        </section>
      ) : (
        <>
          <section className="device-sync-card device-sync-actions" aria-label="Действия синхронизации">
            <button
              type="button"
              className="device-sync-button device-sync-button-primary"
              disabled={busy || state.syncing}
              onClick={() =>
                paired.firstSync
                  ? openChoice()
                  : run((active) => active.sync("merge"))
              }
            >
              Синхронизировать
            </button>
            <button
              type="button"
              className="device-sync-button device-sync-button-secondary"
              disabled={busy || state.syncing}
              onClick={openChoice}
            >
              Заменить данные…
            </button>
            <button
              type="button"
              className="device-sync-button device-sync-button-secondary"
              disabled={busy || state.syncing || findingNow}
              onClick={find}
            >
              {findingNow ? "Ищу компьютер…" : "Найти компьютер заново"}
            </button>
          </section>
          <section className="device-sync-card device-sync-danger-zone">
            <h2 className="device-sync-section-title">Опасная зона</h2>
            {forgetOpen ? (
              <div
                ref={forgetConfirmRef}
                tabIndex={-1}
                className="device-sync-confirm-box"
                role="alertdialog"
                aria-label="Забыть компьютер?"
              >
                <p>Данные на телефоне останутся. Для новой синхронизации придётся снова ввести код.</p>
                <div className="device-sync-choice-actions">
                  <button
                    type="button"
                    className="device-sync-button device-sync-button-danger"
                    disabled={busy || state.syncing}
                    onClick={forgetComputer}
                  >
                    Забыть
                  </button>
                  <button
                    type="button"
                    className="device-sync-button device-sync-button-secondary"
                    disabled={busy}
                    onClick={() => setForgetOpen(false)}
                  >
                    Отмена
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="device-sync-button device-sync-button-danger-quiet"
                disabled={busy || state.syncing}
                onClick={() => setForgetOpen(true)}
              >
                Забыть компьютер
              </button>
            )}
          </section>
        </>
      )}
    </main>
  );
}
