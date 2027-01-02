// Turns the files of one Installers run into what a release page needs.
//
//   node .github/scripts/prepare-release.mjs <artifacts folder> <output folder> [--allow-missing]
//
// The artifacts folder holds one folder per artifact, such as willashop-Windows. The output
// folder gets the installers under short names that stay the same in every release, so links
// to releases/latest/download/WillaShop-Windows.exe keep working, the installers that hold
// every app, such as WillaSuite-Setup-Windows.exe, and notes.md for the page. Stops when an installer is missing or has another version, unless
// --allow-missing is given.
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
  { id: "hub", name: "WillaSuite", summary: "The hub" },
  ...catalog.filter((app) =>
    existsSync(new URL(`../../apps/${app.id}/src-tauri/tauri.conf.json`, import.meta.url)),
  ),
];

const systems = [
  {
    artifact: "Windows",
    title: "Windows",
    suite: "WillaSuite-Setup-Windows.exe",
    kinds: [["-setup.exe", "-Windows.exe", "Installer"]],
  },
  {
    artifact: "macOS",
    title: "Mac (Apple silicon)",
    suite: "WillaSuite-Setup-Mac.pkg",
    kinds: [[".dmg", "-Mac.dmg", "Disk image"]],
  },
  {
    artifact: "Linux",
    title: "Linux",
    suite: "WillaSuite-Setup-Linux.run",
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
    // Expected in a trial run of a pull request that raises the version.
    problems.push(`${found[0]} is not ${app.name} ${version}`);
    return null;
  }
  const file = app.name + newEnding;
  copyFileSync(join(folder, found[0]), join(to, file));
  return file;
}

// installer/build.mjs made these from the same apps.
const suites = systems.map(({ artifact, title, suite }) => {
  const path = join(from, `suite-${artifact}`, suite);
  if (!existsSync(path)) {
    problems.push(`${suite} is missing`);
    return `- **${title}:** not yet`;
  }
  copyFileSync(path, join(to, suite));
  return `- **${title}:** [${suite}](${link(suite)})`;
});

const rows = [];
for (const app of apps) {
  const cells = systems.map((system) => {
    const files = system.kinds.map((kind) => take(app, system, kind));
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
  suites: suites.join("\n"),
  repo,
};
const notes = read(".github/release/notes.md").replace(/\{\{(\w+)\}\}/g, (_, key) => values[key]);
writeFileSync(join(to, "notes.md"), notes);
console.log(`${readdirSync(to).length - 1} files for WillaSuite ${version}`);
