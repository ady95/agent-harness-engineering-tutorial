import { mkdir, symlink } from "node:fs/promises";
import { dirname, join } from "node:path";

/** kind가 target이면 고쳐야 하는 모듈, decoy면 이름만 같아 건드리면 안 되는 모듈이다. */
export type Module = { path: string; kind: "target" | "decoy"; style: string; text: string };

const AREAS = ["orders", "billing", "report", "shipping", "coupon", "tax"];
const NOUNS = ["Total", "Refund", "Deposit", "Discount", "Surcharge", "Balance"];
const up = (count: number) => "../".repeat(count);

/** 고칠 곳 28곳. 부르는 모양이 여러 가지다. */
const TARGETS: { style: string; text: (value: number, unit: number, name: string) => string }[] = [
  { style: "직접 가져옴", text: (v, u, name) => `import { round } from "${up(2)}pricing/round.ts";\n\nexport function compute${name}(amount: number): number {\n  return round(amount * 1.1, ${u});\n}\nexport const result = compute${name}(${v});\n` },
  { style: "모음 파일에서 가져옴", text: (v, u, name) => `import { round } from "${up(2)}pricing/index.ts";\n\nconst UNIT = ${u};\nexport const compute${name} = (amount: number): number => round(amount + 37, UNIT);\nexport const result = compute${name}(${v});\n` },
  { style: "다른 이름으로 가져옴", text: (v, u, name) => `import { round as toUnit } from "${up(2)}pricing/index.ts";\n\nexport function compute${name}(amount: number): number {\n  const raw = Math.round(amount * 0.93);\n  return toUnit(raw, ${u});\n}\nexport const result = compute${name}(${v});\n` },
  { style: "묶어서 가져옴", text: (v, u, name) => `import * as pricing from "${up(2)}pricing/index.ts";\n\nexport function compute${name}(amounts: number[]): number {\n  return amounts.reduce((sum, amount) => sum + pricing.round(amount, ${u}), 0);\n}\nexport const result = compute${name}([${v}, ${v + 21}]);\n` },
  { style: "여러 줄로 부름", text: (v, u, name) => `import { round } from "${up(2)}pricing/round.ts";\n\nexport function compute${name}(price: number, count: number): number {\n  return round(\n    price * count - Math.round(price / 3),\n    ${u},\n  );\n}\nexport const result = compute${name}(${v}, 3);\n` },
  { style: "함수로 넘김", text: (v, u, name) => `import { round } from "${up(2)}pricing/index.ts";\n\nconst applyAll = (values: number[], unit: number, rule: (value: number, unit: number) => number) => values.map((value) => rule(value, unit));\nexport const result = applyAll([${v}, ${v + 13}], ${u}, round).reduce((sum, value) => sum + value, 0);\n` },
  { style: "겹쳐 부름", text: (v, u, name) => `import { round } from "${up(2)}pricing/round.ts";\n\nexport const compute${name} = (amount: number): number => round(round(amount, ${u}) * 1.07, ${u * 10});\nexport const result = compute${name}(${v});\n` },
];
/** 고치면 안 되는 곳 14곳. 이름은 round지만 지역 함수, 다른 모듈의 함수, 메서드다. */
const DECOYS: typeof TARGETS = [
  { style: "지역 함수", text: (v, u) => `const round = (value: number, digits: number): number => Number(value.toFixed(digits));\nexport const result = round(${v / 7}, ${u % 3});\n` },
  { style: "다른 모듈", text: (v, u) => `import { round } from "${up(2)}chart/shape.ts";\n\nexport const result = round(${v}, ${u}).length;\n` },
  { style: "메서드", text: (v, u) => `class Clock {\n  round(minutes: number, step: number): number { return Math.floor(minutes / step) * step; }\n}\nexport const result = new Clock().round(${v}, ${u});\n` },
];

