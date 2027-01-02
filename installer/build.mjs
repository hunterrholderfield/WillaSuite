// Builds the installer that holds the hub and every app and lets people pick.
//
//   node installer/build.mjs <windows|mac|linux> <artifacts folder> <output folder>
//
// The artifacts folder holds the finished installers of each app in one folder per artifact,
// as the Installers workflow names them: willashop-Windows, willashop-macOS, willashop-Linux.
// Windows and Linux installers can be built on Linux. The Mac one needs a Mac.
import { execFileSync } from "node:child_process";
import {
  chmodSync,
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
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [system, artifacts, output] = process.argv.slice(2);
const root = fileURLToPath(new URL("..", import.meta.url));
const here = (path) => join(root, "installer", path);
const read = (path) => readFileSync(join(root, path), "utf8");
const run = (command, ...args) => execFileSync(command, args, { stdio: "inherit" });

const version = read("Cargo.toml").match(/^version = "(.+)"$/m)[1];
const hub = { id: "hub", name: "WillaSuite" };
const apps = JSON.parse(read("packages/catalog/apps.json")).filter((app) =>
  existsSync(join(root, "apps", app.id, "src-tauri/tauri.conf.json")),
);
for (const app of apps) {
  // These end up in NSIS, XML and shell scripts.
  if (!/^[\w .,;:()+-]+$/.test(app.description ?? "")) {
    throw new Error(`${app.name} needs a description in apps.json, in plain letters`);
  }
  // Two lines on the Windows page.
  if (app.description.length > 72) {
    throw new Error(`${app.name}'s description in apps.json is longer than 72 letters`);
  }
}

/** The one file of an app that has this ending. */
function find(app, artifact, ending) {
  const folder = join(resolve(artifacts), `${app.id}-${artifact}`);
  const ours = (path) => path.endsWith(ending) && basename(path).startsWith(app.name);
  const found = existsSync(folder) ? readdirSync(folder, { recursive: true }).filter(ours) : [];
  if (found.length !== 1) {
    throw new Error(`Expected one ${ending} in ${folder}, found ${found.join(", ") || "none"}`);
  }
  // WillaShop_0.1.0_aarch64.dmg, WillaShop-0.1.0-1.x86_64.rpm
  if (basename(found[0]).split(/[_-]/)[1] !== version) {
    throw new Error(`${found[0]} is not version ${version}`);
  }
  return join(folder, found[0]);
}

function windows(work, out) {
  // Two columns of apps under the heading, in dialog units. See "Page: choose apps".
  const rows = Math.ceil(apps.length / 2);
  const height = Math.min(36, Math.floor(126 / rows));
  if (height < 25) throw new Error("The Windows page has no room for this many apps");
  const lines = apps.map((app, index) => {
    const x = (index % 2) * 152;
    const y = 14 + Math.floor(index / 2) * height;
    const place = [x, x + 23, x + 23, y, y + 9].map((n) => `${n}u`).join(" ");
    copyFileSync(
      join(root, "apps", app.id, "src-tauri/icons/icon.ico"),
      join(work, `${app.id}.ico`),
    );
    return `  !insertmacro \${Do} ${app.id} ${app.name} "${app.description}" ${place}`;
  });
  for (const app of [hub, ...apps]) {
    copyFileSync(find(app, "Windows", "-setup.exe"), join(work, `${app.name}.exe`));
  }
  writeFileSync(join(work, "apps.nsh"), `!macro EachApp Do\n${lines.join("\n")}\n!macroend\n`);
  run(
    "makensis",
    "-V2",
    "-WX",
    "-INPUTCHARSET",
    "UTF8",
    `-DVERSION=${version}`,
    `-DWORK=${work}`,
    `-DROOT=${root}`,
    `-DOUT=${join(out, "WillaSuite-Setup-Windows.exe")}`,
    here("windows/suite.nsi"),
  );
}

function mac(work, out) {
  const packages = join(work, "packages");
  mkdirSync(packages);
  const all = [hub, ...apps].map((app) => {
    const folder = join(work, app.name);
    const disk = join(work, "disk");
    mkdirSync(folder);
    // Opening the disk image shows the license and asks for a Y first.
    const open = ["attach", "-nobrowse", "-readonly", "-mountpoint", disk];
    execFileSync("hdiutil", [...open, find(app, "macOS", ".dmg")], {
      input: "Y\n",
      stdio: ["pipe", "ignore", "inherit"],
      env: { ...process.env, PAGER: "cat" },
    });
    run("ditto", join(disk, `${app.name}.app`), join(folder, `${app.name}.app`));
    run("hdiutil", "detach", "-quiet", disk);

    // Without this, an update goes wherever the Mac last saw a copy of the app.
    const parts = join(work, `${app.name}.plist`);
    run("pkgbuild", "--quiet", "--analyze", "--root", folder, parts);
    run("plutil", "-replace", "0.BundleIsRelocatable", "-bool", "NO", parts);
    const bundle = JSON.parse(read(`apps/${app.id}/src-tauri/tauri.conf.json`)).identifier;
    const id = `${bundle}.pkg`;
    const target = ["--install-location", "/Applications", "--component-plist", parts];
    const name = ["--identifier", id, "--version", version];
    run(
      "pkgbuild",
      "--quiet",
      "--root",
      folder,
      ...target,
      ...name,
      join(packages, `${app.name}.pkg`),
    );
    return { ...app, bundle, pkg: id };
  });

  const choice = (app) => {
    const fixed = app.id === "hub" ? ' enabled="false"' : "";
    const about = app.description ?? "Opens the other apps and lists your recent files.";
    return `  <choice id="${app.id}" title="${app.name}" description="${about}" selected_at_start="true"${fixed}>
    <pkg-ref id="${app.pkg}"/>
  </choice>
  <pkg-ref id="${app.pkg}" version="${version}">${app.name}.pkg<must-close><app id="${app.bundle}"/></must-close></pkg-ref>`;
  };
  const parts = {
    outline: all.map((app) => `    <line choice="${app.id}"/>`).join("\n"),
    choices: all.map(choice).join("\n"),
    version,
  };
  const page = read("installer/mac/distribution.xml").replace(/\{\{(\w+)\}\}/g, (_, k) => parts[k]);
  writeFileSync(join(work, "distribution.xml"), page);
  const resources = join(work, "resources");
  mkdirSync(resources);
  copyFileSync(here("mac/welcome.html"), join(resources, "welcome.html"));
  copyFileSync(join(root, "LICENSE.md"), join(resources, "license.txt"));
  run(
    "productbuild",
    "--distribution",
    join(work, "distribution.xml"),
    "--package-path",
    packages,
    "--resources",
    resources,
    join(out, "WillaSuite-Setup-Mac.pkg"),
  );
}

function linux(work, out) {
  for (const app of [hub, ...apps]) {
    for (const kind of ["deb", "rpm"]) {
      copyFileSync(find(app, "Linux", `.${kind}`), join(work, `${app.id}.${kind}`));
    }
  }
  const list = apps.map((app) => `${app.id}|${app.name}|${app.description}`).join("\n");
  const script = read("installer/linux/setup.sh")
    .replace("{{version}}", version)
    .replace("{{apps}}", list);
  // The packages are compressed already. The script finds them after its last line.
  const packages = execFileSync("tar", ["-C", work, "--owner=0", "--group=0", "-c", "."], {
    maxBuffer: 2 ** 30,
  });
  const file = join(out, "WillaSuite-Setup-Linux.run");
  writeFileSync(file, Buffer.concat([Buffer.from(script), packages]));
  chmodSync(file, 0o755);
}

const build = { windows, mac, linux }[system];
if (!build || !output) throw new Error("Usage: build.mjs <windows|mac|linux> <artifacts> <output>");
const work = mkdtempSync(join(tmpdir(), "willasuite-"));
try {
  mkdirSync(output, { recursive: true });
  build(work, resolve(output));
} finally {
  rmSync(work, { recursive: true, force: true });
}
