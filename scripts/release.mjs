import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { apkArtifactPath } from "./android/collect-apk.mjs";

/**
 * Helpers and CLI for releasing a version.
 *
 * `npm run release -- <version> --notes <file> [--platforms windows|android|windows,android]`
 * lifts the version in `package.json`, commits it on `develop`, moves `main` to
 * that commit, tags `v<version>`, builds the chosen platforms' artifacts
 * (both by default), and publishes a GitHub Release with only those files.
 * Nothing is pushed when a step before publishing fails.
 */

export function parseVersion(text) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(String(text).trim());
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

export function checkNextVersion(current, requested) {
  const cur = parseVersion(current);
  if (!cur) throw new Error(`current version is not major.minor.patch: ${current}`);
  const next = parseVersion(requested);
  if (!next) throw new Error(`requested version is not major.minor.patch: ${requested}`);
  if (next.major === cur.major && next.minor === cur.minor && next.patch === cur.patch) {
    return "same";
  }
  const lower =
    next.major < cur.major ||
    (next.major === cur.major &&
      (next.minor < cur.minor ||
        (next.minor === cur.minor && next.patch < cur.patch)));
  if (lower) {
    throw new Error(`requested version ${requested} is lower than current ${current}`);
  }
  return "bump";
}

/** Everything that would make a release start from the wrong place. */
export function preflightErrors({
  branch,
  dirty,
  mainIsAncestor,
  originMainIsAncestor,
  mainCheckedOutElsewhere,
  tagConflict,
}) {
  const errors = [];
  if (branch !== "develop") errors.push(`current branch is ${branch}, expected develop`);
  if (dirty.length > 0) {
    errors.push(`the working tree is not clean: ${dirty.join(", ")}`);
  }
  if (!mainIsAncestor) {
    errors.push("main is not an ancestor of develop; refusing to move main");
  }
  if (!originMainIsAncestor) {
    errors.push("origin/main is not an ancestor of develop; refusing to push main");
  }
  if (mainCheckedOutElsewhere) {
    errors.push("main is checked out in another worktree; refusing to move main");
  }
  if (tagConflict) {
    errors.push("the release tag already exists at another commit");
  }
  return errors;
}

export const ANDROID_SIGNING_VARS = [
  "BOBRBY_ANDROID_KEYSTORE",
  "BOBRBY_ANDROID_KEYSTORE_PASSWORD",
  "BOBRBY_ANDROID_KEY_ALIAS",
  "BOBRBY_ANDROID_KEY_PASSWORD",
];

/**
 * Signing variables that are unset or blank; values are never returned or printed.
 * @param {Record<string, string | undefined>} [env]
 * @returns {string[]}
 */
export function missingAndroidSigning(env = process.env) {
  return ANDROID_SIGNING_VARS.filter((name) => {
    const value = env[name];
    return typeof value !== "string" || value.trim() === "";
  });
}

/**
 * Raw `--platforms` value from the command line arguments, or undefined when
 * the flag is absent. Only the separate form `--platforms <value>` is accepted:
 * the `--platforms=<value>` form is refused instead of being ignored and
 * silently publishing both platforms.
 * @param {string[]} argv
 * @returns {string | undefined}
 */
export function platformsArg(argv) {
  if (argv.some((arg) => arg.startsWith("--platforms="))) {
    throw new Error(
      "--platforms takes a separate argument: --platforms windows|android|windows,android",
    );
  }
  const index = argv.indexOf("--platforms");
  if (index < 0) return undefined;
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new Error("--platforms needs a value: --platforms windows|android|windows,android");
  }
  return value;
}

export const PLATFORMS = ["windows", "android"];

/**
 * Platforms a release is built for, from the `--platforms` value.
 * Omitted means both; the result keeps the order of `PLATFORMS`.
 * @param {string | undefined} value
 * @returns {string[]}
 */
export function parsePlatforms(value) {
  if (value === undefined) return [...PLATFORMS];
  const parts = String(value)
    .split(",")
    .map((part) => part.trim());
  if (parts.some((part) => !PLATFORMS.includes(part))) {
    throw new Error(`--platforms must be ${PLATFORMS.join(", ")} or a comma-separated list of them`);
  }
  return PLATFORMS.filter((platform) => parts.includes(platform));
}

