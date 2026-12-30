import { DEFAULTS, type Settings } from "./defaults";
import { merge, type DeepPartial } from "./lib/merge";

export function reportHeader(custom: DeepPartial<Settings> = {}): string {
  const settings = merge(DEFAULTS, custom);
  const { title, page } = settings;
  return `${title} (${page.size}, 여백 ${page.margin}mm) 열: ${settings.columns.join(", ")}`;
}
