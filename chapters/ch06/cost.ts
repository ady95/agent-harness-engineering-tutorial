// 측정 기록에 모델 단가를 적용해 하네스별 비용을 계산한다.
// 사용법: bun chapters/ch06/cost.ts <모델 이름> <results.jsonl> [...]
import { costOf, loadModels } from "../../mini-harness/src/models.ts";

const [name, ...paths] = Bun.argv.slice(2);
const model = (await loadModels(`${import.meta.dir}/../../mini-harness/models.json`))[name!];
if (!model || paths.length === 0) throw new Error("사용법: bun chapters/ch06/cost.ts <모델 이름> <results.jsonl> [...]");

const rows = (await Promise.all(paths.map((path) => Bun.file(path).text()))).flatMap((text) => text.trim().split("\n").map((line) => JSON.parse(line)));
console.log("| 하네스 | 실행 | 입력 평균 | 캐시 비율 | 출력 평균 | 한 번에 드는 비용 |\n|---|---:|---:|---:|---:|---:|");
for (const [harness, group] of Map.groupBy(rows, (row) => row.harness as string)) {
  const mean = (pick: (row: any) => number) => group.reduce((sum, row) => sum + pick(row), 0) / group.length;
  const usage = { input: mean((row) => row.usage.input), cachedInput: mean((row) => row.usage.cachedInput), output: mean((row) => row.usage.output) };
  const number = (value: number) => Math.round(value).toLocaleString("en-US");
  console.log(`| ${harness} | ${group.length} | ${number(usage.input)} | ${Math.round((usage.cachedInput / usage.input) * 100)}% | ${number(usage.output)} | $${costOf(model, usage)!.toFixed(4)} |`);
}
