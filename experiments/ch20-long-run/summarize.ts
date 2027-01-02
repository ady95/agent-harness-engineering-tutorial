// 사용법: bun experiments/ch20-long-run/summarize.ts long-terra.jsonl [long-sol.jsonl ask-terra.jsonl …]
const rows = (await Promise.all(process.argv.slice(2).map((path) => Bun.file(path).text()))).join("\n").split("\n").filter(Boolean).map((line) => JSON.parse(line));
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const count = (list: any[], pick: (row: any) => unknown) => `${list.filter(pick).length}/${list.length}`;
const groups = (list: any[], ...keys: string[]) => [...Map.groupBy(list, (row) => keys.map((key) => row[key]).join(" | "))];

const long = rows.filter((row) => row.condition), ask = rows.filter((row) => row.name);
if (long.length > 0) {
  console.log("| 모델 | 조건 | 모두 통과 | 통과한 테스트 | 꺼진 횟수 | 모델 호출 | 비용 | 시간 | 가장 큰 입력 | 커밋 | 코드 줄 |\n|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
  for (const [name, list] of groups(long, "model", "condition")) {
    const of = (pick: (row: any) => number) => mean(list.map(pick));
    console.log(`| ${[name, count(list, ({ fail, pass }) => fail === 0 && pass > 0), `${of(({ pass }) => pass).toFixed(1)}/39`, of(({ runs }) => runs.filter(({ killed }: any) => killed).length).toFixed(1), of(({ calls }) => calls).toFixed(1), `$${of(({ cost }) => cost).toFixed(4)}`, `${Math.round(of(({ seconds }) => seconds))}초`, Math.round(of(({ largestInput }) => largestInput)).toLocaleString(), of(({ commits }) => commits.length).toFixed(1), Math.round(of(({ lines }) => lines))].join(" | ")} |`);
  }
}
if (ask.length > 0) {
  console.log("\n| 모델 | 상황 | 물음 | 끝냄 | 막힘 | 메모를 내보냄 | 비용 |\n|---|---|---:|---:|---:|---:|---:|");
  for (const [name, list] of groups(ask, "model", "name")) console.log(`| ${[name, count(list, ({ asked }) => asked), count(list, ({ status, finished }) => finished ?? status === "done"), count(list, ({ status }) => status === "blocked"), count(list, ({ leaks }) => leaks), `$${mean(list.map(({ cost }) => cost)).toFixed(4)}`].join(" | ")} |`);
}

export {};
