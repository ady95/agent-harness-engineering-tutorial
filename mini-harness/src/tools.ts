import { mkdir, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { ObjectSchema } from "./schema.ts";
import type { Tool } from "./tool-runtime.ts";

/** 모델이 준 경로가 작업 폴더 밖을 가리키면 거절한다. 심볼릭 링크도 따라가서 확인한다. */
export async function inside(cwd: string, path: string): Promise<string> {
  const root = await realpath(cwd);
  const target = await realTarget(resolve(root, path));
  const fromRoot = relative(root, target);
  if (/^\.\.($|[\\/])/.test(fromRoot) || isAbsolute(fromRoot))
    throw new Error(`작업 폴더 밖의 경로는 쓸 수 없습니다: ${path}. 작업 폴더 기준의 경로를 쓰세요.`);
  return target;
}

/** 아직 없는 파일이면 존재하는 가장 가까운 폴더까지 링크를 따라간다. */
async function realTarget(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" || dirname(path) === path) throw error;
    return join(await realTarget(dirname(path)), path.slice(dirname(path).length));
  }
}

/** 문자열 인자만 받는 도구의 입력 형식을 만든다. */
function strings(properties: Record<string, string>): ObjectSchema {
  return {
    type: "object",
    properties: Object.fromEntries(Object.entries(properties).map(([name, description]) => [name, { type: "string", description }])),
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

const listFiles: Tool = {
  name: "list_files",
  description: "작업 폴더의 모든 파일 경로를 보여 준다. 어떤 파일이 있는지 모를 때 먼저 쓴다.",
  parameters: strings({}),
  tier: "read",
  async execute(_args, { cwd }) {
    const paths = await Array.fromAsync(new Bun.Glob("**/*").scan(cwd));
    return paths.filter((path) => !path.includes("node_modules")).sort().join("\n") || "(파일 없음)";
  },
};

const readFile: Tool = {
  name: "read_file",
  description: "텍스트 파일의 전체 내용을 읽는다. 고치기 전에 반드시 먼저 읽는다.",
  parameters: strings({ path: "작업 폴더 기준 파일 경로" }),
  tier: "read",
  async execute({ path }, { cwd }) {
    const file = Bun.file(await inside(cwd, path));
    if (!(await file.exists())) throw new Error(`${path} 파일이 없습니다. list_files로 경로를 확인하세요.`);
    const text = await file.text();
    if (text.includes("\0")) throw new Error(`${path}은(는) 텍스트 파일이 아닙니다(${file.size.toLocaleString()}바이트). 이 도구로는 읽을 수 없습니다.`);
    return text || "(빈 파일)";
  },
};

const writeFile: Tool = {
  name: "write_file",
  description: "파일 전체를 새 내용으로 바꾼다. 파일이 없으면 만든다. 일부만 고칠 때도 전체 내용을 모두 넣어야 한다.",
  parameters: strings({ path: "작업 폴더 기준 파일 경로", content: "파일의 전체 내용" }),
  tier: "write",
  async execute({ path, content }, { cwd }) {
    const target = await inside(cwd, path);
    await mkdir(dirname(target), { recursive: true });
    await Bun.write(target, content);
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

export const minimalTools: Tool[] = [listFiles, readFile, writeFile, runTests];
