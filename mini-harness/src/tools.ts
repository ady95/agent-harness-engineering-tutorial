import { strings } from "./schema.ts";
import { findFiles, searchText } from "./search.ts";
import { editFile } from "./edit-file.ts";
import { createHashlineTools } from "./hashline.ts";
import { createLineTools } from "./line-hash.ts";
import { applyPatch } from "./patch.ts";
import { readFile } from "./read-file.ts";
import { ProcessTable } from "./process-table.ts";
import { createShellTools } from "./shell-tools.ts";
import { openText, saveText } from "./text-file.ts";
import type { Tool } from "./tool-runtime.ts";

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

const newFile: Tool = { ...writeFile, description: "새 파일을 만들거나 파일 전체를 새 내용으로 바꾼다. 일부만 고칠 때는 다른 편집 도구를 쓴다." };

/** 파일을 읽고 고치는 방법. 읽은 결과의 모양과 편집 도구가 짝을 이루므로 함께 만든다. */
export const EDIT_MODES = {
  /** 전체 다시 쓰기 */
  write: () => [readFile, writeFile],
  /** 문자열 바꾸기 */
  replace: () => [readFile, editFile, newFile],
  /** Unified Diff */
  patch: () => [readFile, applyPatch],
  /** 스냅샷 태그와 줄 번호 */
  hashline: () => [...createHashlineTools(), newFile],
  /** 비교용: 줄 번호와 줄마다 붙인 해시 */
  "line-hash": () => [...createLineTools(true), newFile],
  /** 비교용: 확인하지 않는 줄 번호 */
  "line-number": () => [...createLineTools(false), newFile],
} satisfies Record<string, () => Tool[]>;
export type EditMode = keyof typeof EDIT_MODES;

/** 부를 때마다 새로 만든다. hashline은 읽은 기록을, 명령 도구는 프로세스 목록을 가지므로 에이전트끼리 나누어 쓰지 않는다. */
export const toolsFor = (mode: EditMode, processes = new ProcessTable()): Tool[] => [findFiles, searchText, ...EDIT_MODES[mode](), ...createShellTools(processes)];
export const codingTools: Tool[] = toolsFor("replace");
