// 비교용으로 남겨 둔 v0.1의 탐색 도구. 모든 경로를 보여 주고 파일 전체를 읽는다.
import { inside } from "../../mini-harness/src/paths.ts";
import { strings } from "../../mini-harness/src/schema.ts";
import type { Tool } from "../../mini-harness/src/tool-runtime.ts";

export const v01Tools: Tool[] = [
  {
    name: "list_files",
    description: "작업 폴더의 모든 파일 경로를 보여 준다. 어떤 파일이 있는지 모를 때 먼저 쓴다.",
    parameters: strings({}),
    tier: "read",
    async execute(_args, { cwd }) {
      const paths = await Array.fromAsync(new Bun.Glob("**/*").scan(cwd));
      return paths.filter((path) => !path.includes("node_modules")).sort().join("\n");
    },
  },
  {
    name: "read_file",
    description: "텍스트 파일의 전체 내용을 읽는다.",
    parameters: strings({ path: "작업 폴더 기준 파일 경로" }),
    tier: "read",
    async execute({ path }, { cwd }) {
      const file = Bun.file(await inside(cwd, path));
      if (!(await file.exists())) throw new Error(`${path} 파일이 없습니다. list_files로 경로를 확인하세요.`);
      return file.text();
    },
  },
];
