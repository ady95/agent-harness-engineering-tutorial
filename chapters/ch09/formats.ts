// 같은 검색 결과를 네 가지 형식으로 보내 입력 토큰을 비교한다.
// 사용법: bun chapters/ch09/formats.ts --repo ~/oh-my-pi
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createCallModel } from "../../mini-harness/src/call-model.ts";
import { loadModels } from "../../mini-harness/src/models.ts";
import { format } from "../../mini-harness/src/search.ts";
import type { SearchResult } from "../../mini-harness/src/search-worker.ts";

const { values } = parseArgs({ options: { repo: { type: "string" }, pattern: { type: "string", default: "defaultLimit" }, path: { type: "string", default: "packages/coding-agent" } } });
if (!values.repo) throw new Error("--repo에 저장소의 경로를 넣으세요.");
const child = Bun.spawn([process.execPath, join(import.meta.dir, "../../mini-harness/src/search-worker.ts")], {
  stdin: new Blob([JSON.stringify({ cwd: resolve(values.repo), pattern: values.pattern, scope: values.path })]), stdout: "pipe",
});
const result: SearchResult = JSON.parse(await new Response(child.stdout).text());
const rows = result.files.flatMap(({ path, matches }) => matches.map((match) => ({ path, ...match })));
const formats = {
  "들여쓴 JSON": JSON.stringify(rows, null, 2),
  "한 줄 JSON": JSON.stringify(rows),
  "경로:줄: 내용": rows.map(({ path, line, text }) => `${path}:${line}: ${text}`).join("\n"),
  "파일별로 묶기": format(result, values.path),
};

const [model] = Object.values(await loadModels());
async function inputTokens(text: string): Promise<number> {
  const events = createCallModel([model!])({ instructions: "확인이라고만 답하세요.", messages: [{ role: "user", text }], tools: [], signal: AbortSignal.timeout(60_000) });
  for await (const event of events) if (event.type === "done") return event.usage.input;
  throw new Error("응답을 받지 못했습니다.");
}
const base = await inputTokens("");
console.log(`검색어 ${values.pattern}: 파일 ${result.files.length}개, ${rows.length}줄`);
for (const [name, text] of Object.entries(formats)) console.log(`${name}: ${text.length.toLocaleString()}자, ${((await inputTokens(text)) - base).toLocaleString()}토큰`);
