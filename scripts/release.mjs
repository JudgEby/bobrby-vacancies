import { join } from "node:path";

/**
 * Helpers and CLI for releasing a version.
 *
 * The release command lifts the version in `package.json`, commits it on
 * `develop`, moves `main` to that commit, tags `v<version>`, builds the desktop
 * installer and portable zip, and publishes a GitHub Release. Nothing is
 * pushed when a step before publishing fails.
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
