import { openText, type TextFile } from "./text-file.ts";
import type { Tool } from "./tool-runtime.ts";

const MAX_LINES = 1000;
const MAX_CHARS = 40_000;

/** 화면에 보일 줄들. first는 첫 줄의 번호, cut은 너무 길어 끝까지 보여 주지 못한 줄이 있는지다. */
export type Shown = { file: TextFile; lines: string[]; first: number; cut: boolean };

/** 읽는 방법은 하나고, 읽은 줄을 보여 주는 모양만 편집 방식에 따라 다르다. */
export function createReadFile(render?: (shown: Shown) => string): Tool {
  return {
    name: "read_file",
    description: "텍스트 파일을 정한 줄부터 읽는다. 짧은 파일은 전체를, 긴 파일은 search_text로 찾은 줄의 둘레만 읽는다. 고치기 전에 반드시 먼저 읽는다.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "작업 폴더 기준 파일 경로" },
        start_line: { type: "integer", description: "처음 읽을 줄. 1부터 센다.", minimum: 1 },
        line_count: { type: "integer", description: `읽을 줄 수. 최대 ${MAX_LINES}. 잘 모르면 300`, minimum: 1, maximum: MAX_LINES },
      },
      required: ["path", "start_line", "line_count"],
      additionalProperties: false,
    },
    tier: "read",
    async execute({ path, start_line: start, line_count: count }, { cwd }) {
      const file = await openText(cwd, path);
      const { exists, text } = file;
      if (!exists) throw new Error(`${path} 파일이 없습니다. find_files로 경로를 확인하세요.`);
      if (!text) return "(빈 파일)";
      const lines = text.split("\n");
      if (lines.at(-1) === "") lines.pop();
      if (start > lines.length) throw new Error(`${path}은(는) ${lines.length}줄까지 있습니다.`);

      let end = start - 1;
      for (let size = 0; end < Math.min(lines.length, start - 1 + count); end++) {
        size += lines[end]!.length + 1;
        if (size > MAX_CHARS && end >= start) break;
      }
      const part = lines.slice(start - 1, end).join("\n");
      const shown = part.slice(0, MAX_CHARS);
      const complete = start === 1 && end === lines.length && shown === part;
      const body = render ? render({ file, lines: shown.split("\n"), first: start, cut: shown !== part }) : complete ? text : shown;
      if (complete) return body;
      const cut = shown === part ? "" : ` ${start}줄이 너무 길어 ${(part.length - MAX_CHARS).toLocaleString()}자를 생략.`;
      const next = end < lines.length ? ` 이어서 읽으려면 start_line에 ${end + 1}을 넣으세요.` : "";
      return `${body}\n\n[${path}: 전체 ${lines.length.toLocaleString()}줄 가운데 ${start}~${end}줄.${cut}${next}]`;
    },
  };
}

export const readFile = createReadFile();
