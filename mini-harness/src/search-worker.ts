// 검색만 하는 별도 프로세스. 오래 걸리는 정규식이 하네스를 멈추지 못하게 한다.
// 표준 입력으로 { cwd, pattern, scope }를 받고 결과를 JSON으로 출력한다.
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { listFiles, matcher, toRegExp } from "./files.ts";

export type Match = { line: number; text: string };
export type SearchResult = {
  files: { path: string; count: number; matches: Match[] }[];
  searched: number;
  tooBig: string[];
  ignoredCase: boolean;
};

const MAX_FILE_SIZE = 2_000_000;
const PER_FILE = 10;
const MAX_LINE = 200;

const { cwd, pattern, scope } = await Bun.stdin.json();
const paths = (await listFiles(cwd)).filter(matcher(scope));
let result = await search(toRegExp(pattern));
// 대소문자만 달라서 못 찾은 것이라면 한 번 더 묻게 하지 않는다.
if (result.files.length === 0) result = { ...(await search(new RegExp(toRegExp(pattern).source, "i"))), ignoredCase: true };
console.log(JSON.stringify(result));

async function search(regex: RegExp): Promise<SearchResult> {
  const result: SearchResult = { files: [], searched: 0, tooBig: [], ignoredCase: false };
  for (let index = 0; index < paths.length; index += 64) {
    const found = await Promise.all(paths.slice(index, index + 64).map((path) => searchFile(path, regex, result)));
    result.files.push(...found.filter((file) => file !== undefined));
  }
  return result;
}

async function searchFile(path: string, regex: RegExp, result: SearchResult) {
  const info = await lstat(join(cwd, path)).catch(() => undefined);
  // 심볼릭 링크는 작업 폴더 밖을 가리킬 수 있으므로 따라가지 않는다.
  if (!info?.isFile()) return;
  const file = Bun.file(join(cwd, path));
  if (info.size > MAX_FILE_SIZE) {
    // 이미지 같은 파일은 알릴 필요가 없다. 앞부분만 보고 텍스트일 때만 남긴다.
    if (!(await file.slice(0, 8000).text()).includes("\0")) result.tooBig.push(path);
    return;
  }
  const text = await file.text().catch(() => "\0");
  if (text.includes("\0")) return;
  result.searched++;
  const matches: Match[] = [];
  let count = 0;
  for (const [index, line] of text.split("\n").entries()) {
    const at = line.search(regex);
    if (at < 0 || ++count > PER_FILE) continue;
    matches.push({ line: index + 1, text: excerpt(line.trimEnd(), at) });
  }
  return count > 0 ? { path, count, matches } : undefined;
}

/** 압축된 코드처럼 아주 긴 줄은 일치한 곳 둘레만 남긴다. */
function excerpt(line: string, at: number): string {
  if (line.length <= MAX_LINE) return line;
  const start = Math.max(0, at - MAX_LINE / 4);
  return `${start > 0 ? "…" : ""}${line.slice(start, start + MAX_LINE)}…`;
}
