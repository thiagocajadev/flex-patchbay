# Flex Patchbay logo

## Direction

A friendly robot (the agent harness) patches a cable from the socket on its head into a patchbay. The patchbay is the hub that gives the robot access to its brains: four model jacks, each marked with a generic shape. The idea is the product's own pitch: any harness, any model, one cable to re-patch.

The concept was explored with ChatGPT image generation and then with the Codex CLI. The final art is the hand-drawn SVG in this folder. The generated images were references only and are not shipped.

Rules that keep the mark clean:

- The four model glyphs are generic shapes: diamond, hexagon, triangle, ring. They stand for "a model", never a specific one. Do not swap in, or imitate, any AI company's logo. The project uses initials badges for providers for the same reason.
- The blue glyph is a diamond, not a four-point star, so it stays clear of well-known AI sparkle marks.
- At 48 px and below, use the simplified favicon drawing. It keeps the antenna but drops the glyphs and outlines.
- Graphite outlines vanish on a graphite background. On dark backgrounds, use the `-dark` mark, whose outlines are slate. The dark app icon uses a slate tile, so its graphite outlines stay visible.

## Palette

| Role | Hex |
| --- | --- |
| Graphite: outlines, favicon tile, "Flex" on light backgrounds | `#1C1F26` |
| Slate: dark app icon tile | `#323A4B` |
| Slate outline: mark on dark backgrounds | `#4A546B` |
| Signal blue: ears, antenna, socket, diamond jack, "Patchbay" | `#2F6FD6` |
| Coral: cable, input jack, hexagon jack | `#FF6B4A` |
| Amber: triangle jack | `#F2A33A` |
| Teal: ring jack | `#14B8A6` |
| White: robot face, patchbay panel, glyphs | `#FFFFFF` |
| Light text: "Flex" on dark backgrounds | `#F5F6F8` |

Wordmark: Inter, weight 800, letter spacing -0.025em. "Flex" is graphite (or light text on dark backgrounds) and "Patchbay" is signal blue. The settings page already loads Inter, so the wordmark can stay live text there.

## Files

| File | Use |
| --- | --- |
| `flex-patchbay-mark.svg` | Source of truth: the full horizontal symbol with graphite outlines on a transparent background, for light backgrounds. |
| `flex-patchbay-mark-dark.svg` | The same symbol with slate outlines, for dark backgrounds. |
| `flex-patchbay-icon.svg` | Square app icon on a slate tile, for 64 px and up. This is the default icon. |
| `flex-patchbay-icon-light.svg` | The same icon on a white tile. |
| `flex-patchbay-favicon.svg` | Simplified square icon for 16 to 48 px: favicon, Windows tray icon. |
| `favicon.ico` | Multi-size favicon (16, 32, 48), PNG-compressed entries. |
| `flex-patchbay-16.png`, `-32.png`, `-48.png` | Favicon drawing rasterized. 16 and 32 suit the tray icon. |
| `flex-patchbay-180.png`, `-180-light.png` | Apple touch icon (slate tile, white tile). |
| `flex-patchbay-512.png`, `-512-light.png` | Large app icon, PWA manifest, social avatar (slate tile, white tile). |
| `flex-patchbay-mark.png`, `-mark-dark.png` | The full symbol at 1000×600, transparent (light-background and dark-background versions). |
| `flex-patchbay-lockup-horizontal.png` | Symbol plus wordmark on one line, for light backgrounds (README header). |
| `flex-patchbay-lockup-horizontal-dark.png` | Same, for dark backgrounds (dark mark, light "Flex"). |
| `flex-patchbay-lockup-stacked.png` | Symbol above the wordmark, for light backgrounds. |
| `flex-patchbay-lockup-stacked-dark.png` | Same, for dark backgrounds (dark mark, light "Flex"). |
| `flex-patchbay-animated.svg`, `-animated-dark.svg` | The README header: the robot moves its cable from one model jack to the next, and the plugged jack pulses (light and dark palettes). Generated, do not edit by hand. |

All PNGs have transparent backgrounds except where a tile is part of the drawing (icon and favicon).

## How the files were made

The SVGs are hand-written. The PNGs and `favicon.ico` were rendered from them with headless Microsoft Edge, and the ICO was packed by a small Node script. The lockups set the wordmark in Inter (OFL), taken from the `@fontsource-variable/inter` package the web app already depends on. Those scripts lived outside the repository. To re-render, open each SVG at the target size in any browser or vector tool and export.

The two animated SVGs are the exception: `npm run logo:animated` renders them from `src/web/logo/logo.mark.tsx`, the component the settings page draws on its About screen, with the `--logo-*` colors of `src/web/index.css` for each theme. Run it again after changing either file. The animation is SVG SMIL, which plays inside an `<img>`.

## Final generation prompt

This is the prompt for the last generated reference (Codex CLI image generation, with the chosen concept board attached). The hand-drawn SVG follows it, with two deliberate changes: a diamond replaces the four-point spark, and the shapes are simplified for small sizes.

> Use your image generation tool to create logo images for an open-source developer tool called "Flex Patchbay": a local proxy that patches AI agent apps (the "body") to different AI models (the "brain"), like cables on an audio patchbay. The attached reference image shows four concept variations; we chose VARIATION 3 (bottom left): a friendly rounded-square robot head with two round eyes, a small smile, blue ear caps and a short antenna, with a round jack socket on top of its head; a coral cable arcs from that socket into a single input jack on the left edge of a clean rounded-square patchbay panel; the panel holds four model jacks in a 2x2 grid with no lines inside: blue four-point spark, coral hexagon, amber triangle, teal ring.
>
> Style rules for every image: flat vector, 2D, solid fills only, no gradients, no shadows, no 3D, no texture, thick uniform strokes, graphite #1C1F26 outlines, generous spacing, nothing cramped. Palette: graphite #1C1F26, signal blue #2F6FD6, coral #FF6B4A (cable), amber #F2A33A, teal #14B8A6, white #FFFFFF. Wordmark "Flex Patchbay" in a clean geometric sans-serif, bold, "Flex" in graphite #1C1F26 and "Patchbay" in signal blue #2F6FD6. Generic shapes only: none of the glyphs may resemble any real AI company's logo, and the robot must not resemble the Android robot or any existing mascot, logo or trademark.
