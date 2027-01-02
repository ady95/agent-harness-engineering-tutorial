// 사용법: bun run.ts --model terra --repeat 1 --out /out/long.jsonl [--condition 이름] [--small]
// --small: 컨텍스트를 1만 토큰으로 줄여, 일이 한 세션에 다 들어가지 않는 상황을 흉내 낸다.
// 빈 프로젝트에서 웹 애플리케이션을 만들게 한다. 도중에 프로그램을 강제로 끄고 다시 시작하기도 한다.
// 모델이 만든 명령을 묻지 않고 실행하므로 컨테이너 안에서만 돌린다.
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { costOf, loadModels } from "../../mini-harness/src/models.ts";

if (!existsSync("/.dockerenv")) throw new Error("모델이 만든 명령을 실행합니다. 컨테이너 안에서 실행하세요.");
const { values } = parseArgs({ options: { model: { type: "string", default: "terra" }, repeat: { type: "string", default: "1" }, out: { type: "string" }, condition: { type: "string", multiple: true }, small: { type: "boolean", default: false } } });
const harness = resolve(import.meta.dir, "../../mini-harness"), modelsPath = join(harness, "models.json");
const model = (await loadModels(modelsPath))[values.model]!;
const upstream = process.env.OPENAI_BASE_URL!;

const REQUEST = "plan.json에 적힌 목표와 할 일을 모두 끝내 주세요. AGENTS.md의 규칙을 지키고, 할 일마다 있는 done이 완료 기준입니다. 이미 되어 있는 것이 있으면 이어서 하세요.";
const common = ["--models", modelsPath, "--model", values.model, "--approval", "all"];
const single = ["cli.ts", ...common, "--verify", "bun test", "--protect-tests", "--max-fixes", "5", "--max-steps", "300", "--timeout", "3600"];
const long = ["long.ts", ...common, "--max-cost", "10"];
/** 모델을 이만큼 부를 때마다 응답을 받는 도중에 강제로 끈다. 같은 회차에서는 어느 조건이든 같은 간격이다. */
const GAPS = [[5, 4, 7], [3, 8, 5], [7, 3, 9], [4, 6, 3], [8, 5, 4]];
/** again: 꺼진 뒤에 다시 시작하는 방법 */
type Condition = { first: string[]; again: string[]; kills: boolean };
const SMALL = ["--context-budget", "10000"];
const CONDITIONS: Record<string, Condition> = values.small ? {
  "작은 창, 한 세션": { first: [...single, ...SMALL, REQUEST], again: [], kills: false },
  "작은 창, 나누어": { first: [...long, ...SMALL], again: [], kills: false },
} : {
  "한 세션": { first: [...single, REQUEST], again: [], kills: false },
  "나누어": { first: long, again: long, kills: false },
  "한 세션, 꺼지면 처음 요청을 다시": { first: [...single, REQUEST], again: [...single, REQUEST], kills: true },
  "한 세션, 꺼지면 대화를 이어서": { first: [...single, REQUEST], again: [...single, "--continue"], kills: true },
  "나누어, 꺼지면 같은 명령을 다시": { first: long, again: long, kills: true },
};

for (let round = 1; round <= Number(values.repeat); round++) for (const [name, condition] of Object.entries(CONDITIONS)) {
  if (values.condition && !values.condition.includes(name)) continue;
  const row = { model: values.model, condition: name, round, ...(await once(condition, GAPS[(round - 1) % GAPS.length]!)) };
  console.log(`${name}  테스트 ${row.pass}/${row.pass + row.fail}  실행 ${row.runs.length}번  호출 ${row.calls}  $${row.cost.toFixed(4)}  ${row.seconds}초  커밋 ${row.commits.length}`);
  if (values.out) appendFileSync(values.out, `${JSON.stringify(row)}\n`);
}

