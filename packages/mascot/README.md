# @willasuite/mascot

Willa, the WillaSuite mascot. One React component draws every version, and the SVGs and app icons in `assets/` are generated from it.

| Variant        | Color  | Willa has                      |
| -------------- | ------ | ------------------------------ |
| `willasuite`   | plum   | a waving paw                   |
| `willashop`    | coral  | a paintbrush and paint strokes |
| `willadraw`    | green  | a pen and a curve with handles |
| `willaeffects` | blue   | a clapperboard and keyframes   |
| `willacut`     | pink   | scissors and a strip of film   |
| `willasound`   | olive  | headphones, a mic, level bars  |
| `willapages`   | teal   | an open magazine and pages     |
| `willapdf`     | indigo | a paw-print stamp and papers   |
| `willatoon`    | mint   | a flipbook and a bouncing ball |
| `willaphoto`   | slate  | a camera and photos on a line  |

## In React

```tsx
import { Willa } from "@willasuite/mascot";

<Willa variant="willasuite" size={240} animated badge title="WillaSuite" />

// Moves when the tile is hovered or focused
<button data-willa-hover>
  <Willa variant="willashop" size={96} animated="hover" />
  WillaShop
</button>
```

| Prop       | Default        |                                             |
| ---------- | -------------- | ------------------------------------------- |
| `variant`  | `"willasuite"` | which app's Willa                           |
| `size`     | `256`          | px, or any CSS length                       |
| `animated` | `false`        | `true` loops, `"hover"` moves on hover      |
| `title`    | none           | accessible label, decorative without one    |
| `badge`    | `false`        | colored badge, otherwise transparent        |
| `crop`     | `"scene"`      | `"head"` is a close-up for sizes below 64px |

`willaVariants` exports each app's colors. Animation stops for people who prefer reduced motion. The animation is CSS in a `<style>` element inside the SVG, so a Tauri content security policy needs `style-src 'unsafe-inline'`.

## Files

- `assets/svg/<variant>.svg`, `-animated.svg` and `-head.svg` work in a plain `<img>`.
- `assets/icons/<variant>/` holds the icons a Tauri app needs, under the names in the default `bundle.icon` list. In `apps/<app>/src-tauri`, point to `../../../packages/mascot/assets/icons/<variant>/icon.png` and so on.

## Changing the art

Colors are in `src/variants.ts`, shapes in `src/Willa.tsx` and movement in `src/motion.ts`. Then run `build:assets`, `typecheck` and `test`. To add an app, add a variant and its prop in `Scene`.
