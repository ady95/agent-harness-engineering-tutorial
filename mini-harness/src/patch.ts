import { rm } from "node:fs/promises";
import { describeClosest, locate } from "./locate.ts";
import { strings } from "./schema.ts";
import { openText, saveText, type TextFile } from "./text-file.ts";
import type { Tool } from "./tool-runtime.ts";

type Line = { kind: " " | "-" | "+"; text: string };
export type Hunk = { line?: number; lines: Line[] };
export type FilePatch = { from?: string; to?: string; hunks: Hunk[] };

/** Unified Diff를 읽는다. 모델이 자주 틀리는 줄 수는 믿지 않고, 본문의 표시만 따른다. */
export function parsePatch(patch: string): FilePatch[] {
  const rows = patch.replaceAll("\r\n", "\n").replace(/\n+$/, "").split("\n");
  const files: FilePatch[] = [];
  let hunk: Hunk | undefined;
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index]!;
    if (row.startsWith("--- ") && rows[index + 1]?.startsWith("+++ ")) {
      files.push({ from: pathOf(row), to: pathOf(rows[++index]!), hunks: [] });
      hunk = undefined;
    } else if (row.startsWith("@@")) {
      if (files.length === 0) throw new Error(`패치 ${index + 1}줄: 먼저 어느 파일인지 적어야 합니다. "--- a/경로"와 "+++ b/경로"로 시작하세요.`);
      hunk = { line: Number(/^@@ -(\d+)/.exec(row)?.[1]) || undefined, lines: [] };
      files.at(-1)!.hunks.push(hunk);
    } else if (hunk) {
      if (row.startsWith("diff --git ")) hunk = undefined;
      else if (row === "") hunk.lines.push({ kind: " ", text: "" }); // 빈 줄의 앞 공백은 자주 빠진다.
      else if (/^[ +-]/.test(row)) hunk.lines.push({ kind: row[0] as Line["kind"], text: row.slice(1) });
      else if (!row.startsWith("\\")) throw new Error(`패치 ${index + 1}줄: 본문의 줄은 공백, +, - 가운데 하나로 시작해야 합니다. 받은 줄: ${row.slice(0, 80)}`);
    }
  }
  if (files.length === 0) throw new Error('패치에서 파일을 찾지 못했습니다. "--- a/경로", "+++ b/경로", "@@" 순서로 쓰세요.');
  return files;
}

