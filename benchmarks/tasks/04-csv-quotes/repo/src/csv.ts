/** 지원 형식은 docs/csv-format.md를 따른다. */
export function parseCsv(text: string): string[][] {
  return text
    .trim()
    .split("\n")
    .map((line) => line.split(","));
}
