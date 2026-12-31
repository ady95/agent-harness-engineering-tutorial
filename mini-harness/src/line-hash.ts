import { applyLineEdits, around, excerpt, lineEditSchema, numbered, splitLines, type LineEdit } from "./line-edit.ts";
import { createReadFile } from "./read-file.ts";
import { openText, saveText } from "./text-file.ts";
import type { Tool } from "./tool-runtime.ts";

/** 줄의 내용으로 만든 두 자리 표식 */
export const lineHash = (line: string): string => (Bun.hash.xxHash32(line) & 0xff).toString(16).padStart(2, "0");
const label = (line: string) => `#${lineHash(line)}`;

/**
 * 비교하려고 만든 두 방식. hashed가 참이면 줄마다 해시를 붙여 그 줄의 내용을 확인하고, 거짓이면 줄 번호를 그대로 믿는다.
 * 파일의 모습을 기억하지 않는다.
 */
export function createLineTools(hashed: boolean): Tool[] {
  const mark = hashed ? label : undefined;
  const example = hashed ? "번호와 해시를 함께 쓴다. 예: 15#d8" : "줄 번호. 예: 15";
  const edit: Tool = {
    name: "edit_lines",
    description: `read_file로 읽은 줄 ${hashed ? "번호와 해시" : "번호"}로 파일을 고친다. 떨어진 곳은 edits에 나누어 넣고, 줄 번호는 모두 고치기 전의 번호로 쓴다. 고친 뒤의 수정에는 결과에 나온 새 번호를 쓴다.`,
    parameters: lineEditSchema({ type: "string", description: `첫 줄. ${example}. 파일의 맨 앞에 끼워 넣을 때만 0` }),
    tier: "write",
    async execute({ path, edits: requested }: { path: string; edits: { op: LineEdit["op"]; start: string; end: string; new_text: string }[] }, { cwd }) {
      const file = await openText(cwd, path);
      if (!file.exists) throw new Error(`${path} 파일이 없습니다. 새 파일은 write_file로 만드세요.`);
      const lines = splitLines(file.text);
      const wrong: number[] = [];
      const parse = (anchor: string): number => {
        const [, number, hash] = anchor.match(hashed ? /^(\d+)(?:#([0-9a-f]{2}))?$/ : /^(\d+)$/) ?? [];
        if (!number || (hashed && !hash && number !== "0")) throw new Error(`${anchor}은(는) 올바른 줄이 아닙니다. ${example}. 파일은 바꾸지 않았습니다.`);
        if (hash && (lines[Number(number) - 1] === undefined || lineHash(lines[Number(number) - 1]!) !== hash)) wrong.push(Number(number));
        return Number(number);
      };
      const edits = requested.map(({ op, start, end, new_text }): LineEdit => {
        const first = parse(start);
        return { op, start: first, end: op === "replace" ? parse(end) : first, text: new_text };
      });
      if (wrong.length > 0) {
        const shown = around(wrong.map((line) => [Math.min(line, lines.length), Math.min(line, lines.length)]), lines.length, 5);
        throw new Error(`읽은 뒤에 내용이 바뀐 줄이 있어 수정하지 않았습니다(${[...new Set(wrong)].join(", ")}줄). 지금 내용은 다음과 같습니다. 고치려던 곳이 보이지 않으면 다시 읽으세요.\n${excerpt(lines, shown, mark)}`);
      }
      const { text, ranges } = applyLineEdits(file.text, edits);
      await saveText(file, text);
      const after = splitLines(text);
      return `${path}에서 ${edits.length}곳을 고쳤습니다. 바뀐 곳의 지금 모습입니다.\n${excerpt(after, around(ranges, after.length), mark)}`;
    },
  };
  return [createReadFile(({ lines, first }) => numbered(lines, first, mark)), edit];
}
