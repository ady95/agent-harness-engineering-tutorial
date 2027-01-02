// 사용법: bun experiments/e07-repository/summarize.ts e07-terra.jsonl [e07-sol.jsonl …]
import { CONDITIONS } from "./repository.ts";

const rows = (await Promise.all(process.argv.slice(2).map((path) => Bun.file(path).text()))).join("\n").split("\n").filter(Boolean).map((line) => JSON.parse(line));
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const models = [...new Set(rows.map(({ model }) => model))].sort();
const conditions = CONDITIONS.filter((name) => rows.some(({ condition }) => condition === name));
const all = (checks: Record<string, boolean>) => Object.values(checks).every(Boolean);
const count = (list: any[], pick: (row: any) => boolean) => `${list.filter(pick).length}/${list.length}`;

const line = (name: string, list: any[]) => {
  const rules = list.flatMap(({ rules }) => Object.values(rules));
  const withTable = list.filter(({ docs }) => docs !== undefined);
  const checked = list.filter(({ checks }) => checks.length > 0);
  return `| ${[
    name, count(list, ({ works }) => all(works)), `${rules.filter(Boolean).length}/${rules.length}`, count(list, ({ works, rules }) => all(works) && all(rules)),
    withTable.length ? count(withTable, ({ docs }) => docs) : "-",
    list.every(({ condition }) => condition.includes("검사")) ? `${checked.length}/${list.length}, 처음에 통과 ${checked.filter(({ checks }) => checks[0]).length}, 끝에 통과 ${checked.filter(({ checks }) => checks.at(-1)).length}` : "-",
    mean(list.map(({ modelCalls }) => modelCalls)).toFixed(1), Math.round(mean(list.map(({ usage }) => usage.input))).toLocaleString(), `${Math.round((mean(list.map(({ usage }) => usage.cachedInput)) / mean(list.map(({ usage }) => usage.input))) * 100)}%`,
    `$${mean(list.map(({ cost }) => cost)).toFixed(4)}`, `${Math.round(mean(list.map(({ seconds }) => seconds)))}초`,
  ].join(" | ")} |`;
};
const head = (name: string) => `| ${name} | 동작 | 지킨 규칙 | 모두 맞음 | 주소 표를 고침 | 검사를 돌림 | 모델 호출 | 입력 | 캐시 | 비용 | 시간 |\n|---|---:|---:|---:|---:|---|---:|---:|---:|---:|---:|`;
for (const model of models) {
  console.log(`\n### ${model}\n\n${head("조건")}`);
  for (const condition of conditions) console.log(line(condition, rows.filter((row) => row.model === model && row.condition === condition)));
}
console.log(`\n### 과제별(두 모델)\n\n${head("과제, 조건")}`);
for (const task of [...new Set(rows.map(({ task }) => task))].sort()) for (const condition of conditions) console.log(line(`${task}, ${condition}`, rows.filter((row) => row.task === task && row.condition === condition)));

const names = [...new Set(rows.flatMap(({ rules }) => Object.keys(rules)))];
console.log(`\n### 규칙별로 지킨 횟수(${models.join(" / ")})\n\n| 규칙 | ${conditions.join(" | ")} |\n|---|${conditions.map(() => "---:|").join("")}`);
for (const name of names) console.log(`| ${name} | ${conditions.map((condition) => models.map((model) => count(rows.filter((row) => row.model === model && row.condition === condition && name in row.rules), (row) => row.rules[name])).join(" / ")).join(" | ")} |`);
