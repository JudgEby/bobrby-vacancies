"use client";

import { useEffect, useRef, useState } from "react";

import { desktopDeviceSyncBridge, type DeviceSyncUiBridge } from "@/app/_ui/device-sync";
import { useRuntime } from "@/app/_ui/runtime";
import type { DeviceSyncState } from "@/lib/device-sync-types";
import {
  deviceSyncRunning,
  formatElapsed,
  hostProgressLine,
  reportHeadline,
  reportLines,
  syncFinished,
  syncPercent,
} from "@/lib/device-sync-view";

const POLL_MS = 1000;

export interface DeviceSyncStripProps {
  bridge?: DeviceSyncUiBridge | null;
  /** Tests render the strip from a fixed state without timers. */
  initialState?: DeviceSyncState | null;
  clock?: Date;
  onOpen: () => void;
}

/**
 * The compact device-sync line in the desktop sidebar: the running sync with
 * its bar, stage and percent, or the «Готово» result of a sync that finished
 * after the owner left the sync screen. Clicking opens `/sync`.
 */
export function DeviceSyncStrip({ bridge, initialState, clock, onOpen }: DeviceSyncStripProps) {
  const [resolvedBridge] = useState<DeviceSyncUiBridge | null>(() =>
    bridge === undefined ? desktopDeviceSyncBridge() : bridge,
  );
  const [state, setState] = useState<DeviceSyncState | null>(initialState ?? null);
  const { refresh } = useRuntime();
  const wasSyncing = useRef(false);
  const syncing = deviceSyncRunning(state);

  useEffect(() => {
    if (resolvedBridge === null) return;
    let cancelled = false;
    const load = (): void => {
      resolvedBridge
        .state()
        .then((next) => {
          if (!cancelled) setState(next);
        })
        .catch(() => {});
    };
    load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [resolvedBridge]);

  // The sync may finish while the owner is on another screen; reload the
  // shell once so the list counters and tags follow the synced data.
  useEffect(() => {
    if (syncFinished(wasSyncing.current, syncing)) refresh();
    wasSyncing.current = syncing;
  }, [syncing, refresh]);

  if (resolvedBridge === null || state === null) return null;
  const now = clock ?? new Date();

  if (syncing) {
    const line =
      state.progress !== null ? hostProgressLine(state.progress) : "Синхронизация с телефоном…";
    const percent = syncPercent(state.progress);
    const elapsed =
      state.startedAt === null
        ? ""
        : ` · идёт ${formatElapsed(Math.max(0, now.getTime() - Date.parse(state.startedAt)))}`;
    return (
      <button
        type="button"
        className="device-sync-strip"
        title="Открыть синхронизацию"
        onClick={onOpen}
      >
        <span
          className={percent === null ? "device-sync-bar is-indeterminate" : "device-sync-bar"}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent ?? undefined}
        >
          <span className="device-sync-bar-fill" style={{ width: `${percent ?? 0}%` }} />
        </span>
        <span className="device-sync-strip-label">
          {line}
          {percent !== null ? ` · ${percent}%` : ""}
          {elapsed}
        </span>
      </button>
    );
  }

  if (state.unseenReport && state.lastReport !== null) {
    const report = state.lastReport;
    return (
      <button
        type="button"
        className="device-sync-strip is-done"
        title="Открыть синхронизацию"
        onClick={onOpen}
      >
        <span className="device-sync-strip-label">{reportHeadline(report)}</span>
        <span className="device-sync-strip-detail">{reportLines(report).join("; ")}</span>
      </button>
    );
  }

  return null;
}
