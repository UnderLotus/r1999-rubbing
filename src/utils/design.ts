/* 最小裁剪自 r1999-timekeeper-fleet/src/utils/design.tsx：本專案唯讀 adapter 只需 cx（spec §7 不自建第三套設計系統）。 */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}
