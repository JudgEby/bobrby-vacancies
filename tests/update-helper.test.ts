import { spawn, spawnSync, type SpawnOptions } from "node:child_process";
import { EventEmitter, once } from "node:events";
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
  launcherArguments,
  launcherScript,
  startUpdateHelper,
  writeHelperScript,
  writeLauncherScript,
  type HelperSpec,
} from "../electron/update-helper";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bobrby-helper-"));
});

afterEach(async () => {
  // A relaunched app may still hold the folder that is its working directory,
  // and the helper may still delete its backup; Windows frees both when those
  // processes exit.
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EBUSY" && code !== "EPERM" && code !== "ENOTEMPTY" && code !== "EACCES") {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  rmSync(dir, { recursive: true, force: true });
});

async function waitFor(predicate: () => boolean, timeoutMs = 4_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("timed out waiting for condition");
}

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

  it("keeps both scripts ASCII because Windows PowerShell 5.1 reads BOM-less files as ANSI", () => {
    for (const script of [helperScript(), launcherScript()]) {
      expect([...script].every((char) => char.charCodeAt(0) <= 0x7f)).toBe(true);
    }
  });
});

describe("startUpdateHelper working directory", () => {
  it("starts the launcher with the attempt folder as its working directory", async () => {
    const attemptDir = join(dir, "attempt Folder");
    const fakeChild = Object.assign(new EventEmitter(), {
      stderr: new EventEmitter(),
      kill: () => {},
    });
    let cwd: string | undefined;
    const args = [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-WindowStyle",
      "Hidden",
      "-File",
      join(attemptDir, "apply.ps1"),
      "-Mode",
      "portable",
      "-LogPath",
      join(attemptDir, "apply.log"),
    ];
    await expect(
      startUpdateHelper(args, join(attemptDir, "apply.log"), {
        spawnProcess: ((_: string, __: readonly string[], options: SpawnOptions) => {
          cwd = options.cwd as string | undefined;
          queueMicrotask(() => fakeChild.emit("close", 0));
          return fakeChild;
        }) as unknown as typeof spawn,
      }),
    ).resolves.toBeUndefined();
    expect(cwd).toBe(attemptDir);
  });
});

describe.skipIf(process.platform !== "win32")("update helper launcher (real PowerShell)", () => {
  it("starts the helper with spaces in paths and keeps it running after the launcher exits", async () => {
    const spaceDir = join(dir, "App Folder");
    mkdirSync(spaceDir, { recursive: true });
    const scriptPath = join(spaceDir, "probe.ps1");
    const logPath = join(spaceDir, "apply.log");
    const marker = join(spaceDir, "done.txt");
    writeFileSync(
      scriptPath,
      `param([string]$Marker)\n` +
        `Add-Content -LiteralPath '${logPath}' -Value 'started'\n` +
        `Start-Sleep -Milliseconds 600\n` +
        `Set-Content -LiteralPath $Marker -Value 'done'\n`,
    );
    const args = [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-WindowStyle",
      "Hidden",
      "-File",
      scriptPath,
      "-Marker",
      marker,
    ];

    await startUpdateHelper(args, logPath);

    expect(readFileSync(logPath, "utf8")).toContain("started");
    await waitFor(() => existsSync(marker));
    expect(readFileSync(marker, "utf8").trim()).toBe("done");
  });

  it("rejects when the helper exits without writing its log", async () => {
    const scriptPath = join(dir, "silent.ps1");
    const logPath = join(dir, "apply.log");
    writeFileSync(scriptPath, "exit 1\n");
    const args = [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-WindowStyle",
      "Hidden",
      "-File",
      scriptPath,
    ];

    await expect(startUpdateHelper(args, logPath, { startTimeoutSeconds: 2 })).rejects.toThrow(
      /helper did not start/,
    );
  });

  it("rejects when the helper arguments have no script path", async () => {
    await expect(startUpdateHelper(["-Mode", "portable"], join(dir, "apply.log"))).rejects.toThrow(
      /no script path/,
    );
  });

  it("rejects and kills the launcher when the launcher process never finishes", async () => {
    let killed = false;
    const fakeChild = Object.assign(new EventEmitter(), {
      stderr: new EventEmitter(),
      kill: () => {
        killed = true;
      },
    });
    const args = [
      "-NoProfile",
      "-File",
      join(dir, "apply.ps1"),
      "-Mode",
      "portable",
    ];
    await expect(
      startUpdateHelper(args, join(dir, "apply.log"), {
        launcherTimeoutMs: 50,
        spawnProcess: (() => fakeChild) as unknown as typeof spawn,
      }),
    ).rejects.toThrow(/launcher did not finish/);
    expect(killed).toBe(true);
  });
});

