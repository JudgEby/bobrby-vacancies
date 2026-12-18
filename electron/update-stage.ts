import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { UpdateStepError } from "./update-download";

/** Prefix of the sibling folder where a portable update is unpacked before the swap. */
export const STAGING_PREFIX = "bobrby-vacancies-update-";

export const PORTABLE_EXE = "Bobrby Vacancies.exe";
export const PORTABLE_MARKER = "portable.marker";

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * Checks that an unpacked portable archive is complete and is the version the
 * release promised, before the running copy is closed for the swap. A wrong
 * or partial archive never reaches the helper.
 */
export function validatePortableTree(folder: string, version: string): void {
  if (!isFile(join(folder, PORTABLE_EXE))) {
    throw new UpdateStepError("extract", `the portable archive has no ${PORTABLE_EXE}`);
  }
  if (!isFile(join(folder, PORTABLE_MARKER))) {
    throw new UpdateStepError("extract", `the portable archive has no ${PORTABLE_MARKER}`);
  }
  const manifestPath = join(folder, "resources", "app", "package.json");
  if (!isFile(manifestPath)) {
    throw new UpdateStepError("extract", "the portable archive has no resources/app/package.json");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (error) {
    throw new UpdateStepError("extract", "the portable archive's package.json is unreadable", {
      cause: error,
    });
  }
  const found =
    typeof parsed === "object" && parsed !== null
      ? (parsed as { version?: unknown }).version
      : undefined;
  if (found !== version) {
    throw new UpdateStepError(
      "extract",
      `the portable archive is version ${String(found)}, expected ${version}`,
    );
  }
}

/**
 * Unpacks a downloaded zip with Windows PowerShell's `Expand-Archive`. No
 * third-party unzip ships with the program; Windows 10 and 11 always have it.
 * Paths travel through the environment so spaces and quotes need no escaping.
 */
export function extractZip(zipPath: string, destination: string): Promise<void> {
  mkdirSync(destination, { recursive: true });
  const script =
    "$ErrorActionPreference = 'Stop'; " +
    "Expand-Archive -LiteralPath $env:BOBRBY_UPDATE_ZIP " +
    "-DestinationPath $env:BOBRBY_UPDATE_DEST -Force -ErrorAction Stop";
  return new Promise((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
      {
        env: {
          ...process.env,
          BOBRBY_UPDATE_ZIP: zipPath,
          BOBRBY_UPDATE_DEST: destination,
        },
        stdio: ["ignore", "ignore", "pipe"],
        windowsHide: true,
      },
    );
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-2_000);
    });
    child.once("error", (error) => {
      reject(new UpdateStepError("extract", `could not start PowerShell: ${error.message}`, { cause: error }));
    });
    child.once("exit", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(
        new UpdateStepError(
          "extract",
          `Expand-Archive exited with ${String(code)}${stderr.trim() === "" ? "" : `: ${stderr.trim()}`}`,
        ),
      );
    });
  });
}
