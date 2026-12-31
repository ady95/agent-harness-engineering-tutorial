import { describeClosest, locate } from "./locate.ts";
import { openText, saveText } from "./text-file.ts";
import type { Tool } from "./tool-runtime.ts";

export type Edit = { old_text: string; new_text: string; replace_all: boolean };

/** 문자열 하나를 바꾼다. 어디를 바꿀지 확실하지 않으면 바꾸지 않고 이유를 알린다. */
export function replaceText(text: string, { old_text, new_text, replace_all }: Edit): { text: string; count: number } {
  const [old, next] = [old_text.replaceAll("\r\n", "\n"), new_text.replaceAll("\r\n", "\n")];
  if (!old) throw new Error("old_text가 비어 있습니다. 새 파일은 write_file로 만들고, 내용을 끼워 넣으려면 옆줄을 old_text에 넣으세요.");
  if (old === next) throw new Error("old_text와 new_text가 같아 바뀌는 것이 없습니다.");

  const parts = text.split(old);
  if (parts.length === 2 || (parts.length > 2 && replace_all)) return { text: parts.join(next), count: parts.length - 1 };
  if (parts.length > 2) {
    let at = 0;
    const lineNumbers = parts.slice(0, -1).map((part) => (at += part.length + old.length) && text.slice(0, at - old.length).split("\n").length);
    const shown = `${lineNumbers.slice(0, 10).join(", ")}${lineNumbers.length > 10 ? " …" : ""}`;
    throw new Error(`old_text가 ${lineNumbers.length}곳에 있어 어디를 바꿀지 알 수 없습니다(${shown}줄). 한 곳만 바꾸려면 앞뒤 줄을 더 넣고, 모두 바꾸려면 replace_all을 true로 하세요.`);
  }

  // 똑같은 글이 없으면 줄 끝의 공백만 다른 곳을 찾는다.
  const lines = text.split("\n");
  const wanted = old.replace(/\n$/, "").split("\n");
  const { at } = locate(lines, wanted);
  if (at.length === 1) {
    lines.splice(at[0]!, wanted.length, ...(next ? next.replace(/\n$/, "").split("\n") : []));
    return { text: lines.join("\n"), count: 1 };
  }
  throw new Error(`old_text를 찾을 수 없습니다. ${describeClosest(lines, wanted)}`);
}

export const editFile: Tool = {
  name: "edit_file",
  description: "이미 있는 파일에서 old_text를 찾아 new_text로 바꾼다. 여러 곳을 고칠 때는 edits에 모두 넣는다. 위에서부터 차례로 적용하고, 하나라도 실패하면 파일을 바꾸지 않는다.",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "작업 폴더 기준 파일 경로" },
      edits: {
        type: "array",
        items: {
          type: "object",
          properties: {
            old_text: { type: "string", description: "지금 파일에 있는 글. 들여쓰기까지 그대로 옮기고, 한 곳만 가리킬 만큼 짧게 쓴다." },
            new_text: { type: "string", description: "바꿀 글. 지우려면 빈 문자열" },
            replace_all: { type: "boolean", description: "일치하는 곳을 모두 바꾸려면 true" },
          },
          required: ["old_text", "new_text", "replace_all"],
          additionalProperties: false,
        },
      },
    },
    required: ["path", "edits"],
    additionalProperties: false,
  },
  tier: "write",
  async execute({ path, edits }: { path: string; edits: Edit[] }, { cwd }) {
    const file = await openText(cwd, path);
    if (!file.exists) throw new Error(`${path} 파일이 없습니다. find_files로 경로를 확인하세요.`);
    if (edits.length === 0) throw new Error("edits가 비어 있습니다.");
    let { text } = file;
    let count = 0;
    for (const [index, edit] of edits.entries()) {
      try {
        const result = replaceText(text, edit);
        text = result.text;
        count += result.count;
      } catch (error) {
        const which = edits.length > 1 ? `${index + 1}번째 수정: ` : "";
        throw new Error(`${which}${(error as Error).message}\n파일은 바꾸지 않았습니다.`);
      }
    }
    await saveText(file, text);
    return `${path}에서 ${count}곳을 고쳤습니다.`;
  },
};
