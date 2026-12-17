import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Helpers and CLI for releasing a version.
 *
 * `npm run release -- <version> --notes <file>` lifts the version in
 * `package.json`, commits it on `develop`, moves `main` to that commit, tags
 * `v<version>`, builds the desktop installer and portable zip, and publishes a
 * GitHub Release. Nothing is pushed when a step before publishing fails.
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
  if (next.major !== 0) {
    throw new Error(`the version scheme is 0.X.Y; requested ${requested}`);
  }
  if (next.minor === cur.minor && next.patch === cur.patch) return "same";
  if (next.minor < cur.minor || (next.minor === cur.minor && next.patch < cur.patch)) {
    throw new Error(`requested version ${requested} is lower than current ${current}`);
  }
  return "bump";
}

/** Everything that would make a release start from the wrong place. */
export function preflightErrors({ branch, dirty, mainIsAncestor }) {
  const errors = [];
  if (branch !== "develop") errors.push(`current branch is ${branch}, expected develop`);
  if (dirty.length > 0) {
    errors.push(`the working tree is not clean: ${dirty.join(", ")}`);
  }
  if (!mainIsAncestor) {
    errors.push("main is not an ancestor of develop; refusing to move main");
  }
  return errors;
}

export function releaseSteps({ version, kind, notesPath, root }) {
  const releaseDir = join(root, "build", "desktop", "release");
  // Forward slashes work for `gh` on Windows and keep the step values stable.
  const installer = join(releaseDir, `Bobrby-Vacancies-Setup-${version}.exe`).replaceAll("\\", "/");
  const zip = join(releaseDir, `Bobrby-Vacancies-${version}-win-x64.zip`).replaceAll("\\", "/");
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
    { name: "build", command: "npm", args: ["run", "desktop:build"] },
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
        installer,
        zip,
      ],
    },
  );
  return steps;
}

function git(root, ...args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" });
}

function run(command, args, root) {
  const executable = process.platform === "win32" && command === "npm" ? "npm.cmd" : command;
  const result = spawnSync(executable, args, { cwd: root, stdio: "inherit" });
  return result.status === 0;
}

function fail(message) {
  console.error(`release: ${message}`);
  process.exit(1);
}

function main() {
  const argv = process.argv.slice(2);
  const version = argv.find((arg, index) => !arg.startsWith("--") && argv[index - 1] !== "--notes");
  const notesIndex = argv.indexOf("--notes");
  const notesArg = notesIndex >= 0 ? argv[notesIndex + 1] : undefined;
  if (!version || !notesArg) {
    fail("usage: npm run release -- <version> --notes <file>");
  }

  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const notesPath = resolve(notesArg);
  if (!existsSync(notesPath)) fail(`notes file not found: ${notesPath}`);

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
  let mainIsAncestor = true;
  try {
    git(root, "merge-base", "--is-ancestor", "main", "HEAD");
  } catch {
    mainIsAncestor = false;
  }
  const errors = preflightErrors({ branch, dirty, mainIsAncestor });
  if (errors.length > 0) fail(errors.join("; "));
  if (kind === "bump" && git(root, "tag", "--list", `v${version}`).trim() !== "") {
    fail(`tag v${version} already exists`);
  }

  const steps = releaseSteps({ version, kind, notesPath, root });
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
    console.log(`release: ${step.name} — ${step.command} ${step.args.join(" ")}`);
    if (!run(step.command, step.args, root)) {
      fail(`stopped at ${step.name}; nothing was pushed${kind === "bump" ? " and main may already point at the local release commit" : ""}`);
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
