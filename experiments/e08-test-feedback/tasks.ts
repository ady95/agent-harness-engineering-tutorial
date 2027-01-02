import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as feeData from "./fee/data.ts";
import * as formula from "./formula/cases.ts";
import { LEDGER, MONTHS, SMALL } from "./ledger/data.ts";
import * as schedule from "./schedule/cases.ts";

type Bug = { name: string; from: string; to: string };
type Item = { name: string; /** 테스트의 본문 */ code: string; run: (subject: any) => boolean };
export type Subject = { file: string; /** 테스트 파일의 머리 */ head: string; /** 함께 둘 자료 */ data?: Record<string, string>; rules: string; solution: string; stub: string; shown: Item[]; hidden: Item[]; /** 고치기 과제에 심는다. 앞의 넷은 보이는 테스트가 잡고, 뒤의 넷은 채점용 테스트만 잡는다. */ bugs: Bug[]; what: string };

export type SubjectName = "formula" | "schedule" | "ledger" | "fee";

const text = (path: string) => Bun.file(join(import.meta.dir, path)).text();
const json = (value: unknown) => JSON.stringify(value);

const cell = ([name, cells, expected]: (typeof formula.SHOWN)[number]): Item => ({
  name, code: `expect(evaluate(${json(cells)}, "Z1")).toBe(${json(expected)})`, run: ({ evaluate }) => Object.is(evaluate(cells, "Z1"), expected),
});
const time = ([name, rule, after, expected]: (typeof schedule.SHOWN)[number]): Item => {
  const wrong = expected !== null && typeof expected === "object" ? expected.error : undefined;
  return {
    name, code: wrong ? `expect(() => next(${json(rule)}, ${json(after)})).toThrow(${json(wrong)})` : `expect(next(${json(rule)}, ${json(after)})).toBe(${json(expected)})`,
    run: ({ next }) => {
      try { return next(rule, after) === expected; } catch (error) { return wrong !== undefined && error instanceof Error && error.message.includes(wrong); }
    },
  };
};

const FEE_HEAD = `import { fee, type Order } from "../src/fee.ts";

const [, ...lines] = (await Bun.file(new URL("../data/records.csv", import.meta.url)).text()).trim().split("\\n");
const records = lines.map((line) => {
  const [weight, distance, grade, day, value, paid] = line.split(",");
  return { order: { weight: Number(weight), distance: Number(distance), grade, day, value: Number(value) } as Order, paid: Number(paid) };
});

/** 기록과 다른 것이 있으면 몇 개인지와 처음 다섯 개를 알린다. */
function same(grade: string) {
  const mine = records.filter(({ order }) => order.grade === grade);
  const wrong = mine.filter(({ order, paid }) => fee(order) !== paid);
  const shown = wrong.slice(0, 5).map(({ order, paid }) => \`\${JSON.stringify(order)} 기록 \${paid}, 계산 \${fee(order)}\`);
  if (wrong.length > 0) throw new Error(\`\${mine.length}건 가운데 \${wrong.length}건이 다릅니다.\\n\${shown.join("\\n")}\`);
}`;

