// Writes the `latest.json` the in-app updater reads.
//
// Run after `npm run build` with the updater's private key in the environment:
// the build then leaves a `.sig` file beside each installer, and this puts the
// version, the release notes, and each installer's download address and
// signature into one file. Attached to the GitHub release, it is served at
// `releases/latest/download/latest.json` - the address the app asks.
//
// The app knows how it was installed, and asks for `windows-x86_64-nsis` or
// `windows-x86_64-msi` first; plain `windows-x86_64` is the fallback, and
// points at the NSIS installer, which needs no administrator rights.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BUNDLE = resolve(ROOT, "src-tauri/target/release/bundle");

const pkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"));
const conf = JSON.parse(readFileSync(resolve(ROOT, "src-tauri/tauri.conf.json"), "utf8"));
const version = pkg.version;
const product = conf.productName;
const repo = /github\.com\/([^/]+\/[^/.]+)/.exec(pkg.repository?.url ?? "")?.[1];
if (!repo) {
  console.error("package.json has no GitHub repository URL to build download addresses from.");
  process.exit(1);
}

const installers = {
  "windows-x86_64-nsis": `nsis/${product}_${version}_x64-setup.exe`,
  "windows-x86_64-msi": `msi/${product}_${version}_x64_en-US.msi`,
};

const platforms = {};
for (const [key, rel] of Object.entries(installers)) {
  const file = resolve(BUNDLE, rel);
  if (!existsSync(file) || !existsSync(`${file}.sig`)) {
    console.error(`${rel} or its .sig is missing.`);
    console.error("Build with TAURI_SIGNING_PRIVATE_KEY set, so the installers are signed for the updater.");
    process.exit(1);
  }
  // GitHub stores an uploaded file's name with its spaces turned into dots.
  const asset = basename(file).replaceAll(" ", ".");
  platforms[key] = {
    signature: readFileSync(`${file}.sig`, "utf8").trim(),
    url: `https://github.com/${repo}/releases/download/v${version}/${asset}`,
  };
}
platforms["windows-x86_64"] = platforms["windows-x86_64-nsis"];

// This version's section of the changelog, as the notes the app shows.
const changelog = readFileSync(resolve(ROOT, "CHANGELOG.md"), "utf8");
const start = changelog.indexOf(`## [${version}]`);
if (start < 0) {
  console.error(`CHANGELOG.md has no section for ${version}; the release is not cut yet.`);
  process.exit(1);
}
const body = changelog.slice(changelog.indexOf("\n", start) + 1);
const end = body.search(/^## \[/m);
const notes = (end < 0 ? body : body.slice(0, end)).trim();

const out = resolve(BUNDLE, "latest.json");
writeFileSync(
  out,
  `${JSON.stringify({ version, notes, pub_date: new Date().toISOString(), platforms }, null, 2)}\n`,
);
console.log(`${out}  v${version}  ${Object.keys(platforms).join(", ")}`);
