import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { relocate, tagOf } from "../src/hashline.ts";
import { applyLineEdits } from "../src/line-edit.ts";
import { lineHash } from "../src/line-hash.ts";
import { ToolRuntime } from "../src/tool-runtime.ts";
import { EDIT_MODES, type EditMode } from "../src/tools.ts";

let cwd: string;
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), "mini-")); });
afterEach(() => rm(cwd, { recursive: true, force: true }));

const put = (text: string) => Bun.write(join(cwd, "a.ts"), text);
const get = () => Bun.file(join(cwd, "a.ts")).text();
const letters = "a\nb\nc\nd\ne\nf\ng\nh\n";

/** 한 에이전트가 쓰는 도구. 읽은 기록이 이어진다. */
function open(mode: EditMode) {
  const runtime = new ToolRuntime(EDIT_MODES[mode](), { cwd });
  const run = (name: string, args: object) => runtime.run({ type: "tool_call", id: "c", name, arguments: JSON.stringify(args) }, new AbortController().signal);
  return {
    read: (start = 1, count = 100) => run("read_file", { path: "a.ts", start_line: start, line_count: count }),
    edit: (tag: string, ...edits: [op: string, start: number | string, end: number | string, text: string][]) =>
      run("edit_lines", { path: "a.ts", ...(mode === "hashline" ? { tag } : {}), edits: edits.map(([op, start, end, new_text]) => ({ op, start, end, new_text })) }),
  };
}

test("줄 번호는 모두 고치기 전을 기준으로 하고, 결과의 바뀐 자리를 알려 준다", () => {
  const { text, ranges } = applyLineEdits(letters, [
    { op: "replace", start: 5, end: 6, text: "E" },
    { op: "insert_after", start: 0, end: 0, text: "top\n" },
    { op: "replace", start: 2, end: 2, text: "" },
    { op: "insert_after", start: 2, end: 2, text: "\n" },
  ]);
  expect(text).toBe("top\na\n\nc\nd\nE\ng\nh\n");
  expect(ranges).toEqual([[1, 1], [3, 2], [3, 3], [6, 6]]);
});

test("겹치거나 없는 줄은 거절하고, 끝 줄바꿈이 없던 파일은 그대로 둔다", () => {
  expect(() => applyLineEdits(letters, [{ op: "replace", start: 1, end: 3, text: "x" }, { op: "insert_after", start: 2, end: 2, text: "y" }])).toThrow("겹칩니다");
  expect(() => applyLineEdits(letters, [{ op: "replace", start: 8, end: 9, text: "x" }])).toThrow("8줄까지 있습니다");
  expect(() => applyLineEdits(letters, [{ op: "replace", start: 1, end: 1, text: "a" }])).toThrow("바뀌는 것이 없습니다");
  expect(applyLineEdits("a\nb", [{ op: "replace", start: 2, end: 2, text: "B\n" }]).text).toBe("a\nB");
});

test("태그가 맞으면 고치고, 새 태그로 이어서 고칠 수 있다", async () => {
  await put(letters);
  const { read, edit } = open("hashline");
  expect((await read()).text).toStartWith(`[a.ts#${tagOf(letters)}]\n1:a\n2:b\n`);
  const first = await edit(tagOf(letters), ["insert_after", 1, 1, "x"]);
  expect(first.text).toContain(`[a.ts#${tagOf("a\nx\nb\nc\nd\ne\nf\ng\nh\n")}]\n1:a\n2:x\n3:b\n4:c`);
  const tag = first.text.match(/#([0-9A-F]{4})\]/)![1]!;
  expect((await edit(tag, ["replace", 3, 3, "B"])).failed).toBe(false);
  expect(await get()).toBe("a\nx\nB\nc\nd\ne\nf\ng\nh\n");
});

test("읽은 뒤에 파일이 바뀌면 고치지 않고 옮겨 간 자리와 새 태그를 알려 준다", async () => {
  await put(letters);
  const { read, edit } = open("hashline");
  await read();
  const changed = `// 새 줄\n${letters.replace("g", "G")}`;
  await put(changed);
  const { text, failed } = await edit(tagOf(letters), ["replace", 3, 4, "x"], ["replace", 7, 7, "y"]);
  expect(failed).toBe(true);
  expect(text).toContain("3~4줄: 지금은 4~5줄입니다.");
  expect(text).toContain("7줄: 내용이 바뀌었거나 없어졌습니다.");
  expect(text).toContain(`[a.ts#${tagOf(changed)}]`);
  expect(await get()).toBe(changed);
  expect((await edit(tagOf(changed), ["replace", 4, 5, "x"])).failed).toBe(false);
});

test("읽지 않은 줄과 모르는 태그는 거절한다", async () => {
  await put(letters);
  const { read, edit } = open("hashline");
  await read(1, 2);
  expect((await edit("0000", ["replace", 1, 1, "x"])).text).toContain("받은 태그가 아닙니다");
  const { text } = await edit(tagOf(letters), ["replace", 7, 7, "x"]);
  expect(text).toContain("아직 읽지 않은 줄을 고치려고 했습니다(7줄)");
  expect(text).toContain("7:g");
  expect((await edit(tagOf(letters), ["replace", 7, 7, "x"])).failed).toBe(false);
});

test("똑같이 생긴 다른 곳을 옮겨 간 자리로 착각하지 않는다", () => {
  const before = ["f1", "x", "f2", "x", "end"];
  expect(relocate(before, ["f0", ...before], 4, 4)).toBe(5);
  // f2와 그 아래의 x를 지우면 남은 x는 f1의 것이다.
  expect(relocate(before, ["f1", "x", "end"], 4, 4)).toBeUndefined();
});

test("줄 번호 방식은 조용히 엉뚱한 줄을 고치고, 줄별 해시는 내용이 다르면 거절한다", async () => {
  const shifted = `// 새 줄\n${letters}`;
  await put(shifted);
  await open("line-number").edit("", ["replace", "3", "3", "x"]);
  expect(await get()).toBe("// 새 줄\na\nx\nc\nd\ne\nf\ng\nh\n");
  await put(shifted);
  const { text } = await open("line-hash").edit("", ["replace", `3#${lineHash("c")}`, `3#${lineHash("c")}`, "x"]);
  expect(text).toContain("내용이 바뀐 줄이 있어 수정하지 않았습니다(3줄)");
  expect(await get()).toBe(shifted);
});

test("줄별 해시는 옮겨 온 줄이 똑같이 생겼으면 알아채지 못한다", async () => {
  await put("f0\nx\nf1\nx\nf2\nx\n");
  const anchor = `4#${lineHash("x")}`; // 옮기기 전에는 f2의 x였다.
  expect((await open("line-hash").edit("", ["replace", anchor, anchor, "y"])).failed).toBe(false);
  expect(await get()).toBe("f0\nx\nf1\ny\nf2\nx\n");
});

test("Windows 줄바꿈과 BOM을 지킨다", async () => {
  await put("\uFEFFa\r\nb\r\n");
  const { read, edit } = open("hashline");
  const tag = (await read()).text.match(/#([0-9A-F]{4})\]/)![1]!;
  await edit(tag, ["replace", 2, 2, "B\nC"]);
  expect(new TextDecoder("utf-8", { ignoreBOM: true }).decode(await Bun.file(join(cwd, "a.ts")).arrayBuffer())).toBe("\uFEFFa\r\nB\r\nC\r\n");
});
