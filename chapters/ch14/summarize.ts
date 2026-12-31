// rules.ts와 cache.ts의 기록을 표로 만든다. 사용법: bun chapters/ch14/summarize.ts rules.jsonl cache.jsonl
const mean = (numbers: number[]) => numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
const rows = (await Promise.all(process.argv.slice(2).map((path) => Bun.file(path).text()))).join("\n").split("\n").filter(Boolean).map((line) => JSON.parse(line));
const comma = (value: number) => Math.round(value).toLocaleString("en-US");
const models = [...new Set(rows.map(({ model }) => model))].sort();
const each = (group: any[], show: (rows: any[]) => string) => models.map((model) => group.filter((row) => row.model === model)).map((part) => (part.length ? show(part) : "-")).join(" / ");
console.log(`모델 순서: ${models.join(" / ")}`);
for (const [scene, group] of Map.groupBy(rows.filter((row) => row.scene), (row) => row.scene)) {
  const names = Object.keys(group[0].checks);
  console.log(`\n### ${scene}\n\n| 방법 | ${names.join(" | ")} | 모델 호출 | 입력 토큰 | 비용 |\n|---|${"---:|".repeat(names.length + 3)}`);
  for (const [variant, part] of [...Map.groupBy(group, (row) => row.variant)].sort())
    console.log(`| ${variant} | ${names.map((name) => each(part, (rows) => `${rows.filter((row) => row.checks[name]).length}/${rows.length}`)).join(" | ")} | ${each(part, (rows) => mean(rows.map((row) => row.modelCalls)).toFixed(1))} | ${each(part, (rows) => comma(mean(rows.map((row) => row.usage.input))))} | ${each(part, (rows) => `$${mean(rows.map((row) => row.cost)).toFixed(4)}`)} |`);
}
const cache = rows.filter((row) => !row.scene && row.variant);
if (cache.length) {
  console.log("\n### 캐시\n\n| 시각의 자리 | 성공 | 모델 호출 | 입력 토큰 | 캐시에서 읽은 비율 | 비용 |\n|---|---:|---:|---:|---:|---:|");
  for (const [variant, part] of [...Map.groupBy(cache, (row) => row.variant)].sort())
    console.log(`| ${variant} | ${each(part, (rows) => `${rows.filter((row) => row.correct).length}/${rows.length}`)} | ${each(part, (rows) => mean(rows.map((row) => row.modelCalls)).toFixed(1))} | ${each(part, (rows) => comma(mean(rows.map((row) => row.usage.input))))} | ${each(part, (rows) => `${Math.round(rows.reduce((sum, row) => sum + row.usage.cachedInput, 0) / rows.reduce((sum, row) => sum + row.usage.input, 0) * 100)}%`)} | ${each(part, (rows) => `$${mean(rows.map((row) => row.cost)).toFixed(4)}`)} |`);
}