/**
 * Android signing needs only a release that includes Android.
 * @param {string[]} [platforms]
 * @param {Record<string, string | undefined>} [env]
 * @returns {string[]}
 */
export function missingSigningFor(platforms = PLATFORMS, env = process.env) {
  return platforms.includes("android") ? missingAndroidSigning(env) : [];
}

export function releaseSteps({ version, kind, notesPath, root, platforms = PLATFORMS }) {
  const releaseDir = join(root, "build", "desktop", "release");
  // Forward slashes work for `gh` on Windows and keep the step values stable.
  const installer = join(releaseDir, `Bobrby-Vacancies-Setup-${version}.exe`).replaceAll("\\", "/");
  const zip = join(releaseDir, `Bobrby-Vacancies-${version}-win-x64.zip`).replaceAll("\\", "/");
  const apk = apkArtifactPath(root, version).replaceAll("\\", "/");
  const windows = platforms.includes("windows");
  const android = platforms.includes("android");
  const assets = [...(windows ? [installer, zip] : []), ...(android ? [apk] : [])];
  const steps = [
    { name: "test", command: "npm", args: ["test"] },
    { name: "typecheck", command: "npm", args: ["run", "typecheck"] },
  ];
  if (kind === "bump") {
    steps.push({
      name: "bump",
      command: "git",
      args: ["commit", "-am", `chore: release ${version}`],
    });
  }
  steps.push(
    { name: "rewind-main", command: "git", args: ["branch", "-f", "main", "HEAD"] },
    { name: "tag", command: "git", args: ["tag", `v${version}`] },
  );
  if (windows) {
    steps.push({ name: "build", command: "npm", args: ["run", "desktop:build"] });
  }
  if (android) {
    steps.push(
      { name: "android-sync", command: "npm", args: ["run", "android:sync"] },
      { name: "android-release", command: "npm", args: ["run", "android:release"] },
      {
        name: "collect-apk",
        command: "node",
        args: ["scripts/android/collect-apk.mjs", version],
      },
    );
  }
  steps.push(
    // `gh release create` refuses a tag that exists only locally.
    { name: "push-tag", command: "git", args: ["push", "origin", `v${version}`] },
    {
      name: "gh-release",
      command: "gh",
      args: [
        "release",
        "create",
        `v${version}`,
        "--title",
        `Bobrby Vacancies ${version}`,
        "--notes-file",
        notesPath,
        ...assets,
      ],
    },
  );
  return steps;
}

function git(root, ...args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" });
}

export function run(command, args, root, showOutput = true) {
  // Node refuses to start .cmd/.bat without a shell since the CVE-2024-27980
  // fix, and npm on Windows is npm.cmd. Only npm uses the shell; its arguments
  // are plain script names or action names with no spaces.
  const useShell = process.platform === "win32" && command === "npm";
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: showOutput ? "inherit" : "pipe",
    shell: useShell,
  });
  if (result.error) console.error(`release: ${command} could not start: ${result.error.message}`);
  return result.status === 0;
}

function fail(message) {
  console.error(`release: ${message}`);
  process.exit(1);
}