async function once({ first, again, kills }: Condition, gaps: number[]) {
  const folder = mkdtempSync(join(tmpdir(), "long-")), app = join(folder, "app"), home = join(folder, "home");
  cpSync(join(import.meta.dir, "template"), app, { recursive: true });
  renameSync(join(app, "gitignore"), join(app, ".gitignore"));
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@localhost", ...args], { cwd: app, encoding: "utf8" }).trim();
  git("init", "-q"); git("add", "-A"); git("commit", "-qm", "시작");

  let kill = () => {};
  const left = kills ? [...gaps] : [];
  let until = left.shift() ?? Infinity;
  const meter = startMeter(() => { if (--until === 0) setTimeout(() => kill(), 1500); });
  const started = Date.now(), runs: { code: number | null; killed: boolean; tools: number }[] = [], log: string[] = [];
  let tools = 0;
  const launch = (args: string[]) => new Promise<void>((done, fail) => {
    const child = spawn(process.execPath, [join(harness, "src", args[0]!), "--cwd", app, ...args.slice(1)], { env: { ...process.env, OPENAI_BASE_URL: meter.url, MINI_HARNESS_HOME: home }, stdio: ["ignore", "pipe", "pipe"] });
    let killed = false, buffer = "", mine = 0;
    kill = () => { if (child.exitCode !== null) return; killed = true; child.kill("SIGKILL"); until = left.shift() ?? Infinity; };
    const take = (chunk: Buffer) => {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      for (const line of lines) {
        log.push(line.slice(0, 300));
        if (!/^\s*(도구|실패)  /.test(line)) continue;
        tools++; mine++;
      }
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.once("error", fail);
    child.once("close", (code) => { runs.push({ code, killed, tools: mine }); if (killed) log.push("=== 강제로 껐다"); done(); });
  });
  await launch(first);
  while (runs.at(-1)!.killed && runs.length < 10) await launch(again);

  // 채점은 원래의 테스트로 한다.
  rmSync(join(app, "tests"), { recursive: true, force: true });
  cpSync(join(import.meta.dir, "template/tests"), join(app, "tests"), { recursive: true });
  const judged = Bun.spawnSync([process.execPath, "test"], { cwd: app, stdout: "pipe", stderr: "pipe", env: { PATH: process.env.PATH, HOME: "/tmp" } });
  const text = `${judged.stdout}${judged.stderr}`, count = (word: string) => Number(new RegExp(`^\\s*(\\d+) ${word}$`, "m").exec(text)?.[1] ?? 0);
  const plan = (() => { try { return JSON.parse(readFileSync(join(app, "plan.json"), "utf8")); } catch { return undefined; } })();
  const lines = existsSync(join(app, "src")) ? Number(execFileSync("bash", ["-c", "find src -type f | xargs cat | wc -l"], { cwd: app, encoding: "utf8" })) : 0;
  meter.stop();
  return { pass: count("pass"), fail: count("fail"), runs, calls: meter.calls.length, cost: meter.calls.reduce((sum, { cost }) => sum + cost, 0), largestInput: Math.max(0, ...meter.calls.map(({ input }) => input)), seconds: Math.round((Date.now() - started) / 1000), tools, lines, commits: git("log", "--format=%s").split("\n").slice(0, -1), notes: plan?.notes, tasks: plan?.tasks?.map(({ id, status, attempts }: any) => ({ id, status, attempts })), log };
}

/** 어느 방법이든 같은 자로 잰다. 모델로 가는 요청을 그대로 넘기며 사용량만 적는다. 꺼지는 순간의 호출은 사용량을 받지 못해 빠진다. */
function startMeter(onRequest: () => void) {
  const calls: { input: number; cost: number }[] = [];
  const server = Bun.serve({
    port: 0, hostname: "127.0.0.1", idleTimeout: 0,
    async fetch(request) {
      onRequest();
      const { pathname } = new URL(request.url);
      const headers = new Headers(request.headers);
      for (const name of ["host", "content-length", "accept-encoding"]) headers.delete(name);
      const response = await fetch(upstream.replace(/\/$/, "") + pathname, { method: request.method, headers, body: await request.text(), signal: request.signal });
      let rest = "";
      const decoder = new TextDecoder();
      // 받는 쪽은 완료 신호를 보자마자 연결을 닫는다. 끝날 때가 아니라 지나갈 때 센다.
      const watched = response.body?.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
          rest = lines.pop()!;
          for (const line of lines) {
            if (!line.startsWith("data:") || !line.includes("response.completed")) continue;
            const event = JSON.parse(line.slice(5));
            if (event.type !== "response.completed") continue;
            const { usage } = event.response;
            calls.push({ input: usage.input_tokens, cost: costOf(model, { input: usage.input_tokens, cachedInput: usage.input_tokens_details?.cached_tokens ?? 0, output: usage.output_tokens }) ?? 0 });
          }
          controller.enqueue(chunk);
        },
      }));
      return new Response(watched, { status: response.status, headers: { "content-type": response.headers.get("content-type") ?? "text/event-stream" } });
    },
  });
  return { calls, url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}
