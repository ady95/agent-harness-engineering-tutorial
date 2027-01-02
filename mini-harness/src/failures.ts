import { relative } from "node:path";
import { plain } from "./output-view.ts";

export type Failure = {
  /** 같은 실패인지 견줄 이름. 줄 번호처럼 고치면서 바뀌는 것은 넣지 않는다. */
  key: string;
  where?: string;
  /** 실패한 줄의 코드 */
  code?: string;
  message: string;
};

const short = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

/** 검사의 출력에서 실패를 하나씩 꺼낸다. 아는 형식이 없으면 빈 배열이다. */
export function parseFailures(output: string, cwd: string): Failure[] {
  const lines = plain(output).split("\n");
  const failures = [...typeErrors(lines), ...testFailures(lines, cwd)];
  return [...new Map(failures.map((failure) => [`${failure.key}\n${failure.where}`, failure])).values()];
}

/** src/a.ts(3,7): error TS2322: … (tsc)   src/a.ts:3:7: error: … (여러 컴파일러와 린터) */
function typeErrors(lines: string[]): Failure[] {
  return lines.flatMap((line) => {
    const found = /^(\S[^():]*?)(?:\((\d+),\d+\)|:(\d+):\d+):? -? ?(?:error|Error):? ?(.*)$/.exec(line);
    if (!found) return [];
    const [, path, one, two, message] = found;
    const file = path!.replaceAll("\\", "/");
    return [{ key: `${file} ${message}`, where: `${file}:${one ?? two}`, message: short(message!, 400) }];
  });
}

/** bun test의 출력. 오류의 내용이 먼저 나오고 (fail) 줄이 그것을 닫는다. */
function testFailures(lines: string[], cwd: string): Failure[] {
  const failures: Failure[] = [];
  let file = "";
  let block: string[] = [];
  for (const [index, line] of lines.entries()) {
    const header = /^(\S.*\.(?:test|spec)\.\w+):$/.exec(line);
    const fail = /^\(fail\) (.*?)(?: \[[\d.]+m?s\])?$/.exec(line);
    if (header) [file, block] = [header[1]!.replaceAll("\\", "/"), []];
    else if (fail) {
      const late = /^\s+\^ (.*timed out.*)$/.exec(lines[index + 1] ?? "");
      failures.push({ key: `${file} > ${fail[1]}`, ...detail(block, cwd), ...(late && { message: late[1]! }) });
      block = [];
    } else if (/^\((?:pass|skip|todo)\) /.test(line)) block = [];
    else if (line.startsWith("# Unhandled error")) {
      const end = lines.findIndex((text, at) => at > index + 1 && /^-{5,}$/.test(text));
      const inside = lines.slice(index + 2, end < 0 ? undefined : end);
      failures.push({ key: `${file} > 파일을 불러오지 못함`, ...detail(inside, cwd) });
    } else block.push(line);
  }
  return failures;
}

function detail(block: string[], cwd: string): Omit<Failure, "key"> {
  const start = block.findLastIndex((line) => /^(?:\w*[Ee]rror|\w*Exception)\b.*?:/.test(line));
  const stack = block.findIndex((line, index) => index > start && /^\s+at /.test(line));
  const message = block.slice(Math.max(start, 0), stack < 0 ? undefined : stack).filter((line) => line.trim()).join("\n");
  // 도구의 안쪽이 아니라 프로젝트의 파일을 가리키는 첫 줄
  const places = (stack < 0 ? [] : block.slice(stack)).flatMap((line) => {
    const found = /\(?([^\s(]+):(\d+):\d+\)?$/.exec(line);
    const path = found && relative(cwd, found[1]!).replaceAll("\\", "/");
    return path && !path.startsWith("..") && !/^\w:|node_modules/.test(path) ? [`${path}:${found[2]}`] : [];
  });
  const caret = block.findIndex((line) => /^\s*\^$/.test(line));
  const code = caret > 0 ? block[caret - 1]!.replace(/^\s*\d+ \| /, "").trim() : undefined;
  return { ...(places[0] && { where: places[0] }), ...(code && { code: short(code, 200) }), message: short(message || "(내용 없음)", 800) };
}

/** 모델에게 돌려줄 글. 처음 몇 개만 자세히 적고 나머지는 이름만 적는다. */
export function showFailures(failures: Failure[], { known = new Set<string>(), detailed = 5, named = 20 } = {}): string {
  const mark = ({ key }: Failure) => (known.has(key) ? " [시작할 때도 실패]" : "");
  const first = failures.slice(0, detailed).map((failure, index) =>
    [`${index + 1}. ${failure.key}${mark(failure)}`, failure.where && `위치: ${failure.where}`, failure.code && `코드: ${failure.code}`, !failure.key.endsWith(failure.message) && failure.message].filter(Boolean).join("\n").replaceAll("\n", "\n   "));
  const rest = failures.slice(detailed);
  const names = rest.slice(0, named).map((failure) => `- ${failure.key}${mark(failure)}`);
  if (rest.length > named) names.push(`- 그 밖에 ${rest.length - named}개`);
  return [...first, ...(names.length > 0 ? [`나머지 ${rest.length}개:\n${names.join("\n")}`] : [])].join("\n\n");
}
