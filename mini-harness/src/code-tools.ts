import { applyTextEdits, type CodeIntel, type Place, type Problem } from "./code-intel.ts";
import type { ObjectSchema } from "./schema.ts";
import { openText, saveText } from "./text-file.ts";
import type { Tool } from "./tool-runtime.ts";

const TARGET = {
  path: { type: "string", description: "이름이 나오는 파일" },
  line: { type: "integer", description: "이름이 나오는 줄 번호", minimum: 1 },
  symbol: { type: "string", description: "그 줄에 있는 함수, 변수, 타입의 이름" },
} as const;

/** 파일별로 묶어 보여 준다. */
function format(places: Place[]): string {
  const files = [...Map.groupBy(places, ({ path }) => path)];
  return files.map(([path, found]) => `${path}\n${[...new Set(found.map(({ line, text }) => `  ${line}: ${text.slice(0, 200)}`))].join("\n")}`).join("\n");
}

export function createCodeTools(intel: CodeIntel): Tool[] {
  const codeInfo: Tool = {
    name: "code_info",
    description: "언어 서버로 이름의 의미를 찾는다. references는 이 이름이 실제로 쓰인 곳을 모두 찾는다. 다른 이름으로 가져온 곳도 찾고, 이름만 같은 다른 것은 뺀다. 함수나 타입을 바꾸기 전에 고칠 곳을 확인할 때 search_text 대신 쓴다. definition은 선언한 곳, type은 타입을 알려 준다.",
    parameters: {
      type: "object", required: ["want", "path", "line", "symbol"], additionalProperties: false,
      properties: { want: { type: "string", enum: ["references", "definition", "type"] }, ...TARGET },
    },
    tier: "read",
    async execute({ want, path, line, symbol }, { signal }) {
      if (want === "type") return (await intel.type(path, line, symbol, signal)) || "타입 정보가 없습니다.";
      const places = await intel[want as "references" | "definition"](path, line, symbol, signal);
      if (places.length === 0) return "찾지 못했습니다.";
      return `${format(places)}\n\n[파일 ${new Set(places.map((place) => place.path)).size}개, ${places.length}곳]`;
    },
  };

  const renameSymbol: Tool = {
    name: "rename_symbol",
    description: "함수, 변수, 타입의 이름을 바꾼다. 쓰인 곳을 모든 파일에서 함께 고친다. 이름만 같은 다른 것과 주석은 바꾸지 않는다.",
    parameters: {
      type: "object", required: ["path", "line", "symbol", "new_name"], additionalProperties: false,
      properties: { ...TARGET, new_name: { type: "string", description: "새 이름" } },
    } satisfies ObjectSchema,
    tier: "write",
    async execute({ path, line, symbol, new_name }, { cwd, signal }) {
      if (!/^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u.test(new_name)) throw new Error(`이름으로 쓸 수 없습니다: ${new_name}`);
      const changes = await intel.rename(path, line, symbol, new_name, signal);
      if (changes.size === 0) throw new Error("바꿀 곳이 없습니다.");
      // 하나라도 작업 폴더 밖이면 아무것도 바꾸지 않도록, 모두 연 뒤에 저장한다.
      const files = await Promise.all([...changes].map(async ([target, edits]) => ({ file: await openText(cwd, target), edits })));
      for (const { file, edits } of files) await saveText(file, applyTextEdits(file.text, edits));
      return `${symbol}을(를) ${new_name}(으)로 바꿨습니다.\n${files.map(({ file, edits }) => `- ${file.path} ${edits.length}곳`).join("\n")}`;
    },
  };
  return [codeInfo, renameSymbol];
}

const keyOf = ({ path, code, message }: Problem) => JSON.stringify([path, code, message]);

/** 파일을 고친 뒤, 고치기 전에는 없던 오류를 결과에 덧붙인다. */
export function withDiagnostics(tools: Tool[], intel: CodeIntel): Tool[] {
  let before: Map<string, number> | undefined;
  let hadProblems = false;
  const count = (problems: Problem[]) => {
    const counts = new Map<string, number>();
    for (const problem of problems) counts.set(keyOf(problem), (counts.get(keyOf(problem)) ?? 0) + 1);
    return counts;
  };
  const report = async (signal: AbortSignal): Promise<string> => {
    // 줄 번호는 고치면서 밀리므로 비교에 쓰지 않는다.
    const left = new Map(before);
    const fresh = (await intel.problems(signal)).filter((problem) => {
      const known = left.get(keyOf(problem)) ?? 0;
      left.set(keyOf(problem), known - 1);
      return known <= 0;
    });
    if (fresh.length === 0) return hadProblems ? "\n\n[진단: 이제 새 오류가 없습니다.]" : "";
    hadProblems = true;
    const shown = fresh.slice(0, 20).map(({ path, line, message }) => `- ${path}:${line} ${message.split("\n")[0]!.slice(0, 200)}`);
    return `\n\n[진단: 작업을 시작한 뒤에 생긴 오류 ${fresh.length}개]\n${shown.join("\n")}${fresh.length > 20 ? `\n… ${fresh.length - 20}개 더 있음` : ""}`;
  };
  return tools.map((tool) => (tool.tier !== "write" || tool.name === "stop_process" ? tool : {
    ...tool,
    async execute(args, context) {
      before ??= count(await intel.problems(context.signal));
      const output = await tool.execute(args, context);
      // 이미 고쳤으므로, 진단하지 못했다고 실패로 알리지 않는다.
      return output + (await report(context.signal).catch((error) => `\n\n[진단하지 못했습니다. ${error instanceof Error ? error.message : error}]`));
    },
  }));
}