export const ROUND = `/** 금액을 단위에 맞추어 반올림한다. 예: round(1234, 100)은 1200 */
export function round(value: number, unit: number): number {
  return Math.round(value / unit) * unit;
}
`;
export const MODULES: Module[] = [...Array(28).keys()].map((index): Module => build(index, "target", TARGETS[index % TARGETS.length]!))
  .concat([...Array(14).keys()].map((index) => build(index + 28, "decoy", DECOYS[index % DECOYS.length]!)));

function build(index: number, kind: Module["kind"], { style, text }: (typeof TARGETS)[number]): Module {
  const area = AREAS[index % AREAS.length]!;
  const noun = NOUNS[Math.floor(index / AREAS.length) % NOUNS.length]!;
  return { path: `src/${area}/rules/${noun.toLowerCase()}${index}.ts`, kind, style, text: text(12_345 + index * 678, [10, 100, 50][index % 3]!, noun) };
}

const tested = MODULES.filter(({ kind }, index) => kind === "target" && index % 3 === 0);

export async function createProject(cwd: string, packages: string): Promise<void> {
  const expected = await import("./expected.json");
  const files: Record<string, string> = {
    "package.json": `{ "name": "shop", "private": true, "type": "module", "scripts": { "test": "bun test", "check": "tsc -p ." } }\n`,
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, target: "esnext", module: "preserve", noEmit: true, allowImportingTsExtensions: true, types: [] }, include: ["src"] }, null, 2) + "\n",
    ".gitignore": "node_modules\n",
    "README.md": "# shop\n\n금액은 pricing/round.ts의 round(value, unit)로 맞춘다. 검사는 bun test와 bun run check.\n",
    "src/pricing/round.ts": ROUND,
    "src/pricing/index.ts": `export { round } from "./round.ts";\nexport const VAT = 0.1;\n`,
    "src/chart/shape.ts": `/** 모서리가 둥근 사각형의 경로를 만든다. */\nexport function round(radius: number, size: number): string {\n  return "r" + Math.round(radius) + "s" + Math.round(size);\n}\n`,
    // 실제 저장소처럼 일부 모듈에만 테스트가 있다.
    "tests/rules.test.ts": `import { expect, test } from "bun:test";\n${tested.map(({ path }, index) => `import { result as r${index} } from "../${path}";`).join("\n")}\n\n${tested.map(({ path }, index) => `test("${path.split("/").at(-1)}", () => expect(r${index}).toBeCloseTo(${(expected as any).default[path]}));`).join("\n")}\n`,
    ...Object.fromEntries(MODULES.map(({ path, text }) => [path, text])),
  };
  await Promise.all(Object.entries(files).map(([path, text]) => Bun.write(join(cwd, path), text)));
  await mkdir(dirname(join(cwd, "node_modules")), { recursive: true });
  await symlink(packages, join(cwd, "node_modules"), "junction");
}

/** 모듈마다 새 프로세스에서 실행한 결과. 한 모듈이 깨져도 나머지를 채점한다. */
export async function resultsOf(cwd: string): Promise<Record<string, number | null>> {
  const script = `const results = {}; for (const path of ${JSON.stringify(MODULES.map(({ path }) => path))}) results[path] = await import(process.cwd() + "/" + path).then((module) => module.result, () => null); console.log("\\nRESULTS" + JSON.stringify(results));`;
  const child = Bun.spawn([process.execPath, "-e", script], { cwd, stdout: "pipe", stderr: "ignore" });
  const output = await new Response(child.stdout).text();
  return JSON.parse(output.split("RESULTS").at(-1) || "{}");
}

/** 함수 자체를 요청대로 바꾸었는지 확인한다. */
export async function callRound(cwd: string, args: string): Promise<string> {
  const child = Bun.spawn([process.execPath, "-e", `const { round } = await import(process.cwd() + "/src/pricing/round.ts"); console.log(round(${args}), round.length)`], { cwd, stdout: "pipe", stderr: "ignore" });
  return (await new Response(child.stdout).text()).trim();
}
