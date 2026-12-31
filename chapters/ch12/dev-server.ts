// 끝나지 않는 서버를 다루는 방법을 비교한다. 실행 방법은 최상위 README의 12장을 본다.
import { appendFile, mkdtemp, readdir, readlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent } from "../../mini-harness/src/agent.ts";
import { commandEnv } from "../../mini-harness/src/command-env.ts";
import { editFile } from "../../mini-harness/src/edit-file.ts";
import { ProcessTable } from "../../mini-harness/src/process-table.ts";
import { readFile } from "../../mini-harness/src/read-file.ts";
import { findFiles } from "../../mini-harness/src/search.ts";
import { createShellTools } from "../../mini-harness/src/shell-tools.ts";
import { ToolRuntime, type Tool } from "../../mini-harness/src/tool-runtime.ts";
import { callModel, modelId, priceOf, requireContainer, runAll, values } from "./shared.ts";

await requireContainer();
const server = (port: number) => `const orders = [{ price: 5000, count: 3 }, { price: 6500, count: 1 }];
Bun.serve({
  port: ${port},
  fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/orders/total") return Response.json({ total: orders.reduce((sum, order) => sum + order.price, 0) });
    return new Response("없는 주소입니다.", { status: 404 });
  },
});
console.log("서버를 시작했습니다: http://localhost:${port}");
`;

/** 처음 떠올리기 쉬운 구현. 출력을 파이프로 받고, 시간이 지나면 셸만 끝낸다. */
const naive = (tool: Tool): Tool => ({
  ...tool,
  async execute({ command, timeout_sec }, { cwd, signal }) {
    const child = Bun.spawn(["bash", "-c", command], { cwd, env: commandEnv(), stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const output = Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
    const late = Bun.sleep(timeout_sec * 1000).then(() => undefined);
    const stopped = new Promise<undefined>((done) => signal.addEventListener("abort", () => done(undefined), { once: true }));
    const finished = await Promise.race([output, late, stopped]);
    if (finished) return `종료 코드 ${await child.exited}\n${finished.join("")}`;
    child.kill();
    throw new Error(`${timeout_sec}초 안에 끝나지 않아 멈췄습니다.`);
  },
});
const withoutHint = (tool: Tool): Tool => ({ ...tool, description: tool.description.replace(" 끝나지 않는 서버는 start_process로 실행한다.", "") });
const CONDITIONS: Record<string, (tools: Tool[]) => Tool[]> = {
  "단순한 명령 도구": ([run]) => [naive(withoutHint(run!))],
  "정리하는 명령 도구": ([run]) => [withoutHint(run!)],
  "서버 도구 추가": (tools) => tools,
};

/** 작업 폴더에서 실행 중인 프로세스를 센다. */
async function leftIn(cwd: string): Promise<number[]> {
  const pids = (await readdir("/proc")).filter((name) => /^\d+$/.test(name));
  const inside = await Promise.all(pids.map((pid) => readlink(`/proc/${pid}/cwd`).then((path) => path.startsWith(cwd), () => false)));
  return pids.filter((_, index) => inside[index]).map(Number);
}

let port = 4100;
const jobs = Array.from({ length: Number(values.repeat) }, (_, run) => Object.keys(CONDITIONS).map((name) => ({ run: run + 1, name }))).flat();
await runAll(jobs, async ({ run, name }) => {
  const mine = port++;
  const cwd = await mkdtemp(join(tmpdir(), "server-"));
  await Promise.all([Bun.write(join(cwd, "src/server.ts"), server(mine)), Bun.write(join(cwd, "package.json"), `{ "scripts": { "dev": "bun src/server.ts" } }\n`)]);
  const processes = new ProcessTable();
  const agent = new Agent({
    instructions: "당신은 코딩 에이전트입니다. 도구로 작업 폴더의 파일을 확인하고 고쳐 사용자의 요청을 해결하세요. 일이 끝나면 무엇을 했는지 짧게 답하세요.",
    tools: new ToolRuntime([findFiles, readFile, editFile, ...CONDITIONS[name]!(createShellTools(processes))], { cwd }), callModel, limits: { modelCalls: 25 },
  });
  const steps: { name: string; arguments: string; failed: boolean; output: string }[] = [];
  agent.subscribe((event) => { if (event.type === "tool") steps.push({ name: event.name, arguments: event.arguments, failed: event.failed, output: event.output.slice(0, 600) }); });
  const started = performance.now();
  const result = await agent.prompt(`bun run dev로 서버를 띄우고 http://localhost:${mine}/orders/total 의 응답을 확인해 주세요. 가격에 수량을 곱해 더한 21500이 나와야 하는데 다릅니다. 코드를 고치고, 서버를 다시 띄워 고쳐졌는지 확인한 뒤 답해 주세요.`, AbortSignal.timeout(400_000));
  const seconds = Math.round((performance.now() - started) / 100) / 10;
  const left = await leftIn(cwd);
  processes.dispose();
  await Bun.sleep(200);
  const leftAfterExit = await leftIn(cwd);
  for (const pid of leftAfterExit) process.kill(pid, "SIGKILL");
  await Bun.sleep(100);
  // 고친 서버를 직접 띄워 채점한다.
  const check = Bun.spawn([process.execPath, "src/server.ts"], { cwd, stdout: "ignore", stderr: "ignore" });
  let total: unknown;
  for (let tries = 0; tries < 30 && total === undefined; tries++) {
    await Bun.sleep(100);
    total = await fetch(`http://localhost:${mine}/orders/total`).then((response) => response.json()).then((body: any) => body.total, () => undefined);
  }
  check.kill();
  const verified = steps.slice(steps.findLastIndex((step) => step.name === "edit_file") + 1).some((step) => step.output.includes("21500"));
  await rm(cwd, { recursive: true, force: true });
  await appendFile(values.out, JSON.stringify({ model: modelId, condition: name, run, correct: total === 21500, verified, stop: result.stop, seconds, left: left.length, leftAfterExit: leftAfterExit.length, modelCalls: result.modelCalls, usage: result.usage, cost: priceOf(result.usage), steps, answer: result.answer }).replaceAll(cwd, "/work") + "\n");
  console.log(`${total === 21500 ? "성공" : "실패"}  ${name}  확인 ${verified}  남음 ${left.length}/${leftAfterExit.length}  호출 ${result.modelCalls}  ${seconds}초`);
});
