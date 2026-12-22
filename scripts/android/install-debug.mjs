/**
 * Installs the debug APK (package by.bobrby.vacancies.dev) on the connected
 * Android phone with `adb install -r`. Production by.bobrby.vacancies is never
 * built, installed, replaced or uninstalled here.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export const DEBUG_PACKAGE = "by.bobrby.vacancies.dev";
export const PRODUCTION_PACKAGE = "by.bobrby.vacancies";
export const DEBUG_APK_RELATIVE = join(
  "android",
  "app",
  "build",
  "outputs",
  "apk",
  "debug",
  "app-debug.apk",
);

function executableName(name, platform = process.platform) {
  return platform === "win32" ? `${name}.exe` : name;
}

function androidSdkDir(root, env) {
  for (const name of ["ANDROID_HOME", "ANDROID_SDK_ROOT"]) {
    if (env[name]) return env[name];
  }
  const properties = join(root, "android", "local.properties");
  if (!existsSync(properties)) return null;
  for (const line of readFileSync(properties, "utf8").split(/\r?\n/)) {
    const match = /^sdk\.dir\s*=\s*(.+)$/.exec(line.trim());
    if (match) return match[1].replace(/\\(.)/g, "$1");
  }
  return null;
}

function findOnPath(name, env) {
  const pathValue = env.PATH ?? env.Path ?? "";
  const fileName = executableName(name);
  for (const directory of pathValue.split(delimiter).filter(Boolean)) {
    const candidate = join(directory, fileName);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function findAdb(root, env = process.env) {
  if (env.ADB && existsSync(env.ADB)) return env.ADB;
  const sdk = androidSdkDir(root, env);
  if (sdk) {
    const candidate = join(sdk, "platform-tools", executableName("adb"));
    if (existsSync(candidate)) return candidate;
  }
  return findOnPath("adb", env);
}

export function findAapt(root, env = process.env) {
  if (env.AAPT && existsSync(env.AAPT)) return env.AAPT;
  const sdk = androidSdkDir(root, env);
  if (sdk) {
    const buildTools = join(sdk, "build-tools");
    if (existsSync(buildTools)) {
      const versions = readdirSync(buildTools).sort((left, right) =>
        right.localeCompare(left, undefined, { numeric: true }),
      );
      for (const version of versions) {
        const candidate = join(buildTools, version, executableName("aapt"));
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return findOnPath("aapt", env);
}

export function verifyDebugApkPackage(badging) {
  const match = /^package:\s+name='([^']+)'/m.exec(badging);
  if (match === null || match[1] !== DEBUG_PACKAGE) {
    const actual = match?.[1] ?? "unknown";
    throw new Error(
      `Refusing to install ${actual}: this command installs only ${DEBUG_PACKAGE} (the debug APK).`,
    );
  }
  return match[1];
}

export function parseAdbDevices(output) {
  const devices = [];
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("List of devices") || line.startsWith("*")) continue;
    const match = /^(\S+)\s+(\S+)/.exec(line);
    if (match === null) continue;
    devices.push({ serial: match[1], state: match[2] });
  }
  return devices;
}

export function chooseDevice(devices, requestedSerial) {
  const addressable = devices.filter((device) => !device.state.startsWith("no permissions"));
  if (requestedSerial) {
    const requested = addressable.find((device) => device.serial === requestedSerial);
    if (requested === undefined) {
      throw new Error(`Device ${requestedSerial} (ANDROID_SERIAL) is not connected.`);
    }
    if (requested.state !== "device") {
      throw new Error(
        `Device ${requestedSerial} is ${requested.state}: unlock the phone and allow USB debugging.`,
      );
    }
    return requested;
  }
  const ready = addressable.filter((device) => device.state === "device");
  if (ready.length === 1) return ready[0];
  if (ready.length > 1) {
    throw new Error(
      `More than one Android device connected (${ready.map((device) => device.serial).join(", ")}): set ANDROID_SERIAL to choose one.`,
    );
  }
  const unauthorized = addressable.find((device) => device.state === "unauthorized");
  if (unauthorized !== undefined) {
    throw new Error(
      "Android device is unauthorized: unlock the phone and allow USB debugging, then rerun the command.",
    );
  }
  const offline = addressable.find((device) => device.state === "offline");
  if (offline !== undefined) {
    throw new Error("Android device is offline: reconnect the USB cable and rerun the command.");
  }
  throw new Error("No Android device found: connect a phone with USB debugging enabled.");
}

function runCommand(command, args, options = {}) {
  return spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  });
}

function commandOutput(result) {
  return `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
}

export function installDebugApk(options = {}) {
  const root = options.root ?? ROOT;
  const env = options.env ?? process.env;
  const run = options.run ?? runCommand;
  const apkPath = options.apkPath ?? join(root, DEBUG_APK_RELATIVE);

  if (!existsSync(apkPath)) {
    throw new Error(`Debug APK not found: ${apkPath}. Run npm run android:debug first.`);
  }

  const aapt = options.aapt ?? findAapt(root, env);
  if (aapt === null) {
    throw new Error(
      "Android SDK build-tools (aapt) not found: cannot verify the debug APK package id.",
    );
  }
  const badging = run(aapt, ["dump", "badging", apkPath]);
  if (badging.error) {
    throw new Error(`Cannot run aapt (${aapt}): ${badging.error.message}`);
  }
  if (badging.status !== 0) {
    throw new Error(`aapt could not read ${apkPath}: ${commandOutput(badging)}`);
  }
  verifyDebugApkPackage(badging.stdout ?? "");

  const adb = options.adb ?? findAdb(root, env);
  if (adb === null) {
    throw new Error(
      "adb not found: install Android SDK platform-tools or add adb to PATH.",
    );
  }
  const listed = run(adb, ["devices"]);
  if (listed.error) {
    throw new Error(`Cannot run adb (${adb}): ${listed.error.message}`);
  }
  if (listed.status !== 0) {
    throw new Error(`adb devices failed: ${commandOutput(listed)}`);
  }
  const device = chooseDevice(parseAdbDevices(listed.stdout ?? ""), env.ANDROID_SERIAL);

  const installed = run(adb, ["-s", device.serial, "install", "-r", apkPath], {
    timeout: 120000,
  });
  if (installed.error) {
    throw new Error(`adb install failed on ${device.serial}: ${installed.error.message}`);
  }
  if (installed.status !== 0 || !commandOutput(installed).includes("Success")) {
    throw new Error(
      `adb install failed on ${device.serial}: ${commandOutput(installed) || "no output"}`,
    );
  }
  return device.serial;
}

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMain) {
  try {
    const serial = installDebugApk();
    console.log(`Installed ${DEBUG_PACKAGE} on ${serial}.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