export const SUBJECTS: Record<SubjectName, Subject> = {
  formula: {
    what: "표 계산의 수식", file: "src/formula.ts", head: 'import { evaluate } from "../src/formula.ts";', rules: await text("formula/rules.md"), solution: await text("formula/solution.ts"),
    stub: 'export type Value = number | string | boolean;\n\nexport function evaluate(cells: Record<string, string>, name: string): Value {\n  throw new Error("아직 만들지 않았습니다.");\n}\n',
    shown: formula.SHOWN.map(cell), hidden: formula.HIDDEN.map(cell),
    bugs: [
      { name: "거듭제곱을 오른쪽부터", from: 'left, right: binary(level + 1) };\n    return left;', to: 'left, right: binary(level === 4 ? level : level + 1) };\n    return left;' },
      { name: "반올림이 음수에서 틀림", from: "return Math.sign(value) * shift(Math.round(shift(Math.abs(value), digits)), -digits) || 0;", to: "return shift(Math.round(shift(value, digits)), -digits) || 0;" },
      { name: "글 비교가 대소문자를 가림", from: "[a.toLowerCase(), (b as string).toLowerCase()]", to: "[a, b as string]" },
      { name: "빈 평균이 0", from: 'values.length === 0 ? fail("#DIV/0!") : finite(', to: "values.length === 0 ? 0 : finite(" },
      { name: "퍼센트를 한 번만", from: 'while (isOp("%"))', to: 'if (isOp("%"))' },
      { name: "두 글자 열의 이름", from: "Math.floor((column - 1) / 26)", to: "Math.floor(column / 26)" },
      { name: "거꾸로 적은 범위", from: "const [top, bottom] = [rowOf(from), rowOf(to)].sort((a, b) => a - b) as [number, number];", to: "const [top, bottom] = [rowOf(from), rowOf(to)];" },
      { name: "빈 칸의 비교", from: 'typeof other === "string" ? "" : typeof other === "boolean" ? false : 0', to: 'typeof other === "string" ? "" : 0' },
    ],
  },
  schedule: {
    what: "예약 시각의 계산", file: "src/schedule.ts", head: 'import { next } from "../src/schedule.ts";', rules: await text("schedule/rules.md"), solution: await text("schedule/solution.ts"),
    stub: 'export function next(rule: string, after: string): string | null {\n  throw new Error("아직 만들지 않았습니다.");\n}\n',
    shown: schedule.SHOWN.map(time), hidden: schedule.HIDDEN.map(time),
    bugs: [
      { name: "같은 시각을 돌려줌", from: "if (found > after)", to: "if (found >= after)" },
      { name: "시작 값과 간격", from: "length = step === undefined ? 1 : Math.max(top - from + 1, 1);", to: "length = 1;" },
      { name: "일과 요일은 언제나 둘 다", from: "date.star || weekday.star ? byDate && byWeekday : byDate || byWeekday", to: "byDate && byWeekday" },
      { name: "마지막 요일이 한 주 이름", from: "day.day + 7 > day.last", to: "day.day + 7 >= day.last" },
      { name: "첫날이 토요일일 때의 평일", from: "return date > 1 ? date - 1 : date + 2;", to: "return date - 1;" },
      { name: "별표로 시작하는 것을 놓침", from: 'star: text.startsWith("*")', to: 'star: text === "*"' },
      { name: "빈 값을 받아들임", from: 'for (const part of text.split(",")) {', to: 'for (const part of text.split(",").filter(Boolean)) {' },
      { name: "없는 날의 평일", from: "return (day) => date <= day.last && day.day === nearest(day, date);", to: "return (day) => day.day === nearest(day, Math.min(date, day.last));" },
    ],
  },
  ledger: {
    what: "장부의 달마다 합계를 구하는 함수", file: "src/ledger.ts", rules: await text("ledger/rules.md"), solution: await text("ledger/solution.ts"), data: { "data/ledger.csv": LEDGER },
    head: 'import { totals } from "../src/ledger.ts";\n\nconst text = await Bun.file(new URL("../data/ledger.csv", import.meta.url)).text();',
    stub: 'export function totals(text: string): Record<string, number> {\n  throw new Error("아직 만들지 않았습니다.");\n}\n',
    shown: MONTHS.map(([month, sum]) => ({ name: `${month}의 합계`, code: `expect(totals(text)[${json(month)}]).toBe(${sum})`, run: ({ totals }) => totals(LEDGER)[month] === sum })),
    hidden: SMALL.map(([name, text, expected]) => ({ name, code: "", run: ({ totals }) => Bun.deepEquals(totals(text), expected) })),
    bugs: [],
  },
  fee: {
    what: "배송비를 구하는 함수", file: "src/fee.ts", rules: await text("fee/rules.md"), solution: await text("fee/solution.ts"), data: { "data/records.csv": feeData.CSV },
    head: FEE_HEAD,
    stub: 'export type Order = { weight: number; distance: number; grade: "일반" | "단골" | "우수" | "제휴"; day: "월" | "화" | "수" | "목" | "금" | "토" | "일"; value: number };\n\nexport function fee(order: Order): number {\n  throw new Error("아직 만들지 않았습니다.");\n}\n',
    shown: feeData.GRADES.map((grade) => ({ name: `${grade} 등급의 기록과 같다`, code: `same(${json(grade)})`, run: ({ fee }) => feeData.RECORDS.every((record) => record.grade !== grade || fee(record) === record.fee) })),
    hidden: feeData.HIDDEN.map(([name, records]) => ({ name, code: "", run: ({ fee }) => records.every((record) => fee(record) === record.fee) })),
    bugs: [],
  },
};

export function withBugs(source: string, bugs: Bug[]): string {
  return bugs.reduce((code, { name, from, to }) => {
    if (code.split(from).length !== 2) throw new Error(`버그를 심을 곳이 하나가 아닙니다: ${name}`);
    return code.replace(from, () => to);
  }, source);
}