const pathOf = (row: string) => {
  const path = row.slice(4).split("\t")[0]!.trim().replace(/^[ab]\//, "");
  return path === "/dev/null" ? undefined : path;
};

/** 모든 묶음의 자리를 원래 파일에서 먼저 찾고, 전부 찾았을 때만 고친 글을 돌려준다. */
export function applyHunks(text: string, hunks: Hunk[]): string {
  const lines = text.split("\n");
  const problems: string[] = [];
  const places = hunks.flatMap((hunk, index) => {
    const wanted = hunk.lines.filter(({ kind }) => kind !== "+").map(({ text }) => text);
    const fail = (message: string) => void problems.push(`${index + 1}번째 묶음: ${message}`);
    if (!hunk.lines.some(({ kind }) => kind !== " ")) return fail("+나 -로 시작하는 줄이 없습니다."), [];
    if (wanted.length === 0) return fail("넣을 자리를 알 수 없습니다. 앞뒤의 바뀌지 않는 줄을 함께 적으세요."), [];
    const { at } = locate(lines, wanted);
    // 같은 곳이 여럿이면 줄 번호가 정확히 가리킬 때만 받아들인다.
    const start = at.length > 1 ? at.find((position) => position + 1 === hunk.line) : at[0];
    if (start !== undefined) return [{ start, count: wanted.length, hunk }];
    if (at.length > 1) fail(`일치하는 곳이 ${at.length}곳입니다(${at.slice(0, 10).map((position) => position + 1).join(", ")}줄). 구별되는 앞뒤 줄을 더 넣으세요.`);
    else fail(`바꿀 곳을 찾을 수 없습니다. ${describeClosest(lines, wanted)}`);
    return [];
  });
  places.sort((a, b) => a.start - b.start);
  for (const [index, place] of places.entries())
    if (index > 0 && places[index - 1]!.start + places[index - 1]!.count > place.start) problems.push(`${place.start + 1}줄 근처에서 두 묶음이 겹칩니다. 하나로 합치세요.`);
  if (problems.length > 0) throw new Error(problems.join("\n"));

  for (const { start, count, hunk } of places.reverse()) {
    let at = start;
    // 바뀌지 않는 줄은 모델이 쓴 글이 아니라 파일에 있던 글을 남긴다.
    const next = hunk.lines.flatMap(({ kind, text }) => (kind === "+" ? [text] : kind === "-" ? (at++, []) : [lines[at++]!]));
    lines.splice(start, count, ...next);
  }
  return lines.join("\n");
}

type Change = { file: TextFile; text?: string };

export const applyPatch: Tool = {
  name: "apply_patch",
  description: `Unified Diff 형식의 패치로 파일을 고치고, 만들고, 지운다. 여러 파일을 한 번에 고칠 수 있고, 하나라도 실패하면 아무 파일도 바꾸지 않는다. 형식:
--- a/src/fee.ts
+++ b/src/fee.ts
@@
 바뀌지 않는 앞줄
-지울 줄
+넣을 줄
 바뀌지 않는 뒷줄
새 파일은 --- /dev/null, 지울 파일은 +++ /dev/null로 쓴다. 바뀌지 않는 줄은 파일의 들여쓰기까지 그대로 옮긴다.`,
  parameters: strings({ patch: "패치 전체" }),
  tier: "write",
  async execute({ patch }, { cwd }) {
    const problems: string[] = [];
    const changes: Change[] = [];
    for (const { from, to, hunks } of parsePatch(patch)) {
      const path = from ?? to;
      try {
        if (!path) throw new Error("고칠 파일의 경로가 없습니다.");
        if (from && to && from !== to) throw new Error("파일 이름은 바꿀 수 없습니다. 두 줄의 경로를 같게 쓰세요.");
        if (changes.some(({ file }) => file.path === path)) throw new Error("같은 파일이 두 번 나옵니다. 묶음을 한 파일 아래에 모으세요.");
        changes.push(await plan(await openText(cwd, path), from, to, hunks));
      } catch (error) {
        problems.push(`[${path}] ${(error as Error).message}`);
      }
    }
    if (problems.length > 0) throw new Error(`${problems.join("\n")}\n아무 파일도 바꾸지 않았습니다.`);
    await writeAll(changes);
    return changes.map(({ file, text }) => `${file.path}: ${text === undefined ? "지웠습니다." : file.exists ? "고쳤습니다." : "만들었습니다."}`).join("\n");
  },
};

async function plan(file: TextFile, from: string | undefined, to: string | undefined, hunks: Hunk[]): Promise<Change> {
  if (hunks.length === 0) throw new Error("@@로 시작하는 묶음이 없습니다.");
  if (!from) {
    if (file.exists) throw new Error("이미 있는 파일입니다. 고치려면 --- 줄에도 같은 경로를 쓰세요.");
    return { file, text: `${hunks.flatMap(({ lines }) => lines.filter(({ kind }) => kind === "+").map(({ text }) => text)).join("\n")}\n` };
  }
  if (!file.exists) throw new Error("파일이 없습니다. find_files로 경로를 확인하세요.");
  const text = applyHunks(file.text, hunks);
  if (to) return { file, text };
  if (text.trim()) throw new Error("파일을 지우려면 모든 줄을 -로 적어야 합니다. 적지 않은 줄이 남아 있습니다.");
  return { file };
}

/** 쓰는 도중에 실패하면 이미 바꾼 파일을 되돌린다. */
async function writeAll(changes: Change[]): Promise<void> {
  const done: TextFile[] = [];
  try {
    for (const { file, text } of changes) {
      done.push(file);
      await (text === undefined ? rm(file.target) : saveText(file, text));
    }
  } catch (error) {
    for (const file of done) await (file.exists ? Bun.write(file.target, file.raw) : rm(file.target, { force: true }));
    throw new Error(`파일을 쓰지 못해 모두 되돌렸습니다. ${(error as Error).message}`);
  }
}
