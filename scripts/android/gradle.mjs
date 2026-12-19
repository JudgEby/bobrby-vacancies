/**
 * Runs the Android Gradle wrapper from the repository root:
 *
 *   node scripts/android/gradle.mjs assembleDebug
 *   node scripts/android/gradle.mjs assembleRelease
 *
 * The task names come from argv (default assembleDebug); output goes straight
 * to the terminal and the exit code is Gradle's own.
 */
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const android = join(root, "android");
const wrapper = join(android, process.platform === "win32" ? "gradlew.bat" : "gradlew");
const args = process.argv.slice(2);
if (args.length === 0) args.push("assembleDebug");

// A .bat file needs a shell on Windows; `stdio: inherit` keeps Gradle's output live.
const child = spawn(wrapper, args, {
  cwd: android,
  stdio: "inherit",
  shell: process.platform === "win32",
});
child.on("error", (error) => {
  console.error(error.message);
  process.exit(1);
});
child.on("exit", (code, signal) => {
  process.exit(signal !== null ? 1 : (code ?? 1));
});
