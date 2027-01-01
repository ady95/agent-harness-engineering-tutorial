// 평가 결과에서 토큰이 쓰인 곳을 모아 본다. 사용법: bun chapters/ch15/usage.ts results.jsonl
import { KINDS, type Breakdown } from "../../mini-harness/src/context-builder.ts";

const rows = (await Bun.file(process.argv[2]!).text()).trim().split("\n").map((line) => JSON.parse(line)).filter(({ context }) => context);
const sum = (pick: (row: any) => number) => rows.reduce((total, row) => total + pick(row), 0);
const all = (field: "spent" | "last") => Object.fromEntries(KINDS.map((kind) => [kind, sum((row) => (row.context[field] as Breakdown)[kind])])) as Breakdown;
const [spent, last] = [all("spent"), all("last")];
const total = (breakdown: Breakdown) => KINDS.reduce((value, kind) => value + breakdown[kind], 0);
const percent = (part: number, whole: number) => `${((part / whole) * 100).toFixed(1)}%`;
console.log(`실행 ${rows.length}번, 모델 호출 ${sum((row) => row.modelCalls)}번\n\n| 항목 | 마지막 요청(평균) | 비율 | 모든 요청을 더하면(평균) | 비율 |\n|---|---:|---:|---:|---:|`);
for (const kind of KINDS) console.log(`| ${kind} | ${Math.round(last[kind] / rows.length).toLocaleString()} | ${percent(last[kind], total(last))} | ${Math.round(spent[kind] / rows.length).toLocaleString()} | ${percent(spent[kind], total(spent))} |`);
const real = sum((row) => row.usage.input);
console.log(`\n어림한 합계 ${total(spent).toLocaleString()}, 실제 입력 ${real.toLocaleString()} (실제의 ${percent(total(spent), real)}), 캐시에서 읽은 입력 ${percent(sum((row) => row.usage.cachedInput), real)}, 출력 ${sum((row) => row.usage.output).toLocaleString()}`);