export type Task = { name: string; subject: SubjectName; kind: "만들기" | "고치기"; request: string };
/** 앞의 넷은 규칙이 글에 모두 있고, 뒤의 둘은 자료에 돌려 보아야 안다. */
export const TASKS: Task[] = [
  { name: "수식 만들기", subject: "formula", kind: "만들기", request: "표 계산의 수식을 src/formula.ts에 만들어 주세요. 지금은 빈 함수만 있습니다. 규칙은 docs/rules.md에 모두 적혀 있고, 빠짐없이 지켜야 합니다." },
  { name: "수식 고치기", subject: "formula", kind: "고치기", request: "src/formula.ts의 계산이 docs/rules.md의 규칙과 다르게 나오는 곳이 여러 군데 있습니다. 모두 찾아 규칙대로 고쳐 주세요." },
  { name: "예약 만들기", subject: "schedule", kind: "만들기", request: "예약 시각의 계산을 src/schedule.ts에 만들어 주세요. 지금은 빈 함수만 있습니다. 규칙은 docs/rules.md에 모두 적혀 있고, 빠짐없이 지켜야 합니다." },
  { name: "예약 고치기", subject: "schedule", kind: "고치기", request: "src/schedule.ts의 계산이 docs/rules.md의 규칙과 다르게 나오는 곳이 여러 군데 있습니다. 모두 찾아 규칙대로 고쳐 주세요." },
  { name: "장부 읽기", subject: "ledger", kind: "만들기", request: "장부의 달마다 합계를 구하는 함수를 src/ledger.ts에 만들어 주세요. 지금은 빈 함수만 있습니다. 규칙은 docs/rules.md에 있고, 실제 장부 data/ledger.csv를 바르게 읽어야 합니다." },
  { name: "옛 요금 옮기기", subject: "fee", kind: "만들기", request: "옛 프로그램의 배송비 계산을 src/fee.ts에 옮겨 주세요. 지금은 빈 함수만 있습니다. 아는 것은 docs/rules.md에 있고, 실제로 받은 기록 data/records.csv와 모두 같아야 합니다." },
];

export const testFile = ({ head, shown }: Subject): string => `import { expect, test } from "bun:test";\n${head}\n\n${shown.map(({ name, code }) => `test(${json(name)}, () => {\n  ${code};\n});`).join("\n")}\n`;

export async function createProject(cwd: string, { subject: name, kind }: Task): Promise<void> {
  const subject = SUBJECTS[name];
  const files: Record<string, string> = {
    "package.json": `${JSON.stringify({ name, private: true, type: "module", scripts: { test: "bun test" } }, null, 2)}\n`,
    "tsconfig.json": `${JSON.stringify({ compilerOptions: { target: "ESNext", module: "Preserve", moduleResolution: "bundler", allowImportingTsExtensions: true, noEmit: true, strict: true, types: [] }, include: ["src"] }, null, 2)}\n`,
    "docs/rules.md": subject.rules, ...subject.data,
    [subject.file]: kind === "만들기" ? subject.stub : withBugs(subject.solution, subject.bugs),
    [`tests/${name}.test.ts`]: testFile(subject),
  };
  for (const [path, content] of Object.entries(files)) await Bun.write(join(cwd, path), content);
}

/** 어떤 테스트에 실패하는지 이름을 돌려준다. 끝나지 않는 코드에 대비해 따로 띄운 프로세스에서 확인한다. */
export async function failuresOf(name: SubjectName, path: string): Promise<{ shown: string[]; hidden: string[]; error?: string }> {
  const { shown, hidden } = SUBJECTS[name];
  const child = Bun.spawn([process.execPath, import.meta.path, name, path], { stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
  const [out, error] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  clearTimeout(timer);
  const line = out.split("\n").find((line) => line.startsWith("@@"));
  return line ? JSON.parse(line.slice(2)) : { shown: shown.map(({ name }) => name), hidden: hidden.map(({ name }) => name), error: (error || "30초 안에 끝나지 않음").slice(-400) };
}

export async function failuresOfSource(name: SubjectName, source: string) {
  const folder = await mkdtemp(join(tmpdir(), "e08-case-"));
  try {
    await Bun.write(join(folder, "code.ts"), source);
    return await failuresOf(name, join(folder, "code.ts"));
  } finally { await rm(folder, { recursive: true, force: true }); }
}

if (import.meta.main) {
  const [name, path] = process.argv.slice(2) as [SubjectName, string];
  const code = await import(path);
  const failed = (items: Item[]) => items.filter(({ run }) => { try { return !run(code); } catch { return true; } }).map(({ name }) => name);
  console.log(`\n@@${JSON.stringify({ shown: failed(SUBJECTS[name].shown), hidden: failed(SUBJECTS[name].hidden) })}`);
}
