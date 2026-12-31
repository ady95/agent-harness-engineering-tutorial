// 사용법: bun benchmarks/edits/summarize.ts reports/ch10/edits.jsonl
export {};
const rows = (await Bun.file(Bun.argv[2] ?? "edits.jsonl").text()).trim().split("\n").map((line) => JSON.parse(line));
const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
const groups = Map.groupBy(rows, ({ model, mode }) => `${model} | ${mode}`);
console.log("| 모델 | 방식 | 기대와 일치 | 첫 수정 성공 | 수정 실패 | 출력 토큰 평균 | 시간 중앙값 |\n|---|---|---:|---:|---:|---:|---:|");
for (const [name, group] of [...groups].sort()) {
  const edits = group.flatMap(({ edits }) => edits);
  const output = Math.round(group.reduce((sum, { usage }) => sum + usage.output, 0) / group.length);
  console.log(`| ${name} | ${group.filter(({ exact }) => exact).length}/${group.length} | ${group.filter(({ edits }) => edits[0] && !edits[0].failed).length}/${group.length} | ${edits.filter(({ failed }) => failed).length}/${edits.length} | ${output.toLocaleString()} | ${median(group.map(({ seconds }) => seconds))}초 |`);
}
console.log("\n| 방식 | 문제 | 결과 | 실패한 수정의 안내 |\n|---|---|---|---|");
for (const { mode, case: name, exact, edits } of rows)
  if (!exact || edits.some(({ failed }: { failed: boolean }) => failed))
    console.log(`| ${mode} | ${name} | ${exact ? "일치" : "다름"} | ${edits.filter(({ failed }: { failed: boolean }) => failed).map(({ output }: { output: string }) => output.replace(/\s+/g, " ").slice(0, 90)).join(" / ")} |`);
