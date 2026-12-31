// 이름이 round인 곳을 텍스트 검색, 구문 트리, 언어 서버로 찾아 비교한다. 모델을 부르지 않는다.
// 사용법: (mini-harness 폴더에서 bun install을 한 뒤) bun chapters/ch13/compare.ts
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProject, MODULES } from "../../experiments/e03-signature-change/project.ts";
import { astTools } from "../../mini-harness/src/ast-tools.ts";
import { CodeIntel } from "../../mini-harness/src/code-intel.ts";

const cwd = await mkdtemp(join(tmpdir(), "ch13-"));
await createProject(cwd, join(import.meta.dir, "../../mini-harness/node_modules"));
const targets = MODULES.filter(({ kind }) => kind === "target");
const rows: string[] = [];
/** 모듈에서 진짜로 pricing의 round를 쓰는 줄. */
const isUse = ({ kind, style }: (typeof MODULES)[number], line: string) => kind === "target" &&
  (style === "다른 이름으로 가져옴" ? /toUnit\(/ : style === "함수로 넘김" ? /, round\)/ : /(?<!Math\.)\bround\(/).test(line);
/** found는 "경로:줄 번호". 가져오는 줄은 세지 않는다. */
async function report(name: string, found: Set<string>, seconds: number) {
  const missed = new Set<string>();
  let hit = 0, wrong = 0;
  for (const module of MODULES) {
    const lines = module.text.split("\n");
    const hits = lines.filter((line, index) => !line.startsWith("import") && found.has(`${module.path}:${index + 1}`));
    if (hits.some((line) => isUse(module, line))) hit++;
    else if (module.kind === "target") missed.add(module.style);
    wrong += hits.filter((line) => !isUse(module, line)).length;
  }
  rows.push(`| ${name} | ${hit}/${targets.length} | ${wrong} | ${[...missed].join(", ") || "없음"} | ${seconds.toFixed(2)}초 |`);
}
const timed = async <T>(work: () => Promise<T>): Promise<[T, number]> => { const start = performance.now(); return [await work(), (performance.now() - start) / 1000]; };

for (const [name, pattern] of [["텍스트 round(", /round\(/], ["텍스트 \\bround\\b", /\bround\b/]] as const) {
  const [found, seconds] = await timed(async () => new Set((await Promise.all(MODULES.map(async ({ path }) =>
    (await Bun.file(join(cwd, path)).text()).split("\n").flatMap((line, index) => pattern.test(line) ? [`${path}:${index + 1}`] : [])))).flat()));
  await report(name, found, seconds);
}
const [tree, treeSeconds] = await timed(() => astTools[0]!.execute({ pattern: "round($A, $B)", path: "src" }, { cwd, signal: new AbortController().signal }));
let file = "";
const treeFound = new Set<string>();
for (const line of tree.split("\n")) {
  if (line.startsWith("src/")) file = line.trim();
  const number = /^\s+(\d+):/.exec(line)?.[1];
  if (number) treeFound.add(`${file}:${number}`);
}
await report("구문 트리 round($A, $B)", treeFound, treeSeconds);

const intel = new CodeIntel(cwd);
const [places, seconds] = await timed(() => intel.references("src/pricing/round.ts", 2, "round"));
await report("언어 서버 references", new Set(places.map(({ path, line }) => `${path}:${line}`)), seconds);
const [, again] = await timed(() => intel.references("src/pricing/round.ts", 2, "round"));

console.log("| 방법 | 찾은 모듈 | 헛짚은 줄 | 놓친 모양 | 시간 |\n|---|---:|---:|---|---:|");
console.log(rows.join("\n"));
console.log(`\n언어 서버에 두 번째로 물었을 때: ${again.toFixed(2)}초`);
intel.dispose();
await rm(join(cwd, "node_modules"));
await rm(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
