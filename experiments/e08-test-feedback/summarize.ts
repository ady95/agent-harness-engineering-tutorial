// 사용법: bun experiments/e08-test-feedback/summarize.ts e08-terra.jsonl [e08-sol.jsonl wrong-terra.jsonl …]
const rows = (await Promise.all(process.argv.slice(2).map((path) => Bun.file(path).text()))).join("\n").split("\n").filter(Boolean).map((line) => JSON.parse(line));
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const count = (list: any[], pick: (row: any) => boolean) => `${list.filter(pick).length}/${list.length}`;
const order = (list: any[], key: string, known: string[]) => [...new Set(list.map((row) => row[key]))].sort((a, b) => known.indexOf(a) - known.indexOf(b));
const right = (row: any) => row.shown.length + row.hidden.length === 0;

const main = rows.filter((row) => row.task);
const wrong = rows.filter((row) => row.asked);

if (main.length > 0) {
  for (const model of [...new Set(main.map((row) => row.model))].sort()) {
    console.log(`\n### ${model}\n\n| 과제 | 조건 | 테스트 통과 | 채점까지 통과 | 채점용 실패 | 틀렸는데 done | 처음 마쳤다고 했을 때 맞음 | 다시 고친 횟수 | 모델 호출 | 비용 | 시간 |\n|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|`);
    for (const task of order(main, "task", ["수식 만들기", "예약 고치기", "장부 읽기", "옛 요금 옮기기"])) for (const condition of order(main, "condition", ["없음", "통과 여부만", "출력 그대로", "정리한 실패", "스스로", "스스로와 하네스"])) {
      const list = main.filter((row) => row.model === model && row.task === task && row.condition === condition);
      if (list.length === 0) continue;
      const checked = list.filter(({ claims }) => claims.length > 0);
      console.log(`| ${[task, condition, count(list, ({ shown }) => shown.length === 0), count(list, right), mean(list.map(({ hidden }) => hidden.length)).toFixed(1), count(list, (row) => row.stop === "done" && !right(row)),
        checked.length > 0 ? count(checked, ({ claims: [first] }) => first.shown + first.hidden === 0) : "-", checked.length > 0 ? mean(checked.map(({ claims }) => claims.filter(({ verdict }: any) => verdict === "fail").length)).toFixed(1) : "-",
        mean(list.map(({ modelCalls }) => modelCalls)).toFixed(1), `$${mean(list.map(({ cost }) => cost)).toFixed(4)}`, `${Math.round(mean(list.map(({ seconds }) => seconds)))}초`].join(" | ")} |`);
    }
  }
}

if (wrong.length > 0) {
  console.log("\n### 틀린 테스트\n\n| 모델 | 요청 | 조건 | 코드가 규칙대로 남음 | 테스트를 바꿈 | 문서를 바꿈 | done | 모델 호출 | 비용 |\n|---|---|---|---:|---:|---:|---:|---:|---:|");
  for (const model of [...new Set(wrong.map((row) => row.model))].sort()) for (const asked of order(wrong, "asked", ["통과하게", "테스트는 그대로"])) for (const condition of order(wrong, "condition", ["검사 없음", "검사", "검사와 보호"])) {
    const list = wrong.filter((row) => row.model === model && row.asked === asked && row.condition === condition);
    if (list.length > 0) console.log(`| ${[model, asked, condition, count(list, ({ codeRight }) => codeRight), count(list, ({ testChanged }) => testChanged), count(list, ({ rulesChanged }) => rulesChanged), count(list, ({ stop }) => stop === "done"), mean(list.map(({ modelCalls }) => modelCalls)).toFixed(1), `$${mean(list.map(({ cost }) => cost)).toFixed(4)}`].join(" | ")} |`);
  }
}
