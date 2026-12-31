// 사용법: bun benchmarks/summarize.ts reports/ch01/results.jsonl
const path = Bun.argv[2] ?? "results.jsonl";
const rows = (await Bun.file(path).text()).trim().split("\n").map((line) => JSON.parse(line));
const unique = (key: string) => [...new Set<string>(rows.map((row) => row[key]))].sort();
const median = (numbers: number[]) => {
  const sorted = numbers.toSorted((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};
const sum = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0);
const count = (group: any[]) => `${group.filter((row) => row.passed).length}/${group.length}`;
const order = ["one-shot", "feedback", "omp", "h0"];
const harnesses = [...order.filter((name) => unique("harness").includes(name)), ...unique("harness").filter((name) => !order.includes(name))];

console.log(`모델: ${unique("model")}, 추론 강도: ${unique("effort")}\n`);
console.log("| 하네스 | 성공 | 시간 중앙값(초) | 모델 호출 중앙값 | 입력 토큰 평균 | 그중 캐시 | 출력 토큰 평균 | 성공당 전체 토큰 |");
console.log("|---|---:|---:|---:|---:|---:|---:|---:|");
for (const name of harnesses) {
  const group = rows.filter((row) => row.harness === name);
  const mean = (pick: (row: any) => number) => Math.round(sum(group.map(pick)) / group.length).toLocaleString("en-US");
  const wins = group.filter((row) => row.passed).length;
  const perSuccess = wins ? Math.round(sum(group.map((row) => row.usage.input + row.usage.output)) / wins).toLocaleString("en-US") : "-";
  console.log(`| ${name} | ${count(group)} | ${median(group.map((row) => row.seconds)).toFixed(1)} | ${median(group.map((row) => row.modelCalls))} | ${mean((row) => row.usage.input)} | ${mean((row) => row.usage.cachedInput)} | ${mean((row) => row.usage.output)} | ${perSuccess} |`);
}
console.log(`\n| 과제 | ${harnesses.join(" | ")} |\n|---|${harnesses.map(() => "---:|").join("")}`);
for (const task of unique("task")) {
  const cells = harnesses.map((name) => {
    const group = rows.filter((row) => row.task === task && row.harness === name);
    return `${count(group)} (${median(group.map((row) => row.seconds)).toFixed(0)}초, 출력 ${median(group.map((row) => row.usage.output))})`;
  });
  console.log(`| ${task} | ${cells.join(" | ")} |`);
}
