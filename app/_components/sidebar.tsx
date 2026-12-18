"use client";

import { useEffect, useRef, useState } from "react";

import { AppLink } from "@/app/_ui/app-link";
import { useRuntime } from "@/app/_ui/runtime";
import { pluralVacancies } from "@/lib/format";
import { SUPPORT_URL } from "@/lib/links";
import type { TagSummary } from "@/lib/repository";
import type { SyncStatus } from "@/core/use-cases/sync-status";
import { appVersion } from "@/lib/version";

import { SyncPanel } from "./sync-panel";
import { TagSettings } from "./tag-settings";
import { TextSizeControl } from "./text-size-control";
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
  /** The server's clock, so a relative time renders the same on both sides. */
  serverNow: string;
  /** The tag dictionary, read with the rest of the column on every request. */
  tags: TagSummary[];
}

/**
 * The frame column: who this app is, what state the base is in, and the way to
 * the settings.
 *
 * Both views stay mounted and only one is visible, so the crawl panel keeps
 * polling while the settings are open and the list is refreshed when a run
 * ends, whichever view the owner is looking at. Focus follows the switch: a
 * press that hides the pressed button would otherwise drop the keyboard user
 * back to the top of the page.
 */
export function Sidebar({ total, sync, textScalePercent, serverNow, tags }: SidebarProps) {
  const { pathname } = useRuntime();
  // On the list itself the name is already where the link would lead: a link
  // that changes nothing reads as a broken button, so there it is plain text.
  const homeIsHere = pathname === "/";
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  /**
   * The previous value, not a "first render" flag: in development React runs
   * mount effects twice, and a flag would make the second run steal focus.
   */
  const previous = useRef(settingsOpen);

  useEffect(() => {
    if (previous.current === settingsOpen) return;
    previous.current = settingsOpen;
    const target = settingsOpen ? backButton.current : settingsButton.current;
    target?.focus();
  }, [settingsOpen]);

  return (
    <aside className="sidebar" aria-label="Вакансии Бобруйска">
      <UpdateProvider>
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

        <div className="sidebar-view sidebar-main" hidden={settingsOpen}>
          <SyncPanel
            autoSyncEnabled={sync.autoSyncEnabled}
            autoSyncDue={sync.autoSyncDue}
            currentRun={sync.current}
            lastRun={sync.last}
            serverNow={serverNow}
          />
          <TagSettings tags={tags} />
          <div className="sidebar-footer">
            <AppLink href="/about">О программе</AppLink>
            <a href={SUPPORT_URL} target="_blank" rel="noreferrer" title="Откроется в браузере">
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

        <div id="sidebar-settings-view" className="sidebar-view sidebar-settings-view" hidden={!settingsOpen}>
          <button
            ref={backButton}
            type="button"
            className="sidebar-back"
            onClick={() => setSettingsOpen(false)}
          >
            ← Назад
          </button>
          <h2 className="sidebar-heading">Настройки</h2>
          <TextSizeControl initialPercent={textScalePercent} />
          <p className="sidebar-version">Версия {appVersion()}</p>
          <UpdateCheckButton />
        </div>
      </UpdateProvider>
    </aside>
  );
}
