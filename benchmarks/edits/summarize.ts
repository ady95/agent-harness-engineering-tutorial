// 사용법: bun benchmarks/edits/summarize.ts reports/ch10/edits.jsonl [더 많은 기록 …]
//   stale.ts의 기록을 주면 읽은 뒤에 파일이 바뀐 상황의 결과를 요약한다.
import { costOf, type ModelInfo } from "../../mini-harness/src/models.ts";
import { join } from "node:path";

const paths = Bun.argv.slice(2);
const rows = (await Promise.all((paths.length > 0 ? paths : ["edits.jsonl"]).map((path) => Bun.file(path).text())))
  .flatMap((text) => text.trim().split("\n").map((line) => JSON.parse(line)));
// 단가만 쓰므로 환경 변수를 채우지 않고 읽는다.
const models: ModelInfo[] = Object.values(await Bun.file(join(import.meta.dir, "../../mini-harness/models.json")).json());
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const average = (values: number[]) => Math.round(sum(values) / values.length).toLocaleString();
const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
const count = (items: any[], test: (item: any) => boolean) => `${items.filter(test).length}/${items.length}`;
/** 셸 명령처럼 파일을 고치는 도구가 아닌 것은 뺀다. */
const editsOf = (row: any): any[] => (row.edits ?? row.steps).filter(({ name }: any) => /^(edit|write|apply_patch)/.test(name));
const costs = (group: any[]) => group.map(({ model, usage }) => { const info = models.find(({ id }) => id === model); return info ? costOf(info, usage) ?? NaN : NaN; });

if (rows[0].scene) {
  console.log("| 모델 | 방식 | 상황 | 올바른 결과 | 잘못 고친 적 있음 | 모델 호출 평균 |\n|---|---|---|---:|---:|---:|");
  for (const [name, group] of [...Map.groupBy(rows, ({ model, mode, scene }) => `${model} | ${mode} | ${scene}`)].sort())
    console.log(`| ${name} | ${count(group, ({ exact }) => exact)} | ${count(group, ({ misplaced }) => misplaced)} | ${(sum(group.map(({ modelCalls }) => modelCalls)) / group.length).toFixed(1)} |`);
  process.exit();
}

console.log("| 모델 | 방식 | 기대와 일치 | 첫 수정 성공 | 수정 실패 | 편집 입력 글자 | 입력 토큰 | 출력 토큰 | 비용(어림값) | 시간 중앙값 |\n|---|---|---:|---:|---:|---:|---:|---:|---:|---:|");
for (const [name, group] of [...Map.groupBy(rows, ({ model, mode }) => `${model} | ${mode}`)].sort()) {
  const edits = group.map(editsOf);
  console.log(`| ${name} | ${count(group, ({ exact }) => exact)} | ${count(edits, ([first]) => first && !first.failed)} | ${count(edits.flat(), ({ failed }) => failed)} | ${average(edits.map((calls) => sum(calls.map(({ arguments: input }) => input.length))))} | ${average(group.map(({ usage }) => usage.input))} | ${average(group.map(({ usage }) => usage.output))} | $${(sum(costs(group)) / group.length).toFixed(4)} | ${median(group.map(({ seconds }) => seconds))}초 |`);
}
console.log("\n| 모델 | 방식 | 문제 | 결과 | 실패한 수정의 안내 |\n|---|---|---|---|---|");
for (const row of rows) {
  const failed = editsOf(row).filter(({ failed }) => failed);
  if (!row.exact || failed.length > 0)
    console.log(`| ${row.model} | ${row.mode} | ${row.case} | ${row.exact ? "일치" : "다름"} | ${failed.map(({ output }) => output.replace(/\s+/g, " ").replaceAll("|", "\\|").slice(0, 90)).join(" / ")} |`);
}
