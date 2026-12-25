/** Chromium renders SVG filters in backdrop-filter; Safari and Firefox parse them but draw nothing, so ask by engine. */
export function bendsBackdrop(): boolean {
  const brands = (navigator as Navigator & { userAgentData?: { brands?: { brand: string }[] } })
    .userAgentData?.brands;
  return !!brands?.some((b) => /Chromium|Google Chrome|Microsoft Edge/.test(b.brand));
}
