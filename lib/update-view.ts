import type { UpdateErrorCode, UpdateState } from "./update-types";

/**
 * Plain-language view of the updater's state for the modal dialog.
 *
 * All Russian wording lives here (not in the Electron process and not in the
 * dialog markup), so every phase and error code is exercised by a plain unit
 * test without a DOM. `UpdateDialog` only lays out what `updateView` returns.
 */
export interface UpdateAction {
  kind: "install" | "check";
  label: string;
}

export interface UpdateClose {
  action: "close" | "cancel";
  label: string;
}

export interface UpdateView {
  title: string;
  message: string;
  /** "Сейчас установлена версия … Новая версия — …" when a newer version is known. */
  versions: string | null;
  /** Release notes as plain text, or null when there are none to show. */
  notes: string | null;
  /** Fraction 0..1 for the progress bar, or null when the size is unknown. */
  progress: number | null;
  /** Human-readable download progress, e.g. "12,4 из 135,6 МБ". */
  progressText: string | null;
  confirm: UpdateAction | null;
  close: UpdateClose | null;
  /** A request is on its way; action buttons cannot be pressed again. */
  busy: boolean;
}

function megabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1).replace(".", ",");
}

function versionsLine(state: UpdateState): string | null {
  if (state.latestVersion === null) return null;
  return `Сейчас установлена версия ${state.currentVersion}. Новая версия — ${state.latestVersion}.`;
}

const ERROR_TEXT: Record<UpdateErrorCode, { title: string; message: string }> = {
  network: {
    title: "Не удалось проверить обновления",
    message: "Нет связи с GitHub. Проверьте подключение к интернету и попробуйте ещё раз.",
  },
  "no-asset": {
    title: "Обновление не найдено",
    message:
      "В последнем релизе нет подходящего файла обновления или его контрольной суммы. " +
      "Попробуйте проверить обновления позже.",
  },
  checksum: {
    title: "Файл обновления повреждён",
    message:
      "Скачанный файл не совпал с контрольной суммой, поэтому устанавливать его нельзя. " +
      "Программа осталась прежней. Попробуйте скачать обновление ещё раз.",
  },
  download: {
    title: "Не удалось скачать обновление",
    message:
      "Загрузка не удалась. Проверьте подключение к интернету и попробуйте ещё раз.",
  },
  extract: {
    title: "Не удалось подготовить обновление",
    message:
      "Скачанный архив не распаковался или не подошёл к этой версии программы. " +
      "Программа осталась прежней. Попробуйте ещё раз.",
  },
  launch: {
    title: "Не удалось запустить установку",
    message:
      "Помощник обновления не запустился. Закройте программу и откройте её снова; " +
      "если не поможет, скачайте новую версию с GitHub вручную.",
  },
  permission: {
    title: "Нужно разрешение",
    message:
      "Разрешите этой программе установку приложений в открывшемся окне настроек, " +
      "затем нажмите «Повторить».",
  },
  install: {
    title: "Не удалось запустить установку",
    message:
      "Системный установщик не открылся. Попробуйте ещё раз; если не поможет, " +
      "скачайте новую версию с GitHub вручную.",
  },
  "crawl-running": {
    title: "Идёт сбор вакансий",
    message:
      "Обновление не начнётся, пока идёт сбор вакансий. Дождитесь его окончания " +
      "и нажмите «Повторить».",
  },
  unknown: {
    title: "Не удалось обновить программу",
    message: "Что-то пошло не так. Программа осталась прежней. Попробуйте ещё раз.",
  },
};

export function updateView(state: UpdateState): UpdateView {
  const versions = versionsLine(state);
  switch (state.phase) {
    case "idle":
    case "checking":
      return {
        title: "Проверка обновлений",
        message: "Смотрим, не вышла ли новая версия программы…",
        versions: null,
        notes: null,
        progress: null,
        progressText: null,
        confirm: null,
        close: { action: "close", label: "Закрыть" },
        busy: true,
      };
    case "upToDate":
      return {
        title: "Обновление не требуется",
        message: `У вас уже установлена последняя версия — ${state.currentVersion}.`,
        versions: null,
        notes: null,
        progress: null,
        progressText: null,
        confirm: null,
        close: { action: "close", label: "Закрыть" },
        busy: false,
      };
    case "available":
      return {
        title:
          state.latestVersion === null
            ? "Доступно обновление"
            : `Доступно обновление ${state.latestVersion}`,
        message:
          "Программа скачает обновление, проверит его и установит новую версию. " +
          "Вакансии, метки и заметки останутся на месте.",
        versions,
        notes: state.notes.trim() === "" ? null : state.notes.trim(),
        progress: null,
        progressText: null,
        confirm: { kind: "install", label: "Обновить сейчас" },
        close: { action: "close", label: "Позже" },
        busy: false,
      };
    case "downloading": {
      const fraction =
        state.totalBytes > 0
          ? Math.min(1, Math.max(0, state.receivedBytes / state.totalBytes))
          : null;
      const progressText =
        state.totalBytes > 0
          ? `${megabytes(state.receivedBytes)} из ${megabytes(state.totalBytes)} МБ`
          : `${megabytes(state.receivedBytes)} МБ`;
      return {
        title:
          state.latestVersion === null
            ? "Загрузка обновления"
            : `Загружается обновление ${state.latestVersion}`,
        message:
          "Скачиваем файл обновления. После загрузки программа проверит его " +
          "и установит новую версию.",
        versions,
        notes: null,
        progress: fraction,
        progressText,
        confirm: null,
        close: { action: "cancel", label: "Отменить загрузку" },
        busy: true,
      };
    }
    case "preparing":
      return {
        title: "Подготовка обновления",
        message:
          "Распаковываем и проверяем скачанный файл. Это может занять полминуты. " +
          "После проверки программа закроется, установит новую версию и откроется снова.",
        versions,
        notes: null,
        progress: null,
        progressText: null,
        confirm: null,
        close: { action: "cancel", label: "Отменить подготовку" },
        busy: true,
      };
    case "installing":
      return {
        title: "Установка обновления",
        message:
          "Программа закроется, установит новую версию и откроется снова. " +
          "Ваши данные останутся на месте.",
        versions,
        notes: null,
        progress: null,
        progressText: null,
        confirm: null,
        close: null,
        busy: true,
      };
    case "error": {
      const error = state.error ?? { code: "unknown" as const, retry: "check" as const };
      const text = ERROR_TEXT[error.code] ?? ERROR_TEXT.unknown;
      const confirm: UpdateAction =
        error.retry === "install"
          ? { kind: "install", label: "Повторить" }
          : { kind: "check", label: "Проверить снова" };
      return {
        title: text.title,
        message: text.message,
        versions,
        notes: null,
        progress: null,
        progressText: null,
        confirm,
        close: { action: "close", label: "Закрыть" },
        busy: false,
      };
    }
  }
}

export interface UpdateFooterOffer {
  /** The newer version shown in the badge, or null when the check did not name one. */
  badge: string | null;
}

/** What «Обновить программу» should show, or null while the footer button stays hidden. */
export function updateFooterButton(state: UpdateState): UpdateFooterOffer | null {
  if (state.phase !== "available") return null;
  return { badge: state.latestVersion };
}

/** Whether a manual check should ask GitHub instead of showing the known answer. */
export function updateNeedsCheck(state: UpdateState | null): boolean {
  if (state === null) return true;
  if (state.phase === "idle" || state.phase === "upToDate") return true;
  return state.phase === "error" && state.error?.retry === "check";
}
