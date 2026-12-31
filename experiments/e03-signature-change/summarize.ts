// 실험 E03의 기록을 표로 만든다. 사용법: bun experiments/e03-signature-change/summarize.ts e03.jsonl
type Row = { model: string; condition: string; task: string; correct: boolean; signature: boolean; missed: string[]; damaged: string[]; stop: string; seconds: number; modelCalls: number; usage: { input: number; output: number }; cost: number };
const rows: Row[] = (await Bun.file(process.argv[2]!).text()).trim().split("\n").map((line) => JSON.parse(line));
const mean = (numbers: number[]) => numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
const median = (numbers: number[]) => { const sorted = numbers.toSorted((a, b) => a - b); const half = sorted.length >> 1; return sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2; };
const ORDER = ["검색", "검색+실행", "검색+구문 트리", "LSP", "LSP+진단", "LSP+진단+실행"];
const TARGETS = 28, DECOYS = 14;

// 함수를 바꾸지 않고 끝낸 실행은 부르는 곳이 멀쩡해 보이므로 누락률에서 빼고 따로 센다.
for (const model of [...new Set(rows.map((row) => row.model))].sort()) {
  for (const task of [...new Set(rows.map((row) => row.task))].sort()) {
    console.log(`\n### ${model}, ${task}\n`);
    console.log("| 도구 | 성공 | 함수를 못 바꿈 | 누락률 | 망가뜨린 비율 | 모델 호출 | 입력 토큰 | 출력 토큰 | 비용 | 시간 중앙값 |\n|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
    for (const condition of ORDER) {
      const group = rows.filter((row) => row.model === model && row.task === task && row.condition === condition);
      if (group.length === 0) continue;
      const changed = group.filter(({ signature }) => signature);
      const rate = (pick: (row: Row) => string[], size: number) => (changed.length ? `${(mean(changed.map((row) => pick(row).length / size)) * 100).toFixed(1)}%` : "-");
      console.log(`| ${condition} | ${group.filter(({ correct }) => correct).length}/${group.length} | ${group.length - changed.length} | ${rate((row) => row.missed, TARGETS)} | ${rate((row) => row.damaged, DECOYS)} | ${mean(group.map((row) => row.modelCalls)).toFixed(1)} | ${Math.round(mean(group.map((row) => row.usage.input))).toLocaleString("en-US")} | ${Math.round(mean(group.map((row) => row.usage.output))).toLocaleString("en-US")} | $${mean(group.map((row) => row.cost)).toFixed(4)} | ${median(group.map((row) => row.seconds)).toFixed(1)}초 |`);
    }
  }
}

console.log("\n### 틀린 실행\n");
for (const row of rows.filter(({ correct }) => !correct)) {
  const styles = Object.entries(Object.groupBy([...row.missed, ...row.damaged], (item) => item.slice(0, item.lastIndexOf(" ")))).map(([style, items]) => `${style} ${items!.length}`);
  console.log(`- ${row.model}, ${row.task}, ${row.condition}: ${row.signature ? "" : "함수를 바꾸지 못함. "}${styles.join(", ")} (${row.stop})`);
}
