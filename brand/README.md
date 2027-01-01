# Nori Fold

tickumami's identity is **Nori Fold**: a rice triangle with a tick cut into the nori, wrapped in
deep green. It comes from the original brand workshop (Study 01, Nori Fold / Onigiri) and is the
only brand source for every surface.

| Token | Hex | Use |
|---|---|---|
| Ink | `#163F37` | Icon tile, text, primary fills |
| Orange | `#F36E47` | Umeboshi, accents, celebration |
| Cream | `#FFFDF0` | Rice, text on ink |
| Mint | `#DAEDE1` | Pale panels and soft fills |
| Page | `#FAF8F1` | Warm page background |
| Border | `#DADACF` | Hairlines on warm surfaces |

## Files

- `nori-fold.ts` — canonical palette, geometry and SVG builders. Everything else is generated.
- `nori-fold-mark.svg` — simplified small mark (workshop `icon(0)`): rounded ink tile, 64×64.
- `nori-fold-glyph.svg` — the onigiri glyph without its tile, for adaptive icon foregrounds.
- `nori-fold-app-icon.svg` — full-bleed launcher/maskable icon (glyph inside the safe zone).
- `nori-fold-mascot.svg` — the resting onigiri mascot hero for larger moments.
- `nori-fold-wordmark.svg`, `nori-fold-lockup.svg` — the wordmark and mark + wordmark lockup.
- `nori-fold-mark-{16,32,48,64,128,256,512,1024}.png`,
  `nori-fold-app-icon-{128,180,192,512}.png`, `nori-fold-mascot.png` — rasterised copies for
  platforms that need PNG.

Keep the small mark for toolbars and favicons; save the mascot for larger moments such as
sign-in or finishing the last task of the day. Do not redraw or recolour the geometry outside the
palette above.

Regenerate after editing `nori-fold.ts` (needs Inkscape or ImageMagick). The generator also
refreshes `public/` PWA icons, `desktop/assets/` marks plus the Windows `.ico`,
`extension/icons/`, and `mobile/assets/` marks, adaptive icons, splash and mascot copies so the
platform copies cannot drift. Android adaptive foregrounds use the canonical 60% safe-zone scale:

```sh
node scripts/generate-brand.ts
```
