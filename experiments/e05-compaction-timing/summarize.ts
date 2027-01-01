// 사용법: bun experiments/e05-compaction-timing/summarize.ts e05.jsonl
const rows = (await Bun.file(process.argv[2]!).text()).trim().split("\n").map((line) => JSON.parse(line));
const ORDER = ["압축 없음", "30k", "20k", "10k", "10k 단순 요약", "10k 비우고 압축", "5k", "5k 단순 요약"];
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const key = (row: any) => [row.task, row.model, String(ORDER.indexOf(row.condition))].join("|");
console.log("| 과제 | 모델 | 조건 | 가장 큰 요청(실제) | 모두 맞음 | 맞은 값 | 모델 호출 | 압축 | 다시 읽음 | 입력 | 캐시 | 비용 | 시간 |\n|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
const groups = [...Map.groupBy(rows, key)].sort(([a], [b]) => (a < b ? -1 : 1));

function line(list: any[], part: "main" | "after", name: string): string {
  const of = (pick: (row: any) => number) => mean(list.map((row) => pick(row[part])));
  const sum = (pick: (row: any) => number) => list.reduce((total, row) => total + pick(row[part]), 0);
  return `| ${[
    name, list[0].model, list[0].condition,
    Math.round(mean(list.map((row) => row.largest))).toLocaleString(),
    `${list.filter((row) => row[part].right === row[part].all).length}/${list.length}`,
    `${sum((p) => p.right)}/${sum((p) => p.all)}`,
    of((p) => p.modelCalls).toFixed(1), of((p) => p.compactions).toFixed(1), of((p) => p.reread).toFixed(1),
    Math.round(of((p) => p.usage.input)).toLocaleString(),
    `${Math.round((sum((p) => p.usage.cachedInput) / sum((p) => p.usage.input)) * 100)}%`,
    `$${of((p) => p.cost).toFixed(4)}`, `${Math.round(of((p) => p.seconds))}초`,
  ].join(" | ")} |`;
}
for (const [, list] of groups) console.log(line(list, "main", list[0].task));
for (const [, list] of groups) if (list[0].after) console.log(line(list, "after", "끝난 뒤의 질문"));

console.log("\n압축 한 번의 앞뒤 크기(어림 토큰)");
for (const [, list] of groups) {
  const all = list.flatMap((row) => row.history);
  if (all.length > 0) console.log(`- ${list[0].task}, ${list[0].model}, ${list[0].condition}: ${Math.round(mean(all.map((h: any) => h.before))).toLocaleString()} → ${Math.round(mean(all.map((h: any) => h.after))).toLocaleString()}`);
}
