import type { ObjectSchema, Schema } from "./schema.ts";

/** 줄 번호로 자리를 정하는 수정. 번호는 모두 고치기 전의 파일을 기준으로 한다. */
export type LineEdit = { op: "replace" | "insert_after"; start: number; end: number; text: string };

export const splitLines = (text: string): string[] => {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
};

/** 새 내용의 줄들. 빈 문자열은 줄이 없다는 뜻이고, 빈 줄 하나는 "\n"이다. */
const newLines = (text: string): string[] => (text === "" ? [] : text.replaceAll("\r\n", "\n").replace(/\n$/, "").split("\n"));

/** 여러 수정을 한 번에 적용한다. ranges는 고친 뒤의 파일에서 바뀐 자리다. */
export function applyLineEdits(text: string, edits: LineEdit[]): { text: string; ranges: [start: number, end: number][] } {
  if (edits.length === 0) throw new Error("edits가 비어 있습니다.");
  const lines = splitLines(text);
  for (const { op, start, end } of edits) {
    if (op === "insert_after" ? start < 0 || start > lines.length : start < 1 || end > lines.length)
      throw new Error(`${start}~${end}줄은 없습니다. 파일은 ${lines.length}줄까지 있습니다.`);
    if (op === "replace" && start > end) throw new Error(`시작 줄(${start})이 끝 줄(${end})보다 뒤에 있습니다.`);
  }
  // 끼워 넣기는 start줄과 다음 줄의 사이, 바꾸기는 start줄부터 end줄까지를 차지한다.
  const spans = edits
    .map((edit) => ({ from: edit.op === "replace" ? edit.start - 1 : edit.start, to: edit.op === "replace" ? edit.end : edit.start, added: newLines(edit.text) }))
    .sort((a, b) => a.from - b.from || a.to - b.to);
  for (const [index, span] of spans.entries()) {
    const previous = spans[index - 1];
    if (previous && previous.to > span.from) throw new Error(`수정하는 범위가 겹칩니다(${previous.to}줄). 겹치는 수정은 하나로 합치세요.`);
  }
  const result: string[] = [];
  const ranges: [number, number][] = [];
  let at = 0;
  for (const { from, to, added } of spans) {
    result.push(...lines.slice(at, from));
    ranges.push([result.length + 1, result.length + added.length]);
    result.push(...added);
    at = to;
  }
  result.push(...lines.slice(at));
  const next = result.join("\n") + (result.length > 0 && (text === "" || text.endsWith("\n")) ? "\n" : "");
  if (next === text) throw new Error("고친 내용이 지금 파일과 같아 바뀌는 것이 없습니다.");
  return { text: next, ranges };
}

/** 줄 번호를 붙여 보여 준다. label은 번호와 내용 사이에 넣을 표식이다. */
export const numbered = (lines: string[], first: number, label = (_line: string) => ""): string =>
  lines.map((line, index) => `${first + index}${label(line)}:${line}`).join("\n");

/** 여러 자리의 둘레를 겹치지 않게 모은 줄 번호 */
export function around(ranges: [start: number, end: number][], count: number, context = 2): number[] {
  const shown = new Set<number>();
  for (const [start, end] of ranges)
    for (let line = Math.max(1, start - context); line <= Math.min(count, Math.max(start, end) + context); line++) shown.add(line);
  return [...shown].sort((a, b) => a - b);
}

/** 떨어진 줄 사이에는 …를 넣는다. */
export const excerpt = (lines: string[], shown: number[], label?: (line: string) => string): string =>
  shown.map((line, index) => `${index > 0 && shown[index - 1] !== line - 1 ? "…\n" : ""}${numbered([lines[line - 1]!], line, label)}`).join("\n");

/** 줄을 고치는 도구들의 입력 형식. 자리를 가리키는 방법만 다르다. */
export function lineEditSchema(anchor: Schema, top: Record<string, Schema> = {}): ObjectSchema {
  return {
    type: "object",
    properties: {
      path: { type: "string", description: "작업 폴더 기준 파일 경로" },
      ...top,
      edits: {
        type: "array",
        items: {
          type: "object",
          properties: {
            op: { type: "string", enum: ["replace", "insert_after"], description: "replace는 start부터 end까지를 new_text로 바꾸고, insert_after는 start 다음에 new_text를 끼워 넣는다." },
            start: anchor,
            end: { ...anchor, description: "마지막 줄. 그 줄도 포함한다. insert_after이면 start와 같게 쓴다." },
            new_text: { type: "string", description: "새 내용. 줄 번호는 빼고 들여쓰기는 그대로 쓴다. 줄을 지우려면 빈 문자열" },
          },
          required: ["op", "start", "end", "new_text"],
          additionalProperties: false,
        },
      },
    },
    required: ["path", ...Object.keys(top), "edits"],
    additionalProperties: false,
  };
}
