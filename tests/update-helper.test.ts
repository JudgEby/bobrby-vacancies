import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  helperArguments,
  helperScript,
  writeHelperScript,
  type HelperSpec,
} from "../electron/update-helper";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bobrby-helper-"));
});

afterEach(() => {
  // The restored app is relaunched at the end of the rollback test; Windows
  // may hold its exe for a moment while that short-lived process exits.
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
});

describe("helperArguments", () => {
  it("passes the installed copy's installer and exe path", () => {
    const spec: HelperSpec = {
      mode: "installed",
      oldPid: 4321,
      exePath: "C:\\Users\\me\\AppData\\Local\\Programs\\Bobrby Vacancies\\Bobrby Vacancies.exe",
      installerPath: "C:\\Temp\\bobrby-update\\Bobrby-Vacancies-Setup-1.2.0.exe",
      logPath: "C:\\Temp\\bobrby-update\\apply.log",
    };
    expect(helperArguments("C:\\Temp\\bobrby-update\\apply.ps1", spec)).toEqual([
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-WindowStyle",
      "Hidden",
      "-File",
      "C:\\Temp\\bobrby-update\\apply.ps1",
      "-Mode",
      "installed",
      "-OldPid",
      "4321",
      "-ExePath",
      "C:\\Users\\me\\AppData\\Local\\Programs\\Bobrby Vacancies\\Bobrby Vacancies.exe",
      "-Installer",
      "C:\\Temp\\bobrby-update\\Bobrby-Vacancies-Setup-1.2.0.exe",
      "-LogPath",
      "C:\\Temp\\bobrby-update\\apply.log",
      "-WatchSeconds",
      "10",
    ]);
  });

  it("passes the portable copy's app folder and staging folder", () => {
    const spec: HelperSpec = {
      mode: "portable",
      oldPid: 77,
      exePath: "E:\\Progs\\Bobrby Vacancies\\Bobrby Vacancies.exe",
      appDir: "E:\\Progs\\Bobrby Vacancies",
      stagingDir: "E:\\Progs\\bobrby-vacancies-update-abc",
      logPath: "C:\\Temp\\apply.log",
      watchSeconds: 3,
    };
    const args = helperArguments("C:\\Temp\\apply.ps1", spec);
    expect(args).toEqual([
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-WindowStyle",
      "Hidden",
      "-File",
      "C:\\Temp\\apply.ps1",
      "-Mode",
      "portable",
      "-OldPid",
      "77",
      "-ExePath",
      "E:\\Progs\\Bobrby Vacancies\\Bobrby Vacancies.exe",
      "-AppDir",
      "E:\\Progs\\Bobrby Vacancies",
      "-StagingDir",
      "E:\\Progs\\bobrby-vacancies-update-abc",
      "-LogPath",
      "C:\\Temp\\apply.log",
      "-WatchSeconds",
      "3",
    ]);
    expect(args).not.toContain("-Installer");
  });
});

describe("helperScript", () => {
  it("waits for the old process, installs silently and relaunches", () => {
    const script = helperScript();
    expect(script).toContain("Wait-OldExit");
    expect(script).toContain("-ArgumentList '/S'");
    expect(script).toContain("Start-App");
    expect(script).toContain("Remove-Item -LiteralPath $Installer");
  });

  it("swaps the portable folder, keeps data and rolls back on early exit", () => {
    const script = helperScript();
    expect(script).toContain("Move-Item -LiteralPath $AppDir -Destination $backup");
    expect(script).toContain("Join-Path $backup 'data'");
    expect(script).toContain("Undo-Portable");
    expect(script).toContain("HasExited");
    expect(script).toContain("Remove-Item -LiteralPath $backup -Recurse -Force");
  });

  it("writes the same text into the update folder", () => {
    const path = writeHelperScript(dir);
    expect(path).toBe(join(dir, "apply.ps1"));
    expect(readFileSync(path, "utf8")).toBe(helperScript());
  });
});

describe.skipIf(process.platform !== "win32")("portable helper (real PowerShell)", () => {
  it("restores the old folder with its data when the new copy fails to stay running", async () => {
    const whereExe = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "where.exe");
    const oldApp = join(dir, "Bobrby Vacancies");
    mkdirSync(join(oldApp, "data"), { recursive: true });
    copyFileSync(whereExe, join(oldApp, "Bobrby Vacancies.exe"));
    writeFileSync(join(oldApp, "data", "app.db"), "precious data");

    const staging = join(dir, "bobrby-vacancies-update-test");
    mkdirSync(join(staging, "resources", "app"), { recursive: true });
    // `where.exe` with no arguments prints usage and exits at once: the helper
    // must treat that as a failed start and roll back.
    copyFileSync(whereExe, join(staging, "Bobrby Vacancies.exe"));
    writeFileSync(join(staging, "portable.marker"), "");
    writeFileSync(
      join(staging, "resources", "app", "package.json"),
      JSON.stringify({ version: "9.9.9" }),
    );

    const dead = spawn(process.execPath, ["-e", "process.exit(0)"]);
    const oldPid = dead.pid as number;
    await once(dead, "exit");

    const scriptPath = writeHelperScript(dir);
    const logPath = join(dir, "apply.log");
    const result = spawnSync(
      "powershell.exe",
      helperArguments(scriptPath, {
        mode: "portable",
        oldPid,
        exePath: join(oldApp, "Bobrby Vacancies.exe"),
        appDir: oldApp,
        stagingDir: staging,
        logPath,
        watchSeconds: 1,
      }),
      { encoding: "utf8", timeout: 60_000, windowsHide: true },
    );
    expect(result.status, result.stderr).toBe(1);

    const log = existsSync(logPath) ? readFileSync(logPath, "utf8") : "";
    expect(log).toContain("rolling back");
    expect(readdirSync(oldApp).sort()).toEqual(["Bobrby Vacancies.exe", "data"]);
    expect(readFileSync(join(oldApp, "data", "app.db"), "utf8")).toBe("precious data");
    expect(existsSync(staging)).toBe(false);
    // Only the restored app folder stays beside the removed staging folder.
    expect(readdirSync(dir).filter((name) => name.includes(".old-") || name.includes(".failed-"))).toEqual([]);
  });
});
