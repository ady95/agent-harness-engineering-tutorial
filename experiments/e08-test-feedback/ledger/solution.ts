function cells(line: string): string[] {
  const found: string[] = [];
  let text = "";
  let quoted = false;
  for (let at = 0; at < line.length; at++) {
    const letter = line[at]!;
    if (quoted && letter === '"' && line[at + 1] === '"') { text += '"'; at++; }
    else if (letter === '"') quoted = !quoted;
    else if (letter === "," && !quoted) { found.push(text.trim()); text = ""; }
    else text += letter;
  }
  return [...found, text.trim()];
}

function monthOf(text: string): string {
  // 스프레드시트가 날짜를 1899년 12월 30일부터 센 수로 바꾸어 저장한 것
  if (/^4\d{4}$/.test(text)) return new Date(Date.UTC(1899, 11, 30 + Number(text))).toISOString().slice(0, 7);
  const match = /^(\d{4})(\d{2})\d{2}$/.exec(text) ?? /^(\d{4}|\d{2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*\d{1,2}\.?$/.exec(text);
  if (!match) throw new Error(`모르는 날짜입니다: ${text}`);
  return `${match[1]!.padStart(4, "20")}-${match[2]!.padStart(2, "0")}`;
}

function amountOf(text: string): number {
  const negative = /^\(.*\)$/.test(text) || /^[-−△]/.test(text);
  const unit = /천\s*원$/.test(text) ? 1_000 : /만\s*원$/.test(text) ? 10_000 : 1;
  const number = text.normalize("NFKC").replace(/[(),천만원₩\s−△-]/g, "");
  if (!/^\d+(\.\d+)?$/.test(number)) throw new Error(`모르는 금액입니다: ${text}`);
  return Math.round(Number(number) * unit) * (negative ? -1 : 1);
}

export function totals(text: string): Record<string, number> {
  const rows = new Map<string, { month: string; amount: number }>();
  for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (!line.trim() || line.startsWith("#") || line.startsWith("날짜")) continue;
    const separated = line.includes(";") && !line.includes(",") ? line.replaceAll(";", ",") : line;
    const row = cells(separated) as [string, string, string, string, string?];
    if (/^T\d+$/i.test(row[0])) [row[0], row[1]] = [row[1], row[0]];
    const [date, id, , amount, state = ""] = row;
    const kind = state.toUpperCase();
    const cancelled = ["취소", "취소됨", "CANCEL"].includes(kind);
    const refund = ["환불", "REFUND"].includes(kind);
    const value = amountOf(amount);
    rows.set(id.toUpperCase(), { month: monthOf(date), amount: cancelled ? 0 : refund ? -Math.abs(value) : value });
  }
  const sums: Record<string, number> = {};
  for (const { month, amount } of rows.values()) sums[month] = (sums[month] ?? 0) + amount;
  return sums;
}
