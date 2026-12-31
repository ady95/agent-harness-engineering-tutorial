import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { astTools } from "../src/ast-tools.ts";
import { applyTextEdits, CodeIntel, locate } from "../src/code-intel.ts";
import { createCodeTools, withDiagnostics } from "../src/code-tools.ts";
import { ToolRuntime } from "../src/tool-runtime.ts";
import { codingTools } from "../src/tools.ts";

const packages = join(import.meta.dir, "../node_modules");
const installed = await Bun.file(join(packages, "typescript/package.json")).exists();
const code = test.skipIf(!installed);

let cwd: string;
let intel: CodeIntel;
let tools: ToolRuntime;
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "mini-"));
  const write = (path: string, text: string) => Bun.write(join(cwd, path), text);
  await write("tsconfig.json", JSON.stringify({ compilerOptions: { strict: true, module: "preserve", noEmit: true, allowImportingTsExtensions: true, types: [] }, include: ["src"] }));
  await write("src/fee.ts", "/** 배송비 */ export function fee(amount: number) {\n  return amount > 100 ? 0 : 5;\n}\n");
  await write("src/index.ts", 'export { fee } from "./fee.ts";\n');
  await write("src/alias.ts", 'import { fee as shipping } from "./index.ts";\nexport const total = (a: number) => a + shipping(a); // fee\n');
  await write("src/other.ts", "const fee = (amount: number) => amount;\nexport const other = fee(1);\n");
  if (installed) await symlink(packages, join(cwd, "node_modules"), "junction");
  intel = new CodeIntel(cwd);
  tools = new ToolRuntime(withDiagnostics([...codingTools, ...createCodeTools(intel), ...astTools], intel), { cwd });
});
afterEach(async () => {
  intel.dispose();
  await rm(join(cwd, "node_modules"), { force: true, recursive: false }).catch(() => {});
  await rm(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});
const call = async (name: string, args: object) => (await tools.run({ type: "tool_call", id: "c", name, arguments: JSON.stringify(args) }, new AbortController().signal)).text;
const read = (path: string) => Bun.file(join(cwd, path)).text();
const at = { path: "src/fee.ts", line: 1, symbol: "fee" };

test("이름의 자리를 찾고, 다른 이름의 일부는 고르지 않는다", () => {
  expect(locate("const feeRate = fee;", 1, "fee")).toEqual({ line: 0, character: 16 });
  expect(() => locate("const a = 1;", 1, "fee")).toThrow("1줄에 fee이(가) 없습니다");
});

test("여러 수정을 뒤에서부터 적용한다", () => {
  const range = (line: number, start: number, end: number) => ({ start: { line, character: start }, end: { line, character: end } });
  expect(applyTextEdits("ab\ncd", [{ range: range(0, 0, 1), newText: "XYZ" }, { range: range(1, 1, 2), newText: "" }])).toBe("XYZb\nc");
});

code("다른 이름으로 가져온 곳은 찾고, 이름만 같은 것은 뺀다", async () => {
  const text = await call("code_info", { want: "references", ...at });
  expect(text).toContain("src/alias.ts\n  1: import { fee as shipping }");
  expect(text).toContain("  2: export const total");
  expect(text).not.toContain("other.ts");
  expect(await call("code_info", { want: "type", ...at })).toContain("fee(amount: number): 0 | 5");
  expect(await call("code_info", { want: "definition", path: "src/alias.ts", line: 2, symbol: "shipping" })).toContain("src/fee.ts\n  1:");
});

code("이름을 바꾸면 쓰인 곳만 함께 바뀐다", async () => {
  expect(await call("rename_symbol", { ...at, new_name: "shippingFee" })).toContain("src/index.ts");
  expect(await read("src/alias.ts")).toBe('import { shippingFee as shipping } from "./index.ts";\nexport const total = (a: number) => a + shipping(a); // fee\n');
  expect(await read("src/other.ts")).toContain("const fee =");
  expect(await call("rename_symbol", { path: "src/fee.ts", line: 1, symbol: "shippingFee", new_name: "a b" })).toContain("이름으로 쓸 수 없습니다");
});

code("다른 파일에 생긴 오류를 알리고, 고치면 사라졌다고 알린다", async () => {
  await Bun.write(join(cwd, "src/old.ts"), 'export const old: number = "원래 있던 오류";\n');
  const change = (path: string, old_text: string, new_text: string) => call("edit_file", { path, edits: [{ old_text, new_text, replace_all: false }] });
  const broken = await change("src/fee.ts", "amount: number", "amount: number, city: string");
  expect(broken).toContain("[진단: 작업을 시작한 뒤에 생긴 오류 1개]\n- src/alias.ts:2 Expected 2 arguments");
  expect(broken).not.toContain("old.ts");
  expect(await change("src/alias.ts", "shipping(a)", 'shipping(a, "서울")')).toContain("이제 새 오류가 없습니다");
});

code("명령이나 사람이 바꾼 파일도 알아챈다", async () => {
  expect(await intel.problems()).toEqual([]);
  await Bun.write(join(cwd, "src/new.ts"), 'import { fee } from "./fee.ts";\nexport const x = fee("글");\n');
  expect(await intel.problems()).toMatchObject([{ path: "src/new.ts", line: 2 }]);
  await rm(join(cwd, "src/new.ts"));
  expect(await intel.problems()).toEqual([]);
});

test("언어 서버가 없으면 이유를 알려 준다", async () => {
  await rm(join(cwd, "node_modules"), { force: true, recursive: false }).catch(() => {});
  await mkdir(join(cwd, "node_modules"));
  expect(await call("code_info", { want: "references", ...at })).toContain("typescript");
  await rm(join(cwd, "node_modules"), { recursive: true });
});

code("코드의 모양으로 찾고, 겹친 호출까지 바꾼다", async () => {
  await Bun.write(join(cwd, "src/calls.ts"), '// 한글 설명 calc(1, 2)\nexport const text = "calc(1, 2)";\nexport const a = calc(calc(1, 2), g(3, 4));\nobj.calc(5, 6);\nfunction calc(x: number, y: number) { return x - y; }\n');
  expect(await call("search_code", { pattern: "calc($A, $B)", path: "" })).toContain("[모두 2곳]");
  expect(await call("rewrite_code", { pattern: "calc($A, $B)", rewrite: "calc($B, $A)", path: "src" })).toContain("src/calls.ts: 3, 3줄");
  expect(await read("src/calls.ts")).toContain('"calc(1, 2)";\nexport const a = calc(g(3, 4), calc(2, 1));\nobj.calc(5, 6);');
  expect(await call("rewrite_code", { pattern: "calc($A, $B)", rewrite: "calc($C)", path: "src" })).toContain("$C이(가) 찾을 모양에 없습니다");
});
