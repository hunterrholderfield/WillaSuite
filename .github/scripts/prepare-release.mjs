// Turns the files of one Installers run into what a release page needs.
//
//   node .github/scripts/prepare-release.mjs <artifacts folder> <output folder> [--allow-missing]
//
// The artifacts folder holds one folder per artifact, such as willashop-Windows. The output
// folder gets the installers under short names that stay the same in every release, so links
// to releases/latest/download/WillaShop-Windows.exe keep working, one zip per system, and
// notes.md for the page. Stops when an installer is missing or has another version, unless
// --allow-missing is given.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";

const [from, to] = process.argv.slice(2);
const allowMissing = process.argv.includes("--allow-missing");
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const cargo = read("Cargo.toml");
const version = cargo.match(/^version = "(.+)"$/m)[1];
const repo = cargo.match(/^repository = "(.+)"$/m)[1];
const link = (file) => `${repo}/releases/download/v${version}/${file}`;

const catalog = JSON.parse(read("packages/catalog/apps.json"));
const apps = [
  { id: "hub", name: "WillaSuite", summary: "The hub, start here" },
  ...catalog.filter((app) =>
    existsSync(new URL(`../../apps/${app.id}/src-tauri/tauri.conf.json`, import.meta.url)),
  ),
];

// The first kind of each system also goes into that system's zip.
const systems = [
  { artifact: "Windows", title: "Windows", kinds: [["-setup.exe", "-Windows.exe", "Installer"]] },
  { artifact: "macOS", title: "Mac (Apple silicon)", kinds: [[".dmg", "-Mac.dmg", "Disk image"]] },
  {
    artifact: "Linux",
    title: "Linux",
    kinds: [
      [".deb", "-Linux.deb", "deb"],
      [".rpm", "-Linux.rpm", "rpm"],
      [".AppImage", "-Linux.AppImage", "AppImage"],
    ],
  },
];

const problems = [];
mkdirSync(to, { recursive: true });

/** Copies one installer under its new name. Returns that name, or null if it is missing. */
function take(app, system, [ending, newEnding]) {
  const folder = join(from, `${app.id}-${system.artifact}`);
  // The artifact can also hold build tools that are AppImages themselves.
  const ours = (path) => path.endsWith(ending) && /^Willa\w+[_-]/.test(basename(path));
  const found = existsSync(folder) ? readdirSync(folder, { recursive: true }).filter(ours) : [];
  if (found.length !== 1) {
    problems.push(
      `${app.name}: expected one ${ending} for ${system.artifact}, found ${found.join(", ") || "none"}`,
    );
    return null;
  }
  // WillaShop_0.1.0_amd64.deb, WillaShop-0.1.0-1.x86_64.rpm
  const [name, itsVersion] = basename(found[0]).split(/[_-]/);
  if (name !== app.name || itsVersion !== version) {
    throw new Error(`${found[0]} is not ${app.name} ${version}`);
  }
  const file = app.name + newEnding;
  copyFileSync(join(folder, found[0]), join(to, file));
  return file;
}

const rows = [];
const zips = systems.map(() => []);
for (const app of apps) {
  const cells = systems.map((system, index) => {
    const files = system.kinds.map((kind) => take(app, system, kind));
    if (files[0]) zips[index].push(files[0]);
    const links = files.flatMap((file, i) =>
      file ? [`[${system.kinds[i][2]}](${link(file)})`] : [],
    );
    return links.join(" · ") || "Not yet";
  });
  rows.push(`| **${app.name}**<br>${app.summary} | ${cells.join(" | ")} |`);
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  if (!allowMissing) process.exit(1);
}

const bundles = systems.flatMap((system, index) => {
  // Half a set under the name "everything" would mislead.
  if (zips[index].length !== apps.length) return [];
  const file = `WillaSuite-Everything-${system.kinds[0][1].slice(1).split(".")[0]}.zip`;
  execFileSync("zip", ["-q", "-0", file, ...zips[index]], { cwd: to });
  const label = system.artifact === "Linux" ? "Linux (deb)" : system.title;
  return [`[${label}](${link(file)})`];
});

const changes = read("CHANGELOG.md")
  .split(/^## /m)
  .find((part) => part.startsWith(`${version}\n`));
if (!changes) throw new Error(`CHANGELOG.md has no part for ${version}`);

const values = {
  changes: changes.slice(version.length).trim(),
  downloads: [
    `| | ${systems.map((system) => system.title).join(" | ")} |`,
    `|---|${systems.map(() => "---").join("|")}|`,
    ...rows,
  ].join("\n"),
  bundles: bundles.join(" · ") || "not yet",
  repo,
};
const notes = read(".github/release/notes.md").replace(/\{\{(\w+)\}\}/g, (_, key) => values[key]);
writeFileSync(join(to, "notes.md"), notes);
console.log(`${readdirSync(to).length - 1} files for WillaSuite ${version}`);
