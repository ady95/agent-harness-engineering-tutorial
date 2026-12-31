import { extname } from "node:path";
import type { NapiConfig, SgNode } from "@ast-grep/napi";
import { listFiles, matcher } from "./files.ts";
import { strings } from "./schema.ts";
import { openText, saveText } from "./text-file.ts";
import type { Tool } from "./tool-runtime.ts";

const PATTERN = "찾을 코드의 모양. $A는 식 하나, $$$ARGS는 여러 개를 뜻한다. 예: fee($A, $B), console.log($$$ARGS)";
const PATH = "찾을 파일, 폴더, 글롭 패턴. 전체에서 찾으려면 빈 문자열";
const HOLE = /\$\$\$([A-Z][A-Z0-9_]*)|\$([A-Z][A-Z0-9_]*)/g;
type Span = { start: number; end: number };
const spanOf = (node: SgNode): Span => ({ start: node.range().start.index, end: node.range().end.index });

/** 구문 트리를 만드는 라이브러리는 이 도구를 쓸 때만 불러온다. */
async function parser() {
  const { Lang, parse } = await import("@ast-grep/napi").catch(() => { throw new Error("@ast-grep/napi가 없습니다. mini-harness 폴더에서 bun install을 실행하세요."); });
  const languages: Record<string, string> = { ".ts": Lang.TypeScript, ".mts": Lang.TypeScript, ".cts": Lang.TypeScript, ".tsx": Lang.Tsx, ".js": Lang.JavaScript, ".mjs": Lang.JavaScript, ".cjs": Lang.JavaScript, ".jsx": Lang.JavaScript };
  return (path: string, text: string) => (languages[extname(path)] ? parse(languages[extname(path)] as any, text).root() : undefined);
}

function findAll(root: SgNode, pattern: string): SgNode[] {
  try {
    return root.findAll(pattern as string & NapiConfig);
  } catch (error) {
    throw new Error(`패턴을 이해할 수 없습니다. 올바른 코드 한 조각이어야 합니다. ${error instanceof Error ? error.message.split("\n")[0] : error}`);
  }
}

/** 겹친 호출은 안쪽부터 바꾸어 바깥에 넣는다. fee(fee(a, b), c)도 둘 다 바뀐다. */
export function rewrite(text: string, root: SgNode, pattern: string, template: string): { text: string; lines: number[] } {
  const matches = findAll(root, pattern).map((node) => ({ node, ...spanOf(node) })).sort((a, b) => a.start - b.start || b.end - a.end);
  const render = ({ start, end }: Span, inside: typeof matches): string => {
    let result = "";
    let at = start;
    for (const match of inside) {
      if (match.start < at || match.end > end) continue;
      const nested = matches.filter((other) => other !== match && other.start >= match.start && other.end <= match.end);
      result += text.slice(at, match.start) + template.replace(HOLE, (hole, many?: string, one?: string) => {
        const nodes = many ? match.node.getMultipleMatches(many) : [match.node.getMatch(one!)].filter((node) => node !== null);
        if (nodes.length === 0) {
          if (many) return "";
          throw new Error(`바꿀 모양의 ${hole}이(가) 찾을 모양에 없습니다.`);
        }
        return render({ start: spanOf(nodes[0]!).start, end: spanOf(nodes.at(-1)!).end }, nested);
      });
      at = match.end;
    }
    return result + text.slice(at, end);
  };
  return { text: render({ start: 0, end: text.length }, matches), lines: matches.map(({ node }) => node.range().start.line + 1) };
}

const searchCode: Tool = {
  name: "search_code",
  description: "코드의 모양으로 찾는다. 주석과 문자열은 빼고, 줄이 나뉜 코드도 찾는다. 이름이 같은 다른 함수는 구별하지 못한다.",
  parameters: strings({ pattern: PATTERN, path: PATH }),
  tier: "read",
  async execute({ pattern, path }, { cwd, signal }) {
    const parse = await parser();
    const found: string[] = [];
    let total = 0;
    for (const file of (await listFiles(cwd, signal)).filter(matcher(path))) {
      signal.throwIfAborted();
      const root = extname(file) && parse(file, (await openText(cwd, file)).text);
      if (!root) continue;
      const matches = findAll(root, pattern);
      total += matches.length;
      if (matches.length > 0 && found.length < 50) found.push(`${file}\n${matches.slice(0, 20).map((node) => `  ${node.range().start.line + 1}: ${node.text().replace(/\s+/g, " ").slice(0, 200)}`).join("\n")}${matches.length > 20 ? `\n  … ${matches.length - 20}곳 더 있음` : ""}`);
    }
    return total === 0 ? "일치하는 코드가 없습니다." : `${found.join("\n")}\n\n[모두 ${total}곳${found.length === 50 ? ". 앞의 파일 50개만 표시" : ""}]`;
  },
};

const rewriteCode: Tool = {
  name: "rewrite_code",
  description: "같은 모양의 코드를 한꺼번에 바꾼다. 같은 수정을 여러 곳에 되풀이할 때 쓴다. 이름이 같은 다른 함수도 바뀌므로, 먼저 search_code로 확인하고 path로 범위를 좁힌다.",
  parameters: strings({ pattern: PATTERN, rewrite: "바꿀 모양. 찾은 $A와 $$$ARGS를 쓸 수 있다. 예: fee($B, $A)", path: PATH }),
  tier: "write",
  async execute({ pattern, rewrite: template, path }, { cwd, signal }) {
    const parse = await parser();
    const changed = [];
    for (const name of (await listFiles(cwd, signal)).filter(matcher(path))) {
      signal.throwIfAborted();
      const file = await openText(cwd, name);
      const root = parse(name, file.text);
      if (!root) continue;
      const result = rewrite(file.text, root, pattern, template);
      if (result.text !== file.text) changed.push({ file, ...result });
    }
    if (changed.length === 0) throw new Error("바뀌는 코드가 없습니다.");
    for (const { file, text } of changed) await saveText(file, text);
    return `파일 ${changed.length}개에서 ${changed.reduce((sum, { lines }) => sum + lines.length, 0)}곳을 바꿨습니다.\n${changed.slice(0, 50).map(({ file, lines }) => `- ${file.path}: ${lines.join(", ")}줄`).join("\n")}`;
  },
};
export const astTools: Tool[] = [searchCode, rewriteCode];
