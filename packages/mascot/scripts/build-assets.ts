/** Regenerates assets/ from the React component. Run: npm run build:assets */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Willa, type WillaProps, willaVariantNames } from "../src/index";
import { encodeIcns, encodeIco } from "./icon-formats";

const out = fileURLToPath(new URL("../assets/", import.meta.url));
rmSync(out, { recursive: true, force: true });

const svg = (props: WillaProps) =>
  renderToStaticMarkup(createElement(Willa, { size: 512, badge: true, ...props }));
const raster = (markup: string, px: number) =>
  new Resvg(markup, { fitTo: { mode: "width", value: px } }).render();

for (const variant of willaVariantNames) {
  const icons = `${out}icons/${variant}`;
  mkdirSync(`${out}svg`, { recursive: true });
  mkdirSync(icons, { recursive: true });

  const scene = svg({ variant });
  const head = svg({ variant, crop: "head" });
  writeFileSync(`${out}svg/${variant}.svg`, scene);
  writeFileSync(`${out}svg/${variant}-head.svg`, head);
  writeFileSync(`${out}svg/${variant}-animated.svg`, svg({ variant, animated: true }));

  // The prop turns to mush below 64px, so small sizes switch to the close-up.
  const art = (px: number) => (px < 64 ? head : scene);
  // macOS icons sit inside a margin of about 10%.
  const mac = (px: number) => art(px).replace('viewBox="0 0 512 512"', 'viewBox="-62 -62 636 636"');

  // File names match the default `bundle.icon` list in tauri.conf.json.
  for (const [name, px] of [
    ["32x32", 32],
    ["128x128", 128],
    ["128x128@2x", 256],
    ["icon", 1024],
  ] as const) {
    writeFileSync(`${icons}/${name}.png`, raster(art(px), px).asPng());
  }
  writeFileSync(
    `${icons}/icon.ico`,
    encodeIco([32, 16, 24, 48, 64, 256].map((px) => raster(art(px), px))),
  );
  writeFileSync(
    `${icons}/icon.icns`,
    encodeIcns((px) => raster(mac(px), px).asPng()),
  );
}
