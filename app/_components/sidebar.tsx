"use client";

import { useEffect, useRef, useState } from "react";

import { AppLink } from "@/app/_ui/app-link";
import { closesDrawerOnEscape } from "@/app/_ui/escape";
import { useSyncWatch, SyncWatchProvider } from "@/app/_ui/sync-watch";
import { useRuntime } from "@/app/_ui/runtime";
import { needsFirstRunChoice, panelAutoStart, type FirstRunChoice } from "@/lib/first-run";
import { pluralVacancies } from "@/lib/format";
import { SUPPORT_URL } from "@/lib/links";
import type { TagSummary } from "@/lib/repository";
import type { SyncStatus } from "@/core/use-cases/sync-status";
import type { ThemeId } from "@/lib/theme";
import { appVersion } from "@/lib/version";

import { CrawlStrip } from "./crawl-strip";
import { DeviceSyncStrip } from "./device-sync-strip";
import { FirstRunDialog } from "./first-run-dialog";
import { SyncPanel } from "./sync-panel";
import { TagSettings } from "./tag-settings";
import { TextSizeControl } from "./text-size-control";
import { ThemeControl } from "./theme-control";
import {
  UpdateCheckButton,
  UpdateFooterButton,
  UpdateProvider,
} from "./update-control";

export interface SidebarProps {
  /** The live list count, the number the old header printed. */
  total: number;
  /** The crawl block: the button, the progress bar and the last-run report. */
  sync: SyncStatus;
  /** The saved text size, so the settings view opens on the current one. */
  textScalePercent: number;
  /** The saved theme, so the settings view marks the palette the page is drawn with. */
  theme: ThemeId;
  /** The server's clock, so a relative time renders the same on both sides. */
  serverNow: string;
  /** The tag dictionary, read with the rest of the column on every request. */
  tags: TagSummary[];
}

/**
 * The frame column: who this app is, what state the base is in, and the way to
 * the settings. On a phone the column is a compact sticky bar with a «Меню»
 * button; the same panel opens as a drawer over the screen. Both views stay
 * mounted and only one is visible, so the crawl panel keeps polling while the
 * settings are open and the list is refreshed when a run ends, whichever view
 * the owner is looking at. Focus follows the settings switch and the drawer:
 * a press that hides the pressed button would otherwise drop the keyboard user
 * back to the top of the page.
 *
 * On an empty app with device sync and no crawl ever recorded, the first-run
 * question holds the first crawl until the owner picks «Обновить сейчас» or
 * «Синхронизировать»; the latter opens `/sync` and keeps the automatic start
 * off for the session.
 */
