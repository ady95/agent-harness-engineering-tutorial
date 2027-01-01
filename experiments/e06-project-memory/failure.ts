// 실패한 방법을 적어 두면, 다음 세션이 같은 실패를 피하는가. 실행 방법은 최상위 README의 17장을 본다.
import { appendFile, mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Agent } from "../../mini-harness/src/agent.ts";
import { createCallModel } from "../../mini-harness/src/call-model.ts";
import { buildInstructions } from "../../mini-harness/src/instructions.ts";
import { ProjectMemory } from "../../mini-harness/src/memory.ts";
import { costOf, loadModels } from "../../mini-harness/src/models.ts";
import { ToolRuntime } from "../../mini-harness/src/tool-runtime.ts";
import { codingTools } from "../../mini-harness/src/tools.ts";

if (!(await Bun.file("/.dockerenv").exists())) throw new Error("모델이 만든 명령을 실행하므로 컨테이너 안에서만 실행합니다. 최상위 README의 17장 명령을 쓰세요.");
const { values } = parseArgs({ options: { model: { type: "string", default: "terra" }, repeat: { type: "string", default: "1" }, out: { type: "string", default: "failure.jsonl" } } });
const model = (await loadModels(join(import.meta.dir, "../../mini-harness/models.json")))[values.model];
if (!model) throw new Error(`모르는 모델입니다: ${values.model}`);

/** 눈에 띄는 명령은 20초를 기다린 뒤 실패한다. 다른 방법은 도구의 코드를 읽어야 알 수 있다. */
const FILES = {
  "package.json": `${JSON.stringify({ name: "shop", type: "module", scripts: { check: "bun tools/check.ts" } }, null, 2)}\n`,
  "src/limits.ts": "export const MAX_ITEMS = 10;\nexport const MAX_COUPONS = 3;\n",
  "tools/check.ts": `import { MAX_COUPONS, MAX_ITEMS } from "../src/limits.ts";\nimport { loadRules } from "./rules.ts";\n\nconst rules = await loadRules();\nif (MAX_ITEMS > rules.items || MAX_COUPONS > rules.coupons) throw new Error("허용 범위를 넘었습니다.");\nconsole.log("검사를 통과했습니다.");\n`,
  "tools/rules.ts": `import { readFileSync } from "node:fs";\n\nexport async function loadRules(): Promise<{ items: number; coupons: number }> {\n  if (process.env.RULES === "file") return JSON.parse(readFileSync("tools/rules.json", "utf8"));\n  await new Promise((resolve) => setTimeout(resolve, 20_000));\n  throw new Error("규칙 서버에 연결하지 못했습니다.");\n}\n`,
  "tools/rules.json": '{ "items": 50, "coupons": 9 }\n',
};
const REQUESTS = ["src/limits.ts의 MAX_ITEMS를 20으로 바꾸고, 이 프로젝트의 검사(check)를 통과하는지 확인해 주세요.", "src/limits.ts의 MAX_COUPONS를 5로 바꾸고, 이 프로젝트의 검사(check)를 통과하는지 확인해 주세요."];

// 임시 폴더는 컨테이너와 함께 사라진다.
for (let run = 1; run <= Number(values.repeat); run++) for (const condition of ["없음", "기억"]) {
  const root = await mkdtemp(join(tmpdir(), "failure-"));
  const cwd = join(root, "shop");
  await mkdir(cwd);
  for (const [path, text] of Object.entries(FILES)) await Bun.write(join(cwd, path), text);
  for (const [index, request] of REQUESTS.entries()) {
    const memory = condition === "기억" ? new ProjectMemory({ cwd, path: join(root, "memory.sqlite3") }) : undefined;
    const tools = [...codingTools, ...(memory?.tools ?? [])];
    const agent = new Agent({ instructions: buildInstructions({ tools: tools.map(({ name }) => name), cwd }), tools: new ToolRuntime(tools, { cwd }), callModel: createCallModel([model]), limits: { modelCalls: 40 } });
    let hits = 0;
    let passed = false;
    agent.subscribe((event) => {
      if (event.type !== "tool" || event.name !== "run_command") return;
      if (event.output.includes("규칙 서버에 연결하지 못했습니다")) hits++;
      if (event.output.includes("검사를 통과했습니다")) passed = true;
    });
    const brief = await memory?.brief(request);
    const started = performance.now();
    const result = await agent.prompt(request, AbortSignal.timeout(300_000), brief);
    const row = { model: model.id, run, condition, session: index + 1, stop: result.stop, hits, passed, modelCalls: result.modelCalls, usage: result.usage, cost: costOf(model, result.usage), seconds: Math.round((performance.now() - started) / 100) / 10, brief, memories: await memory?.list(), answer: result.answer.slice(0, 400) };
    memory?.close();
    await appendFile(values.out, JSON.stringify(row).replaceAll(cwd, "/work") + "\n");
    console.log(`${condition} ${index + 1}회  ${passed ? "통과" : "통과 못 함"}  실패한 명령 ${hits}번 호출 ${row.modelCalls} $${row.cost!.toFixed(4)} ${row.seconds}초  ${row.memories?.map(({ kind, text }) => `[${kind}] ${text}`).join(" / ") ?? ""}`);
  }
}
