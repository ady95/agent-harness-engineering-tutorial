import { join } from "node:path";
import { countByFolder, listFiles, matcher, toRegExp } from "./files.ts";
import { strings } from "./schema.ts";
import type { SearchResult } from "./search-worker.ts";
import type { Tool } from "./tool-runtime.ts";

const MAX_PATHS = 100;
const MAX_FILES = 20;

export const findFiles: Tool = {
  name: "find_files",
  description: "파일 이름이나 경로의 패턴으로 파일을 찾는다. 파일의 내용은 보지 않는다. .gitignore에 적힌 파일과 node_modules는 제외한다.",
  parameters: strings({ pattern: "글롭 패턴이나 폴더. 예: *.test.ts, src/**/*.ts, docs. 전체 구조를 보려면 **/*" }),
  tier: "read",
  async execute({ pattern }, { cwd, signal }) {
    const paths = (await listFiles(cwd, signal)).filter(matcher(pattern));
    if (paths.length === 0) return `${pattern}에 맞는 파일이 없습니다. 이름의 일부만 안다면 *이름* 처럼 찾아보세요.`;
    if (paths.length <= MAX_PATHS) return paths.join("\n");
    return `${paths.slice(0, MAX_PATHS).join("\n")}\n\n[파일 ${paths.length.toLocaleString()}개 가운데 ${MAX_PATHS}개만 표시. 폴더별 개수: ${countByFolder(paths)}. 패턴을 좁히거나, 내용을 안다면 search_text를 쓰세요.]`;
  },
};

export const searchText: Tool = {
  name: "search_text",
  description: "파일 내용에서 정규식과 일치하는 줄을 찾아 파일과 줄 번호를 돌려준다. 함수, 오류 메시지, 설정값이 어디에 있는지 모를 때 가장 먼저 쓴다. 찾은 뒤에는 그 줄의 둘레만 read_file로 읽는다.",
  parameters: strings({
    pattern: "JavaScript 정규식. 한 줄 안에서 찾는다. 괄호나 점을 글자 그대로 찾으려면 앞에 \\를 붙인다.",
    path: "찾을 파일, 폴더, 글롭 패턴. 전체에서 찾으려면 빈 문자열",
  }),
  tier: "read",
  timeoutMs: 30_000,
  async execute({ pattern, path }, { cwd, signal }) {
    if (!pattern) throw new Error("pattern이 비어 있습니다. 파일 목록이 필요하면 find_files를 쓰세요.");
    try {
      toRegExp(pattern);
    } catch (error) {
      throw new Error(`정규식이 올바르지 않습니다. ${error instanceof Error ? error.message : error}. 글자 그대로 찾으려면 ( ) [ ] { } . * + ? 앞에 \\를 붙이세요.`);
    }
    const child = Bun.spawn([process.execPath, join(import.meta.dir, "search-worker.ts")], {
      cwd: import.meta.dir, signal, stdin: new Blob([JSON.stringify({ cwd, pattern, scope: path })]), stdout: "pipe", stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
    ]);
    if (exitCode !== 0) throw new Error(`검색하지 못했습니다. ${stderr.slice(-300)}`);
    return format(JSON.parse(stdout), path);
  },
};

export function format({ files, searched, tooBig, ignoredCase }: SearchResult, path: string): string {
  const skipped = tooBig.length > 0 ? ` 2MB가 넘어 찾지 않은 파일: ${tooBig.slice(0, 5).join(", ")}${tooBig.length > 5 ? ` 외 ${tooBig.length - 5}개` : ""}.` : "";
  if (searched === 0) return `${path || "작업 폴더"}에서 찾아볼 텍스트 파일이 없습니다.${skipped} find_files로 경로를 확인하세요.`;
  if (files.length === 0) return `파일 ${searched.toLocaleString()}개에서 찾았지만 일치하는 줄이 없습니다. 대소문자를 무시해도 없습니다.${skipped} 더 짧은 단어로 찾아보세요.`;

  const body = files.slice(0, MAX_FILES).map(({ path, count, matches }) => {
    const rest = count > matches.length ? `\n  … 이 파일에 ${count - matches.length}줄 더 있음` : "";
    return `${path}\n${matches.map(({ line, text }) => `  ${line}: ${text}`).join("\n")}${rest}`;
  });
  const total = files.reduce((sum, { count }) => sum + count, 0);
  const notes = [`파일 ${files.length.toLocaleString()}개에서 ${total.toLocaleString()}줄 일치.`];
  if (ignoredCase) notes.push("정확히 일치하는 줄은 없어 대소문자를 무시하고 찾은 결과입니다.");
  if (files.length > MAX_FILES)
    notes.push(`앞의 파일 ${MAX_FILES}개만 표시. 폴더별 파일 수: ${countByFolder(files.map(({ path }) => path))}. path나 pattern을 좁히세요.`);
  return `${body.join("\n")}\n\n[${notes.join(" ")}${skipped}]`;
}
