import type {
  ApplySummary,
  SyncPhase,
  SyncProgress,
  SyncReport,
  SyncStage,
} from "../core/domain/device-sync";

/**
 * Russian texts and numbers for the device-sync screens: one place for the
 * percent of a running sync, the stage lines and the final two-way report,
 * shared by the desktop window, the phone and the sidebar strip.
 */

/** The share of the whole sync each stage takes, in percents summing to 100. */
export const SYNC_STAGE_WEIGHTS: Record<SyncStage, number> = {
  inventory: 5,
  exchange: 25,
  upload: 20,
  apply: 20,
  download: 30,
};

const STAGE_ORDER: SyncStage[] = ["inventory", "exchange", "upload", "apply", "download"];

/** Overall percent of a running sync: completed stages plus the current stage's share. */
export function syncPercent(progress: SyncProgress | null): number | null {
  if (progress === null) return null;
  let before = 0;
  for (const stage of STAGE_ORDER) {
    if (stage === progress.stage) break;
    before += SYNC_STAGE_WEIGHTS[stage];
  }
  const share = progress.total > 0 ? Math.min(1, Math.max(0, progress.done / progress.total)) : 1;
  return Math.min(100, Math.round(before + SYNC_STAGE_WEIGHTS[progress.stage] * share));
}

/** The phone's own stage line. */
export function progressLine(progress: SyncProgress): string {
  switch (progress.stage) {
    case "inventory":
      return "Сверка данных…";
    case "exchange":
      return "Обмен данными…";
    case "upload":
      return `Отдаю картинки: ${progress.done} из ${progress.total}`;
    case "apply":
      return "Сохранение данных…";
    case "download":
      return `Принимаю картинки: ${progress.done} из ${progress.total}`;
  }
}

/** The desktop's own stage line, in the computer's voice. */
export function hostProgressLine(progress: SyncProgress): string {
  switch (progress.stage) {
    case "inventory":
      return "Сверка данных…";
    case "exchange":
      return "Обмен данными…";
    case "upload":
      return `Принимаю картинки: ${progress.done} из ${progress.total}`;
    case "apply":
      return "Сохранение данных…";
    case "download":
      return `Отдаю картинки: ${progress.done} из ${progress.total}`;
  }
}

/** What the phone reports doing, as the desktop screen reads it. */
export function phoneActivityLine(peer: SyncProgress | null): string | null {
  if (peer === null) return null;
  switch (peer.stage) {
    case "inventory":
      return "Телефон сверяет данные…";
    case "exchange":
      return "Телефон готовит данные…";
    case "upload":
      return `Телефон отдаёт картинки: ${peer.done} из ${peer.total}`;
    case "apply":
      return "Телефон сохраняет данные…";
    case "download":
      return `Телефон принимает картинки: ${peer.done} из ${peer.total}`;
  }
}

/** What the computer is doing, as the phone reads `GET /status`. */
export function serverActionLine(phase: SyncPhase | null): string | null {
  switch (phase) {
    case "receiving":
      return "Компьютер сохраняет данные…";
    case "building":
      return "Компьютер собирает данные для телефона…";
    case "images-in":
      return "Компьютер принимает картинки…";
    case "images-out":
      return "Компьютер отдаёт картинки…";
    case "awaiting-confirm":
      return "Ждём подтверждения на компьютере…";
    case "waiting-phone":
      return "Компьютер ждёт телефон…";
    default:
      return null;
  }
}

/** `8 с`, `1 мин 12 с`, `2 мин`. */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 60) return `${total} с`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return seconds === 0 ? `${minutes} мин` : `${minutes} мин ${seconds} с`;
}

/** The running clock next to «идёт»: `0:14`, `1:05`. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** True on the poll where a running sync has just settled; the shell then reloads its data. */
export function syncFinished(wasSyncing: boolean, isSyncing: boolean): boolean {
  return wasSyncing && !isSyncing;
}

/** Whether the desktop sync state describes a running sync (for the sidebar strip). */
export function deviceSyncRunning(state: { open: boolean; phase: string } | null): boolean {
  return state !== null && state.open && state.phase === "syncing";
}