export function Sidebar({ total, sync, textScalePercent, theme, serverNow, tags }: SidebarProps) {
  const { pathname, deviceSyncRole, navigate } = useRuntime();
  // On the list itself the name is already where the link would lead: a link
  // that changes nothing reads as a broken button, so there it is plain text.
  const homeIsHere = pathname === "/";
  const [firstRun, setFirstRun] = useState<FirstRunChoice>(() =>
    needsFirstRunChoice({ deviceSyncRole, total, sync }) ? "question" : null,
  );
  const firstRunPanel = panelAutoStart(firstRun);
  const watch = useSyncWatch({
    autoSyncEnabled: sync.autoSyncEnabled,
    autoSyncDue: sync.autoSyncDue,
    currentRun: sync.current,
    lastRun: sync.last,
    serverNow,
    autoStartBlocked: firstRunPanel.autoStartBlocked,
    startNow: firstRunPanel.startNow,
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const drawerClose = useRef<HTMLButtonElement>(null);
  /**
   * The previous value, not a "first render" flag: in development React runs
   * mount effects twice, and a flag would make the second run steal focus.
   */
  const previous = useRef(settingsOpen);
  const previousDrawer = useRef(drawerOpen);

  useEffect(() => {
    if (previous.current === settingsOpen) return;
    previous.current = settingsOpen;
    const target = settingsOpen ? backButton.current : settingsButton.current;
    target?.focus();
  }, [settingsOpen]);

  useEffect(() => {
    if (previousDrawer.current === drawerOpen) return;
    previousDrawer.current = drawerOpen;
    const target = drawerOpen ? drawerClose.current : menuButton.current;
    target?.focus();
  }, [drawerOpen]);

  // A press on a drawer link navigates: the drawer closes behind it.
  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!drawerOpen) return;
    function onKey(event: KeyboardEvent): void {
      const openDialogs = document.querySelectorAll("dialog[open]").length;
      if (closesDrawerOnEscape(event.key, openDialogs)) setDrawerOpen(false);
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
    };
  }, [drawerOpen]);

  return (
    <aside
      className="sidebar"
      data-drawer-open={drawerOpen ? "true" : "false"}
      aria-label="Вакансии Бобруйска"
    >
      <UpdateProvider>
        <SyncWatchProvider value={watch}>
        <div className="sidebar-mobile-bar">
          <div className="sidebar-mobile-row">
            <div className="sidebar-brand">
              {homeIsHere ? (
                <span className="sidebar-title">Вакансии Бобруйска</span>
              ) : (
                <AppLink className="sidebar-title" href="/">
                  Вакансии Бобруйска
                </AppLink>
              )}
              <span className="sidebar-sub">
                локальный трекер · {pluralVacancies(total)} в базе
              </span>
            </div>
            <button
              ref={menuButton}
              type="button"
              className="sidebar-menu"
              aria-controls="sidebar-panel"
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen(true)}
            >
              Меню
            </button>
          </div>
          <CrawlStrip run={watch.current} onOpen={() => setDrawerOpen(true)} />
        </div>

        <button
          type="button"
          className="sidebar-backdrop"
          aria-label="Закрыть меню"
          tabIndex={-1}
          onClick={() => setDrawerOpen(false)}
        />

        <div id="sidebar-panel" className="sidebar-panel">
          <button
            ref={drawerClose}
            type="button"
            className="sidebar-drawer-close"
            onClick={() => setDrawerOpen(false)}
          >
            Закрыть
          </button>

          <div className="sidebar-view sidebar-main" hidden={settingsOpen}>
            {pathname !== "/sync" && <DeviceSyncStrip onOpen={() => navigate("/sync")} />}
            <SyncPanel
              autoSyncEnabled={sync.autoSyncEnabled}
              autoSyncDue={sync.autoSyncDue}
              currentRun={sync.current}
              lastRun={sync.last}
              serverNow={serverNow}
              autoStartBlocked={firstRunPanel.autoStartBlocked}
              startNow={firstRunPanel.startNow}
              watch={watch}
            />
            <TagSettings tags={tags} />
            <div className="sidebar-footer">
              <AppLink href="/sync">Синхронизация</AppLink>
              <AppLink href="/about">О программе</AppLink>
              <a
                href={SUPPORT_URL}
                target="_blank"
                rel="noreferrer"
                title="Откроется в браузере"
              >
                Поблагодарить и связаться
              </a>
              <button
                ref={settingsButton}
                type="button"
                className="sidebar-settings"
                aria-controls="sidebar-settings-view"
                onClick={() => setSettingsOpen(true)}
              >
                Настройки
              </button>
              <UpdateFooterButton />
            </div>
          </div>

          <div
            id="sidebar-settings-view"
            className="sidebar-view sidebar-settings-view"
            hidden={!settingsOpen}
          >
            <button
              ref={backButton}
              type="button"
              className="sidebar-back"
              onClick={() => setSettingsOpen(false)}
            >
              ← Назад
            </button>
            <h2 className="sidebar-heading">Настройки</h2>
            <ThemeControl initialTheme={theme} />
            <TextSizeControl initialPercent={textScalePercent} />
            <p className="sidebar-version">Версия {appVersion()}</p>
            <UpdateCheckButton />
          </div>
        </div>

        {firstRun === "question" ? (
          <FirstRunDialog
            onUpdate={() => setFirstRun("update")}
            onSync={() => {
              setFirstRun("sync");
              navigate("/sync");
            }}
          />
        ) : null}
        </SyncWatchProvider>
      </UpdateProvider>
    </aside>
  );
}
