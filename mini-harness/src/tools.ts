import { strings } from "./schema.ts";
import { findFiles, searchText } from "./search.ts";
import { editFile } from "./edit-file.ts";
import { applyPatch } from "./patch.ts";
import { openText, saveText } from "./text-file.ts";
import type { Tool } from "./tool-runtime.ts";

const MAX_LINES = 1000;
const MAX_CHARS = 40_000;

export const readFile: Tool = {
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
    const { exists, text } = await openText(cwd, path);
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
    if (start === 1 && end === lines.length && shown === part) return text;
    const cut = shown === part ? "" : ` ${start}줄이 너무 길어 ${(part.length - MAX_CHARS).toLocaleString()}자를 생략.`;
    const next = end < lines.length ? ` 이어서 읽으려면 start_line에 ${end + 1}을 넣으세요.` : "";
    return `${shown}\n\n[${path}: 전체 ${lines.length.toLocaleString()}줄 가운데 ${start}~${end}줄.${cut}${next}]`;
  },
};

const writeFile: Tool = {
  name: "write_file",
  description: "파일 전체를 새 내용으로 바꾼다. 파일이 없으면 만든다. 일부만 고칠 때도 전체 내용을 모두 넣어야 한다.",
  parameters: strings({ path: "작업 폴더 기준 파일 경로", content: "파일의 전체 내용" }),
  tier: "write",
  async execute({ path, content }, { cwd }) {
    await saveText(await openText(cwd, path), content);
    return `${path}에 저장했습니다.`;
  },
};

const runTests: Tool = {
  name: "run_tests",
  description: "bun test로 모든 테스트를 실행하고 결과를 보여 준다. 코드를 고친 뒤 확인할 때 쓴다.",
  parameters: strings({}),
  // 테스트는 프로젝트의 코드를 실행하므로 읽기가 아니다.
  tier: "exec",
  timeoutMs: 120_000,
  async execute(_args, { cwd, signal }) {
    const child = Bun.spawn([process.execPath, "test"], { cwd, signal, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
    ]);
    return `종료 코드: ${exitCode}\n${stdout}${stderr}`.trim();
  },
};

/** 파일을 고치는 방법. write는 전체 다시 쓰기, replace는 문자열 바꾸기, patch는 Unified Diff다. */
export const EDIT_TOOLS = {
  write: [writeFile],
  replace: [editFile, { ...writeFile, description: "새 파일을 만들거나 파일 전체를 새 내용으로 바꾼다. 일부만 고칠 때는 edit_file을 쓴다." }],
  patch: [applyPatch],
} satisfies Record<string, Tool[]>;
export type EditMode = keyof typeof EDIT_TOOLS;

export const toolsFor = (mode: EditMode): Tool[] => [findFiles, searchText, readFile, ...EDIT_TOOLS[mode], runTests];
export const codingTools: Tool[] = toolsFor("replace");
