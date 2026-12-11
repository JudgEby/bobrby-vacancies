import { readFileSync } from "node:fs";

import type { NextConfig } from "next";

const pkg = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as { version: string };

const nextConfig: NextConfig = {
  serverExternalPackages: ["better-sqlite3"],
  // The desktop app runs the production server from `resources/next`, with no
  // `node_modules` install on the user's machine.
  output: "standalone",
  // `data/` holds the owner's real database. Next traces it as a runtime file
  // of this project and would copy it into the standalone tree — and from there
  // into the installer. The packaged app always creates its own empty database.
  outputFileTracingExcludes: {
    "/*": ["./data/**"],
  },
  env: {
    NEXT_PUBLIC_APP_VERSION: pkg.version,
  },
};

export default nextConfig;
