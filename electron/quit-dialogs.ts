/** The confirmation dialogs shown when the owner closes the program mid-work. */
export interface QuitDialog {
  kind: "crawl" | "sync";
  message: string;
  detail: string;
  buttons: [string, string];
  defaultId: number;
  cancelId: number;
}

/**
 * One dialog per running job, the crawl first: closing the program aborts both
 * the crawl and a sync in progress, so each gets its own warning.
 */
export function quitDialogs(flags: { crawl: boolean; sync: boolean }): QuitDialog[] {
  const dialogs: QuitDialog[] = [];
  if (flags.crawl) {
    dialogs.push({
      kind: "crawl",
      message: "Идёт сбор вакансий",
      detail:
        "Если закрыть программу сейчас, сбор прервётся. При следующем запуске его можно начать заново кнопкой «Обновить».",
      buttons: ["Закрыть программу", "Отмена"],
      defaultId: 1,
      cancelId: 1,
    });
  }
  if (flags.sync) {
    dialogs.push({
      kind: "sync",
      message: "Идёт синхронизация с телефоном",
      detail:
        "Если закрыть программу сейчас, синхронизация прервётся. Телефон можно синхронизировать заново, когда программа снова откроется.",
      buttons: ["Закрыть программу", "Отмена"],
      defaultId: 1,
      cancelId: 1,
    });
  }
  return dialogs;
}