/** Whether a summary changed anything at all. */
export function hasChanges(summary: ApplySummary): boolean {
  return (
    summary.stubs +
      summary.vacancies +
      summary.contacts +
      summary.images +
      summary.ocr +
      summary.state +
      summary.hidden +
      summary.tags +
      summary.links +
      summary.dropped >
    0
  );
}

/** One direction of the report: its label and the non-zero counters, in a fixed order. */
export interface ReportDirection {
  label: string;
  items: string[];
}

/** The body of the finished-sync report: either the «already matched» line or two directions. */
export type ReportBody =
  | { kind: "empty"; text: string }
  | { kind: "directions"; directions: ReportDirection[] };

function summaryCountItems(summary: ApplySummary): string[] {
  const parts: string[] = [];
  const vacancies = summary.vacancies + summary.stubs;
  if (vacancies > 0) parts.push(`вакансии ${vacancies}`);
  if (summary.contacts > 0) parts.push(`контакты ${summary.contacts}`);
  if (summary.images > 0) parts.push(`картинки ${summary.images}`);
  if (summary.state > 0) parts.push(`метки и заметки ${summary.state}`);
  if (summary.tags > 0) parts.push(`теги ${summary.tags}`);
  if (summary.links > 0) parts.push(`привязки тегов ${summary.links}`);
  if (summary.hidden > 0) parts.push(`скрытые работодатели ${summary.hidden}`);
  if (summary.ocr > 0) parts.push(`OCR ${summary.ocr}`);
  if (summary.dropped > 0) parts.push(`пропущено ${summary.dropped}`);
  return parts;
}

/** «Готово за 1 мин 12 с» or «Не удалось за 8 с». */
export function reportHeadline(report: SyncReport): string {
  const prefix = report.error !== null ? "Не удалось" : report.lost ? "Связь потеряна" : "Готово";
  return `${prefix} за ${formatDuration(report.durationMs)}`;
}

/** The structured body of a finished sync, used by the report cards on both screens. */
export function reportBody(report: SyncReport): ReportBody {
  const changedPhone = report.toPhone !== null && hasChanges(report.toPhone);
  const changedDesktop = report.toDesktop !== null && hasChanges(report.toDesktop);
  if (!changedPhone && !changedDesktop) {
    return { kind: "empty", text: "Изменений нет — устройства уже совпадали" };
  }
  const direction = (label: string, summary: ApplySummary | null): ReportDirection => ({
    label,
    items: summary === null ? [] : summaryCountItems(summary),
  });
  return {
    kind: "directions",
    directions: [
      direction("Компьютер → телефон", report.toPhone),
      direction("Телефон → компьютер", report.toDesktop),
    ],
  };
}

/** The direction lines of a finished sync; one «ничего не изменилось» line when both are empty. */
export function reportLines(report: SyncReport): string[] {
  const body = reportBody(report);
  if (body.kind === "empty") return [body.text];
  return body.directions.map(
    ({ label, items }) => `${label}: ${items.length === 0 ? "изменений нет" : items.join(", ")}`,
  );
}

function isSummary(value: unknown): value is ApplySummary {
  if (typeof value !== "object" || value === null) return false;
  const source = value as Record<string, unknown>;
  return [
    "stubs",
    "vacancies",
    "contacts",
    "images",
    "ocr",
    "state",
    "hidden",
    "tags",
    "links",
    "dropped",
  ].every((key) => typeof source[key] === "number");
}

/** Reads the report saved in `settings`; malformed or foreign JSON is no report. */
export function parseSyncReport(raw: string | null): SyncReport | null {
  if (raw === null || raw === "") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const source = parsed as Record<string, unknown>;
  if (typeof source.completedAt !== "string" || typeof source.durationMs !== "number") {
    return null;
  }
  if (source.toPhone !== null && !isSummary(source.toPhone)) return null;
  if (source.toDesktop !== null && !isSummary(source.toDesktop)) return null;
  return {
    completedAt: source.completedAt,
    durationMs: source.durationMs,
    toPhone: (source.toPhone as ApplySummary | null) ?? null,
    toDesktop: (source.toDesktop as ApplySummary | null) ?? null,
    warning: typeof source.warning === "string" ? source.warning : null,
    error: typeof source.error === "string" ? source.error : null,
    lost: source.lost === true,
  };
}