describe.skipIf(process.platform !== "win32")("portable helper (real PowerShell)", () => {
  it("swaps the portable folder when the launcher inherits the app folder as its working directory", async () => {
    const oldApp = join(dir, "Bobrby Vacancies");
    mkdirSync(join(oldApp, "data"), { recursive: true });
    writeFileSync(join(oldApp, "data", "app.db"), "precious data");
    // The old exe just exits; the successful swap never starts it.
    writeFileSync(join(oldApp, "portable-probe.cmd"), "@echo off\r\nexit /b 0\r\n");

    const staging = join(dir, "bobrby-vacancies-update-test");
    mkdirSync(join(staging, "resources", "app"), { recursive: true });
    writeFileSync(join(staging, "portable.marker"), "");
    writeFileSync(
      join(staging, "resources", "app", "package.json"),
      JSON.stringify({ version: "9.9.9" }),
    );
    writeFileSync(
      join(staging, "portable-probe.cmd"),
      '@echo off\r\necho %CD%>"%~dp0launched-cwd.txt"\r\nping -n 3 127.0.0.1 >nul\r\nexit /b 0\r\n',
    );

    // Explorer starts a double-clicked exe with its own folder as the working
    // directory, and the app's children inherit it.
    const oldAppProcess = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], {
      cwd: oldApp,
      stdio: "ignore",
      windowsHide: true,
    });
    const oldExited = new Promise<void>((resolve) => {
      oldAppProcess.once("exit", () => resolve());
    });
    const oldPid = oldAppProcess.pid as number;

    const attemptDir = join(dir, "temp-attempt");
    const scriptPath = writeHelperScript(attemptDir);
    const logPath = join(attemptDir, "apply.log");
    const launcherPath = writeLauncherScript(attemptDir);
    const args = helperArguments(scriptPath, {
      mode: "portable",
      oldPid,
      exePath: join(oldApp, "portable-probe.cmd"),
      appDir: oldApp,
      stagingDir: staging,
      logPath,
      watchSeconds: 1,
    });
    const launcher = spawn("powershell.exe", launcherArguments(launcherPath, 10), {
      cwd: oldApp,
      env: {
        ...process.env,
        BOBRBY_HELPER_ARGS: JSON.stringify(args),
        BOBRBY_HELPER_LOG: logPath,
      },
      stdio: "ignore",
      windowsHide: true,
    });

    try {
      const code = await new Promise<number | null>((resolve, reject) => {
        const timer = setTimeout(() => {
          launcher.kill();
          reject(new Error("the launcher did not exit in time"));
        }, 20_000);
        launcher.once("error", (error) => {
          clearTimeout(timer);
          reject(error);
        });
        launcher.once("close", (exitCode) => {
          clearTimeout(timer);
          resolve(exitCode);
        });
      });
      expect(code).toBe(0);

      oldAppProcess.kill();
      await oldExited;

      const logText = () => (existsSync(logPath) ? readFileSync(logPath, "utf8") : "");
      const marker = join(oldApp, "launched-cwd.txt");
      await waitFor(() => existsSync(marker) || logText().includes("could not rename"), 20_000);
      expect(logText()).not.toContain("could not rename");
      // The relaunched app gets its own folder back as the working directory.
      expect(readFileSync(marker, "utf8").trim()).toBe(oldApp);
      expect(readFileSync(join(oldApp, "resources", "app", "package.json"), "utf8")).toContain(
        "9.9.9",
      );
      expect(readFileSync(join(oldApp, "data", "app.db"), "utf8")).toBe("precious data");
      expect(existsSync(staging)).toBe(false);
    } finally {
      if (oldAppProcess.exitCode === null && oldAppProcess.signalCode === null) {
        oldAppProcess.kill();
      }
    }
  }, 40_000);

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

  it("keeps the migrated new folder and restores the old database after a migration rollback", async () => {
    const oldApp = join(dir, "Bobrby Vacancies");
    mkdirSync(join(oldApp, "data"), { recursive: true });
    writeFileSync(join(oldApp, "data", "app.db"), "old schema data");
    writeFileSync(
      join(oldApp, "fake.cmd"),
      '@echo off\r\necho %CD%>"%~dp0old-launched.txt"\r\nexit /b 0\r\n',
    );

    const staging = join(dir, "bobrby-vacancies-update-migrated");
    mkdirSync(join(staging, "resources", "app"), { recursive: true });
    // The "new exe" is a batch file: it imitates the new build migrating the
    // database (new schema + a pre-migration backup) and then exiting early.
    writeFileSync(
      join(staging, "fake.cmd"),
      '@echo off\r\n' +
        'echo migrated> "%~dp0data\\app.db"\r\n' +
        'mkdir "%~dp0data\\backups" 2>nul\r\n' +
        'echo backup-db> "%~dp0data\\backups\\app-v1-to-v2-2026-12-18T10-00-00-000Z.db"\r\n' +
        "exit /b 0\r\n",
    );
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
        exePath: join(oldApp, "fake.cmd"),
        appDir: oldApp,
        stagingDir: staging,
        logPath,
        watchSeconds: 1,
      }),
      { encoding: "utf8", timeout: 60_000, windowsHide: true },
    );
    expect(result.status, result.stderr).toBe(1);
    const log = existsSync(logPath) ? readFileSync(logPath, "utf8") : "";
    expect(log).toContain("keeping it");

    // The old copy runs again with the pre-migration database from the backup
    // and gets its own folder back as the working directory.
    await waitFor(() => existsSync(join(oldApp, "old-launched.txt")));
    expect(readFileSync(join(oldApp, "old-launched.txt"), "utf8").trim()).toBe(oldApp);
    expect(readdirSync(oldApp).sort()).toEqual(["data", "fake.cmd", "old-launched.txt"]);
    expect(readFileSync(join(oldApp, "data", "app.db"), "utf8").trim()).toBe("backup-db");
    // The new copy and its migrated data stay beside it for recovery.
    const failed = readdirSync(dir).filter((name) => name.includes(".failed-"));
    expect(failed).toHaveLength(1);
    const failedDir = join(dir, failed[0]);
    expect(readFileSync(join(failedDir, "data", "app.db"), "utf8").trim()).toBe("migrated");
    expect(existsSync(join(failedDir, "data", "backups"))).toBe(true);
    expect(existsSync(join(failedDir, "fake.cmd"))).toBe(true);
    expect(readdirSync(dir).filter((name) => name.includes(".old-"))).toEqual([]);
  });
});
