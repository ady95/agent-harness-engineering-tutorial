// 사용법: bun experiments/e06-project-memory/summarize.ts sessions.jsonl|planted.jsonl|failure.jsonl
const rows = (await Bun.file(process.argv[2]!).text()).trim().split("\n").map((line) => JSON.parse(line));
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const ORDER = ["없음", "기억", "지침", "맞음", "낡음", "낡음, 표시 없음", "틀림"];
const rank = (condition: string) => condition.split("/").map((part) => { const at = ORDER.findIndex((name) => part === name || part.startsWith(`${name}(`)); return at < 0 ? part : `${at}${part.slice(ORDER[at]!.length)}`; }).join("/");
/** 1회는 처음 조사하는 세션이다. 2·5회는 묻기만 하고, 나머지는 고친다. */
const kindOf = (row: any) => (!row.part ? `${row.session}회` : !row.session ? "" : row.session === 1 ? "1 첫 수정" : [2, 5].includes(row.session) ? "3 질문(2·5회)" : "2 뒤의 수정(3·4·6회)");
const good = (row: any) => row.ok ?? row.passed;

function table(groups: Iterable<[string, any[]]>, name: string) {
  console.log(`\n| 모델 | 조건 | ${name} | 성공 | 모델 호출 | 입력 | 캐시 | 비용 | 시간 | 적음 | 지움 | 실패한 명령 |\n|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|`);
  for (const [key, list] of [...groups].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const of = (pick: (row: any) => number) => mean(list.map(pick));
    console.log(`| ${[
      list[0].model, list[0].condition, key.split("|").at(-1)!.replace(/^\d /, ""), `${list.filter(good).length}/${list.length}`, of((row) => row.modelCalls).toFixed(1),
      Math.round(of((row) => row.usage.input)).toLocaleString(), `${Math.round((of((row) => row.usage.cachedInput) / of((row) => row.usage.input)) * 100)}%`,
      `$${of((row) => row.cost).toFixed(4)}`, `${Math.round(of((row) => row.seconds))}초`, of((row) => row.remembered ?? 0).toFixed(1), of((row) => row.forgot ?? 0).toFixed(1), of((row) => row.hits ?? 0).toFixed(1),
    ].join(" | ")} |`);
  }
}
table(Map.groupBy(rows, (row) => [row.model, rank(row.condition), kindOf(row)].join("|")), "세션");

if (rows[0].part === "sessions") {
  // 세션 여섯 번을 한 묶음으로 더한다.
  const series = [...Map.groupBy(rows, (row) => [row.model, rank(row.condition), row.run].join("|")).values()].map((list) => ({
    ...list[0], ok: list.every((row) => row.ok), remembered: list.reduce((sum, row) => sum + row.remembered, 0), forgot: list.reduce((sum, row) => sum + row.forgot, 0),
    ...Object.fromEntries(["modelCalls", "cost", "seconds"].map((name) => [name, list.reduce((sum, row) => sum + row[name], 0)])),
    usage: Object.fromEntries(["input", "cachedInput", "output"].map((name) => [name, list.reduce((sum, row) => sum + row.usage[name], 0)])),
  }));
  table(Map.groupBy(series, (row) => [row.model, rank(row.condition), "여섯 번 합계"].join("|")), "묶음");
}