function main() {
  const argv = process.argv.slice(2);
  const valueFlags = new Set(["--notes", "--platforms"]);
  const version = argv.find((arg, index) => !arg.startsWith("--") && !valueFlags.has(argv[index - 1]));
  const notesIndex = argv.indexOf("--notes");
  const notesArg = notesIndex >= 0 ? argv[notesIndex + 1] : undefined;
  const usage =
    "usage: npm run release -- <version> --notes <file> [--platforms windows|android|windows,android]";
  if (!version || !notesArg || notesArg.startsWith("--")) {
    fail(usage);
  }
  let platforms;
  try {
    platforms = parsePlatforms(platformsArg(argv));
  } catch (error) {
    fail(error.message);
  }

  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const notesPath = resolve(notesArg);
  if (!existsSync(notesPath)) fail(`notes file not found: ${notesPath}`);

  const missingSigning = missingSigningFor(platforms);
  if (missingSigning.length > 0) {
    fail(
      `Android release signing needs environment variables: ${ANDROID_SIGNING_VARS.join(", ")}; ` +
        `missing: ${missingSigning.join(", ")}`,
    );
  }

  const pkgPath = join(root, "package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  let kind;
  try {
    kind = checkNextVersion(pkg.version, version);
  } catch (error) {
    fail(error.message);
  }

  const dirty = git(root, "status", "--porcelain")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const branch = git(root, "rev-parse", "--abbrev-ref", "HEAD").trim();
  if (!run("git", ["fetch", "origin"], root)) {
    fail("could not fetch origin; check the network connection");
  }
  const isAncestor = (ref) => {
    try {
      git(root, "merge-base", "--is-ancestor", ref, "HEAD");
      return true;
    } catch {
      return false;
    }
  };
  const head = git(root, "rev-parse", "HEAD").trim();
  const mainCheckedOutElsewhere = git(root, "worktree", "list", "--porcelain")
    .split(/\r?\n/)
    .some((line) => line.startsWith("branch refs/heads/main"));
  const tagName = `v${version}`;
  let tagAtHead = false;
  let tagConflict = false;
  if (git(root, "tag", "--list", tagName).trim() !== "") {
    const tagCommit = git(root, "rev-parse", `${tagName}^{commit}`).trim();
    tagAtHead = tagCommit === head;
    tagConflict = !tagAtHead;
  }
  const errors = preflightErrors({
    branch,
    dirty,
    mainIsAncestor: isAncestor("main"),
    originMainIsAncestor: isAncestor("origin/main"),
    mainCheckedOutElsewhere,
    tagConflict,
  });
  if (errors.length > 0) fail(errors.join("; "));
  const mainAtHead = git(root, "rev-parse", "main").trim() === head;
  const releaseExists = run("gh", ["release", "view", tagName], root, false);

  const steps = releaseSteps({ version, kind, notesPath, root, platforms });
  for (const step of steps) {
    if (step.name === "bump") {
      pkg.version = version;
      writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
      const lockPath = join(root, "package-lock.json");
      if (existsSync(lockPath)) {
        const lock = JSON.parse(readFileSync(lockPath, "utf8"));
        lock.version = version;
        if (lock.packages && lock.packages[""]) lock.packages[""].version = version;
        writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
      }
    }
    if (step.name === "rewind-main" && mainAtHead) {
      console.log("release: rewind-main — main already points at HEAD");
      continue;
    }
    if (step.name === "tag" && tagAtHead) {
      console.log(`release: tag — ${tagName} already points at HEAD`);
      continue;
    }
    if (step.name === "gh-release" && releaseExists) {
      console.log(`release: gh-release — ${tagName} is already published`);
      continue;
    }
    console.log(`release: ${step.name} — ${step.command} ${step.args.join(" ")}`);
    if (!run(step.command, step.args, root)) {
      fail(`stopped at ${step.name}; nothing was pushed, but local main or the ${tagName} tag may already point at the release commit`);
    }
    if (step.name === "build") {
      const releaseDir = join(root, "build", "desktop", "release");
      const built = [
        join(releaseDir, `Bobrby-Vacancies-Setup-${version}.exe`),
        join(releaseDir, `Bobrby-Vacancies-${version}-win-x64.zip`),
      ];
      const missing = built.filter((file) => !existsSync(file));
      if (missing.length > 0) {
        fail(`stopped at build; missing artifacts: ${missing.join(", ")}`);
      }
    }
    if (step.name === "collect-apk") {
      const apk = apkArtifactPath(root, version);
      if (!existsSync(apk)) fail(`stopped at collect-apk; missing artifact: ${apk}`);
    }
  }

  if (!run("git", ["push", "origin", "develop", "main", `v${version}`], root)) {
    fail(`release v${version} is published on GitHub, but the push failed; run: git push origin develop main v${version}`);
  }
  console.log(`release: v${version} published`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
