/**
 * 依日期選用手冊版本。
 *
 * 某日期適用的版本 = 生效日不晚於該日者中，生效日最晚的一個；
 * 早於所有版本的生效日時沒有適用的版本。日期一律為 YYYY-MM-DD 字串，字典序即時間序。
 */
export function selectVersionOn<T extends { effectiveFrom: string }>(
  versions: readonly T[],
  date: string,
): T | null {
  let chosen: T | null = null;
  for (const version of versions) {
    if (version.effectiveFrom > date) continue;
    if (!chosen || version.effectiveFrom > chosen.effectiveFrom) chosen = version;
  }
  return chosen;
}
