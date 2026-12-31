import { mkdir } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import type { ToolSchema } from "./provider.ts";

export type Tool = ToolSchema & {
  execute: (args: Record<string, string>, context: { cwd: string; signal?: AbortSignal }) => Promise<string>;
};

/** 모델이 준 경로가 작업 폴더 밖을 가리키면 거절한다. */
function inside(cwd: string, path: string): string {
  const target = resolve(cwd, path);
  const fromCwd = relative(cwd, target);
  if (/^\.\.($|[\\/])/.test(fromCwd) || isAbsolute(fromCwd)) throw new Error(`작업 폴더 밖의 경로입니다: ${path}`);
  return target;
}

/** 문자열 인자만 받는 도구의 입력 형식을 만든다. */
function parameters(properties: Record<string, string>) {
  return {
    type: "object",
    properties: Object.fromEntries(
      Object.entries(properties).map(([name, description]) => [name, { type: "string", description }]),
    ),
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

const listFiles: Tool = {
  name: "list_files",
  description: "작업 폴더의 모든 파일 경로를 보여 준다.",
  parameters: parameters({}),
  async execute(_args, { cwd }) {
    const paths = await Array.fromAsync(new Bun.Glob("**/*").scan(cwd));
    return paths.filter((path) => !path.includes("node_modules")).sort().join("\n") || "(파일 없음)";
  },
};

const readFile: Tool = {
  name: "read_file",
  description: "파일의 전체 내용을 읽는다.",
  parameters: parameters({ path: "작업 폴더 기준 파일 경로" }),
  execute: ({ path }, { cwd }) => Bun.file(inside(cwd, path!)).text(),
};

const writeFile: Tool = {
  name: "write_file",
  description: "파일 전체를 새 내용으로 바꾼다. 파일이 없으면 만든다.",
  parameters: parameters({ path: "작업 폴더 기준 파일 경로", content: "파일의 전체 내용" }),
  async execute({ path, content }, { cwd }) {
    const target = inside(cwd, path!);
    await mkdir(dirname(target), { recursive: true });
    await Bun.write(target, content!);
    return `${path}에 저장했습니다.`;
  },
};

const runTests: Tool = {
  name: "run_tests",
  description: "bun test를 실행하고 결과를 보여 준다.",
  parameters: parameters({}),
  async execute(_args, { cwd, signal }) {
    const child = Bun.spawn([process.execPath, "test"], { cwd, signal, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
    ]);
    return `종료 코드: ${exitCode}\n${stdout}${stderr}`.trim();
  },
};

export const minimalTools: Tool[] = [listFiles, readFile, writeFile, runTests];
