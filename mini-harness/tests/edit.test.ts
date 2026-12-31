import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolRuntime } from "../src/tool-runtime.ts";
import { applyPatch } from "../src/patch.ts";
import { EDIT_MODES } from "../src/tools.ts";

let cwd: string;
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), "mini-")); });
afterEach(() => rm(cwd, { recursive: true, force: true }));

const put = (path: string, text: string) => Bun.write(join(cwd, path), text);
const get = async (path: string) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(await Bun.file(join(cwd, path)).arrayBuffer());
const run = async (name: string, args: object) =>
  new ToolRuntime([...EDIT_MODES.replace(), applyPatch], { cwd }).run({ type: "tool_call", id: "c", name, arguments: JSON.stringify(args) }, new AbortController().signal);
const edit = (path: string, ...edits: [string, string, boolean?][]) =>
  run("edit_file", { path, edits: edits.map(([old_text, new_text, replace_all = false]) => ({ old_text, new_text, replace_all })) });
const patch = (text: string) => run("apply_patch", { patch: text });

test("한 곳만 있는 글을 바꾸고, 특수문자도 글자 그대로 넣는다", async () => {
  await put("a.ts", "const a = 1;\nconst b = 2;\n");
  expect((await edit("a.ts", ["b = 2", "b = '$& $1'"])).failed).toBe(false);
  expect(await get("a.ts")).toBe("const a = 1;\nconst b = '$& $1';\n");
});

test("여러 곳에 있으면 바꾸지 않고 줄 번호를 알린다. replace_all이면 모두 바꾼다", async () => {
  await put("a.ts", "x\ny\nx\n");
  const { text, failed } = await edit("a.ts", ["x", "z"]);
  expect(failed).toBe(true);
  expect(text).toContain("2곳에 있어 어디를 바꿀지 알 수 없습니다(1, 3줄)");
  await edit("a.ts", ["x", "z", true]);
  expect(await get("a.ts")).toBe("z\ny\nz\n");
});

test("수정 가운데 하나라도 실패하면 파일을 바꾸지 않는다", async () => {
  await put("a.ts", "one\ntwo\n");
  const { text } = await edit("a.ts", ["one", "1"], ["three", "3"]);
  expect(text).toContain("2번째 수정");
  expect(await get("a.ts")).toBe("one\ntwo\n");
});

test("줄바꿈 형식과 BOM을 지킨다", async () => {
  await put("a.ts", "\uFEFFone\r\ntwo\r\nthree\r\n");
  await edit("a.ts", ["one\ntwo", "1\n2"]);
  expect(await get("a.ts")).toBe("\uFEFF1\r\n2\r\nthree\r\n");
  await patch("--- a/a.ts\n+++ b/a.ts\n@@\n 2\n-three\n+3\n");
  expect(await get("a.ts")).toBe("\uFEFF1\r\n2\r\n3\r\n");
  await run("write_file", { path: "a.ts", content: "new\n" });
  expect(await get("a.ts")).toBe("\uFEFFnew\r\n");
});

test("줄 끝의 공백 차이는 받아들이고, 들여쓰기 차이는 실제 내용을 보여 준다", async () => {
  await put("a.ts", "if (a) {  \n\treturn 1;\n}\nend\n");
  expect((await edit("a.ts", ["if (a) {\n\treturn 1;", "if (b) {\n\treturn 2;"])).failed).toBe(false);
  expect(await get("a.ts")).toBe("if (b) {\n\treturn 2;\n}\nend\n");
  const { text } = await edit("a.ts", ["if (b) {\n    return 2;", "x"]);
  expect(text).toContain("들여쓰기만 다른 곳이 있습니다. 1줄부터의 실제 내용:\nif (b) {\n\treturn 2;");
});

test("못 찾으면 가장 비슷한 곳을, 없으면 다시 읽으라고 알린다", async () => {
  await put("a.ts", "const fee = 3000;\nconst limit = 10;\n");
  expect((await edit("a.ts", ["const fee = 2500;", "x"])).text).toContain("1줄부터의 실제 내용:\nconst fee = 3000;");
  expect((await edit("a.ts", ["전혀 없는 글", "x"])).text).toContain("비슷한 곳도 없습니다");
});

test("틀린 줄 번호와 빠진 공백이 있어도 패치를 적용한다", async () => {
  await put("a.ts", "a\n\nb\nc\nd\n");
  expect((await patch("--- a/a.ts\n+++ b/a.ts\n@@ -90,9 +90,2 @@\n a\n\n-b\n+B\n c\n@@\n-d\n+D\n")).failed).toBe(false);
  expect(await get("a.ts")).toBe("a\n\nB\nc\nD\n");
});

test("패치할 곳이 여럿이면 줄 번호가 정확할 때만 적용한다", async () => {
  await put("a.ts", "x\ny\nx\ny\n");
  expect((await patch("--- a/a.ts\n+++ b/a.ts\n@@\n-x\n+z\n y\n")).text).toContain("일치하는 곳이 2곳입니다(1, 3줄)");
  expect((await patch("--- a/a.ts\n+++ b/a.ts\n@@ -2,2 +2,2 @@\n-x\n+z\n y\n")).failed).toBe(true);
  await patch("--- a/a.ts\n+++ b/a.ts\n@@ -3,2 +3,2 @@\n-x\n+z\n y\n");
  expect(await get("a.ts")).toBe("x\ny\nz\ny\n");
});

test("여러 파일의 패치는 모두 적용하거나 하나도 적용하지 않는다", async () => {
  await put("a.ts", "a\n");
  await put("b.ts", "b\n");
  const good = "--- a/a.ts\n+++ b/a.ts\n@@\n-a\n+A\n";
  const { text } = await patch(`${good}--- a/b.ts\n+++ b/b.ts\n@@\n-없음\n+B\n`);
  expect(text).toContain("[b.ts] 1번째 묶음");
  expect(text).toContain("아무 파일도 바꾸지 않았습니다");
  expect(await get("a.ts")).toBe("a\n");
  await patch(`${good}--- /dev/null\n+++ b/new/c.ts\n@@ -0,0 +1 @@\n+c\n--- a/b.ts\n+++ /dev/null\n@@\n-b\n`);
  expect([await get("a.ts"), await get("new/c.ts"), await Bun.file(join(cwd, "b.ts")).exists()]).toEqual(["A\n", "c\n", false]);
});

test("형식이 틀린 패치는 어느 줄이 문제인지 알린다", async () => {
  await put("a.ts", "a\n");
  expect((await patch("@@\n-a\n+b\n")).text).toContain("먼저 어느 파일인지");
  expect((await patch("--- a/a.ts\n+++ b/a.ts\n@@\n-a\n+b\n*** 끝\n")).text).toContain("패치 6줄");
  expect((await patch("--- a/a.ts\n+++ b/a.ts\n@@\n+b\n")).text).toContain("넣을 자리를 알 수 없습니다");
  expect((await patch("--- /dev/null\n+++ b/a.ts\n@@\n+b\n")).text).toContain("이미 있는 파일입니다");
});

test("바뀌지 않는 줄은 파일에 있던 그대로 남긴다", async () => {
  await put("a.ts", "a  \nb\n");
  await patch("--- a/a.ts\n+++ b/a.ts\n@@\n a\n-b\n+B\n");
  expect(await get("a.ts")).toBe("a  \nB\n");
});
