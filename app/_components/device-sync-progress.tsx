"use client";

import type { SyncProgress } from "@/core/domain/device-sync";
import { formatElapsed, syncPercent } from "@/lib/device-sync-view";

export interface DeviceSyncProgressProps {
  /** This device's own progress; null while it waits for the other side. */
  progress: SyncProgress | null;
  /** This device's stage line, already written for its side. */
  stageLine: string | null;
  /** What the other device is doing, or null. */
  peerLine: string | null;
  /** When the running sync started (ISO), for «идёт 0:14». */
  startedAt: string | null;
  clock: Date;
}

/**
 * The shared progress block of a running sync: a bar (moving when the current
 * stage has no counter), the stage line with percent and elapsed time, and the
 * other device's activity underneath.
 */
export function DeviceSyncProgress({
  progress,
  stageLine,
  peerLine,
  startedAt,
  clock,
}: DeviceSyncProgressProps) {
  if (stageLine === null && peerLine === null && progress === null) return null;
  const percent = syncPercent(progress);
  const counted =
    progress !== null &&
    (progress.stage === "upload" || progress.stage === "download") &&
    progress.total > 1;
  const elapsedMs = startedAt === null ? null : Math.max(0, clock.getTime() - Date.parse(startedAt));
  return (
    <div className="device-sync-progress" role="status" aria-live="polite">
      {stageLine !== null && (
        <div className="device-sync-progress-head">
          <p className="device-sync-stage">{stageLine}</p>
          {(percent !== null || elapsedMs !== null) && (
            <p className="device-sync-progress-meta">
              {percent !== null && <span className="device-sync-percent">{percent}%</span>}
              {elapsedMs !== null && (
                <span className="device-sync-elapsed">идёт {formatElapsed(elapsedMs)}</span>
              )}
            </p>
          )}
        </div>
      )}
      <div
        className={counted ? "device-sync-bar" : "device-sync-bar is-indeterminate"}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent ?? undefined}
      >
        <span className="device-sync-bar-fill" style={{ width: `${percent ?? 0}%` }} />
      </div>
      {peerLine !== null && <p className="device-sync-peer">{peerLine}</p>}
    </div>
  );
}
