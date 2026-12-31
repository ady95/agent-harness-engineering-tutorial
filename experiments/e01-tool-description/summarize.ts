// 사용법: bun experiments/e01-tool-description/summarize.ts reports/ch08/e01.jsonl
import { CASES } from "./cases.ts";
import { CONDITIONS } from "./tools.ts";

const rows = (await Bun.file(Bun.argv[2] ?? "e01.jsonl").text()).trim().split("\n").map((line) => JSON.parse(line));
console.log("| 조건 | 정확도 | 항상 맞힌 요청 | 입력 토큰 평균 |\n|---|---:|---:|---:|");
for (const condition of Object.keys(CONDITIONS)) {
  const group = rows.filter((row) => row.condition === condition);
  const correct = group.filter((row) => row.correct).length;
  const always = CASES.filter((_, index) => group.filter((row) => row.case === index + 1).every((row) => row.correct)).length;
  const input = Math.round(group.reduce((sum, row) => sum + row.usage.input, 0) / group.length);
  console.log(`| ${condition} | ${correct}/${group.length} (${((correct / group.length) * 100).toFixed(1)}%) | ${always}/${CASES.length} | ${input} |`);
}
console.log("\n| 조건 | 번호 | 정답 | 고른 도구 | 횟수 | 요청 |\n|---|---:|---|---|---:|---|");
const mistakes = Map.groupBy(rows.filter((row) => !row.correct), (row) => `| ${row.condition} | ${row.case} | ${row.answer} | ${row.chosen}`);
for (const [key, group] of [...mistakes].sort()) console.log(`${key} | ${group.length} | ${CASES[group[0].case - 1]!.request.slice(0, 40)} |`);
