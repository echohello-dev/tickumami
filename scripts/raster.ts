/** ImageMagick renders SVGs at 96 dpi against their intrinsic pixel width. */
const BASE_DENSITY = 96

/**
 * Density that makes ImageMagick rasterise `svg` at least `width` pixels wide before
 * any resize. Never render below the SVG's own 96 dpi, so small targets stay sharp.
 */
export function magickDensity(width: number, intrinsicWidth: number): number {
  if (!(width > 0) || !(intrinsicWidth > 0)) throw new Error('raster size must be positive')
  return Math.max(BASE_DENSITY, Math.ceil((BASE_DENSITY * width) / intrinsicWidth))
}
