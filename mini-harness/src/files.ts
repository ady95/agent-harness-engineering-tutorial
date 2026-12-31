import { join } from "node:path";

/** git 저장소가 아닐 때도 언제나 제외할 폴더 */
const EXCLUDED = /(^|\/)(node_modules|\.git)(\/|$)/;

/** 살펴볼 파일의 목록. 저장소라면 .gitignore를 따르고, 아니면 폴더를 직접 훑는다. */
export async function listFiles(cwd: string, signal?: AbortSignal): Promise<string[]> {
  const [known, deleted] = await Promise.all([
    git(cwd, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], signal),
    git(cwd, ["ls-files", "-z", "--deleted"], signal),
  ]);
  const gone = new Set(deleted);
  const paths = known?.filter((path) => !gone.has(path))
    ?? (await Array.fromAsync(new Bun.Glob("**/*").scan({ cwd, dot: true }))).map((path) => path.replaceAll("\\", "/"));
  return [...new Set(paths)].filter((path) => !EXCLUDED.test(path)).sort();
}

/** 저장소가 아니거나 git이 없으면 undefined */
async function git(cwd: string, args: string[], signal?: AbortSignal): Promise<string[] | undefined> {
  if (!Bun.which("git")) return undefined;
  // 저장소의 설정이 목록을 만드는 동안 다른 프로그램을 실행하지 못하게 한다.
  const child = Bun.spawn(["git", "-c", "core.fsmonitor=false", ...args], { cwd, signal, stdin: "ignore", stdout: "pipe", stderr: "ignore" });
  const output = await new Response(child.stdout).text();
  return (await child.exited) === 0 ? output.split("\0").filter(Boolean) : undefined;
}

/** 다른 언어의 습관대로 맨 앞에 (?i)를 붙여도 대소문자를 무시하라는 뜻으로 받아들인다. */
export const toRegExp = (pattern: string) => (pattern.startsWith("(?i)") ? new RegExp(pattern.slice(4), "i") : new RegExp(pattern));

/** 파일, 폴더, 글롭 패턴 가운데 무엇이든 받아 파일을 고른다. 빈 문자열은 전체다. */
export function matcher(scope: string): (path: string) => boolean {
  const target = scope.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/, "");
  if (!target || target === ".") return () => true;
  // 슬래시가 없는 패턴은 어느 깊이에서든 찾는다.
  const glob = /[*?[{]/.test(target) ? new Bun.Glob(target.includes("/") ? target : `**/${target}`) : undefined;
  return glob ? (path) => glob.match(path) : (path) => path === target || path.startsWith(`${target}/`);
}

/** 결과가 너무 많을 때 어디로 좁힐지 고를 수 있도록 폴더별 개수를 센다. */
export function countByFolder(paths: string[], depth = 2, max = 8): string {
  const counts = new Map<string, number>();
  for (const path of paths) {
    const folder = join(...path.split("/").slice(0, -1).slice(0, depth), ".").replaceAll("\\", "/");
    counts.set(folder, (counts.get(folder) ?? 0) + 1);
  }
  const sorted = [...counts].sort((a, b) => b[1] - a[1]);
  const rest = sorted.length > max ? `, 그 밖의 폴더 ${sorted.length - max}개` : "";
  return sorted.slice(0, max).map(([folder, count]) => `${folder} ${count}`).join(", ") + rest;
}
