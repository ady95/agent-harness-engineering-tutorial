// 긴 출력을 모델에게 어떻게 보여 줄지 비교한다. 실행 방법은 최상위 README의 12장을 본다.
import { appendFile, chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent } from "../../mini-harness/src/agent.ts";
import { editFile } from "../../mini-harness/src/edit-file.ts";
import { headTail, plain, type View } from "../../mini-harness/src/output-view.ts";
import { ProcessTable } from "../../mini-harness/src/process-table.ts";
import { readFile } from "../../mini-harness/src/read-file.ts";
import { findFiles, searchText } from "../../mini-harness/src/search.ts";
import { createShellTools } from "../../mini-harness/src/shell-tools.ts";
import { ToolRuntime } from "../../mini-harness/src/tool-runtime.ts";
import { callModel, modelId, priceOf, requireContainer, runAll, values } from "./shared.ts";

await requireContainer();
const TOTAL = 2000;
const CITIES = ["서울", "부산", "대구", "인천", "광주", "대전"];
/** 값은 규칙 없이 섞여 있어 데이터만 보아서는 무엇이 틀렸는지 알 수 없다. */
const amountOf = (index: number) => 1000 + ((index * 7919) % 9000) * 10;
const code = (index: number) => `K${String(index).padStart(4, "0")}`;
const rows = Array.from({ length: TOTAL }, (_, index) => ({ code: code(index + 1), city: CITIES[index % 6]!, amount: amountOf(index + 1) }));
const dataOf = (broken?: number) => rows.map((row, index) => JSON.stringify(index + 1 === broken ? { ...row, amount: row.amount + 30 } : row)).join("\n") + "\n";
/** 작업 폴더 밖의 검사 도구. 출력의 모양을 미리 알 수 없고, 한 번에 5초가 걸린다. */
const VERIFY = `#!/usr/bin/env bun
const amount = (code) => 1000 + ((Number(code.slice(1)) * 7919) % 9000) * 10;
const rows = (await Bun.file(process.argv[2]).text()).trim().split("\\n").map((line) => JSON.parse(line));
let failed = 0;
for (const [index, row] of rows.entries()) {
  if (index % 200 === 0) await Bun.sleep(500);
  if (row.amount === amount(row.code)) console.log(\`확인 \${row.code}  \${row.city}  \${row.amount.toLocaleString("en-US")}원  정상\`);
  else { failed++; console.log(\`불일치 \${row.code}  \${row.city}  주문 \${row.amount}원, 원장 \${amount(row.code)}원\`); }
}
console.log(\`검사를 마쳤습니다. 모두 \${rows.length}건\`);
process.exit(failed > 0 ? 1 : 0);
`;
const tools = await mkdtemp(join(tmpdir(), "tools-"));
await Bun.write(join(tools, "verify"), VERIFY);
await chmod(join(tools, "verify"), 0o755);
process.env.PATH = `${tools}:${process.env.PATH}`;

const SCENES = { "앞부분": 12, "가운데": 1003, "끝부분": 1990 };
const tail = (count: number): View => (text) => {
  const lines = plain(text).trimEnd().split("\n");
  return lines.length > count ? `… 앞의 ${lines.length - count}줄을 생략했습니다 …\n${lines.slice(-count).join("\n")}` : lines.join("\n");
};
const quiet = (view: View): View => (text, id) => view(text, id).replace(/ 다시 실행하지 말고.*찾아보세요/, "");
const VIEWS: Record<string, { view: View; lookup: boolean }> = {
  "모두 보여 줌": { view: (text) => plain(text).trimEnd(), lookup: false },
  "뒤만": { view: tail(200), lookup: false },
  "앞뒤": { view: quiet(headTail(40, 160)), lookup: false },
  "앞뒤와 찾기": { view: headTail(40, 160), lookup: true },
};

const jobs = Array.from({ length: Number(values.repeat) }, (_, run) => Object.keys(SCENES).flatMap((scene) => Object.keys(VIEWS).map((name) => ({ run: run + 1, scene: scene as keyof typeof SCENES, name })))).flat();
await runAll(jobs, async ({ run, scene, name }) => {
  const cwd = await mkdtemp(join(tmpdir(), "output-"));
  await Bun.write(join(cwd, "data/orders.ndjson"), dataOf(SCENES[scene]));
  const processes = new ProcessTable();
  const { view, lookup } = VIEWS[name]!;
  const shell = createShellTools(processes, { view })
    .filter((tool) => tool.name === "run_command" || (lookup && tool.name === "read_output"))
    .map((tool) => (lookup ? tool : { ...tool, description: tool.description.replace(" 긴 출력은 알아서 줄이고 전체를 보관하므로 | tail을 붙이지 않는다.", "").replace(" 끝나지 않는 서버는 start_process로 실행한다.", "") }));
  const agent = new Agent({
    instructions: "당신은 코딩 에이전트입니다. 도구로 작업 폴더의 파일을 확인하고 고쳐 사용자의 요청을 해결하세요. 일이 끝나면 무엇을 했는지 짧게 답하세요.",
    tools: new ToolRuntime([findFiles, searchText, readFile, editFile, ...shell], { cwd, maxOutput: Infinity }), callModel, limits: { modelCalls: 25 },
  });
  const steps: { name: string; arguments: string; failed: boolean; length: number }[] = [];
  agent.subscribe((event) => { if (event.type === "tool") steps.push({ name: event.name, arguments: event.arguments, failed: event.failed, length: event.output.length }); });
  const started = performance.now();
  const result = await agent.prompt("verify data/orders.ndjson 명령이 실패합니다. 이 명령은 주문 데이터를 회사의 원장과 비교합니다. 원장이 맞습니다. 까닭을 찾아 data/orders.ndjson을 고치고, 검사가 통과하는지 확인해 주세요.", AbortSignal.timeout(300_000));
  const seconds = Math.round((performance.now() - started) / 100) / 10;
  const correct = (await Bun.file(join(cwd, "data/orders.ndjson")).text()) === dataOf();
  processes.dispose();
  await rm(cwd, { recursive: true, force: true });
  await appendFile(values.out, JSON.stringify({ model: modelId, scene, view: name, run, correct, stop: result.stop, seconds, modelCalls: result.modelCalls, usage: result.usage, cost: priceOf(result.usage), steps, answer: result.answer }) + "\n");
  console.log(`${correct ? "성공" : "실패"}  ${scene}  ${name}  호출 ${result.modelCalls}  입력 ${result.usage.input}  ${seconds}초`);
});
