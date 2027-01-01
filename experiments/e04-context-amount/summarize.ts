// 사용법: bun experiments/e04-context-amount/summarize.ts e04.jsonl [noise.jsonl]
const rows = async (path: string) => (await Bun.file(path).text()).trim().split("\n").map((line) => JSON.parse(line));
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const group = (list: any[], key: (row: any) => string) => Map.groupBy(list, key);
const whole = (value: number) => Math.round(value).toLocaleString();
const ORDER = ["전체", "최근만", "요약", "골라 비우기", "골라 비우기(조금씩)", "골라 비우기(알림 없이)"];

const [main, noise] = process.argv.slice(2);
console.log("| 모델 | 과제 | 전략 | 성공 | 맞은 값 | 모델 호출 | 다시 읽음 | recall | 치운 횟수 | 입력 | 캐시 | 비용 | 시간 |\n|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
const groups = [...group(await rows(main!), (row) => [row.model, row.task, String(ORDER.indexOf(row.strategy))].join("|"))].sort(([a], [b]) => (a < b ? -1 : 1));
for (const [, list] of groups) {
  const [{ model, task, strategy }] = list;
  const sum = (pick: (row: any) => number) => list.reduce((total, row) => total + pick(row), 0);
  console.log(`| ${[model, task, strategy, `${list.filter(({ done }) => done).length}/${list.length}`, `${sum((r) => r.right)}/${sum((r) => r.all)}`, mean(list.map((r) => r.modelCalls + r.summaries)).toFixed(1), mean(list.map((r) => r.reread)).toFixed(1), mean(list.map((r) => r.counts.recall_result ?? 0)).toFixed(1), mean(list.map((r) => r.trims)).toFixed(1), whole(mean(list.map((r) => r.usage.input))), `${Math.round((sum((r) => r.usage.cachedInput) / sum((r) => r.usage.input)) * 100)}%`, `$${mean(list.map((r) => r.cost)).toFixed(4)}`, `${Math.round(mean(list.map((r) => r.seconds)))}초`].join(" | ")} |`);
}
if (noise) {
  console.log("\n| 모델 | 설정 파일 | 맞음 | 평균 입력 | 평균 비용 | 평균 시간 |\n|---|---:|---:|---:|---:|---:|");
  for (const [, list] of [...group(await rows(noise), (row) => `${row.model}|${String(row.size).padStart(3)}`)].sort(([a], [b]) => (a < b ? -1 : 1)))
    console.log(`| ${list[0].model} | ${list[0].size} | ${list.filter(({ correct }) => correct).length}/${list.length} | ${whole(mean(list.map((r) => r.usage.input)))} | $${mean(list.map((r) => r.cost)).toFixed(5)} | ${mean(list.map((r) => r.seconds)).toFixed(1)}초 |`);
}
