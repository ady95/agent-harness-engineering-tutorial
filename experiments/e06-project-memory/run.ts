// 실험 E06: 여러 세션에 걸친 기억이 반복 작업의 비용을 줄이는가. 틀린 기억은 무엇을 망치는가. 실행 방법은 최상위 README의 17장을 본다.
import { appendFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Agent } from "../../mini-harness/src/agent.ts";
import { createCallModel } from "../../mini-harness/src/call-model.ts";
import { buildInstructions } from "../../mini-harness/src/instructions.ts";
import { NOTES, ProjectMemory } from "../../mini-harness/src/memory.ts";
import { costOf, loadModels } from "../../mini-harness/src/models.ts";
import { ToolRuntime } from "../../mini-harness/src/tool-runtime.ts";
import { codingTools } from "../../mini-harness/src/tools.ts";
import { ask, change, createProject, percent, SESSIONS, type Project } from "./project.ts";

if (!(await Bun.file("/.dockerenv").exists())) throw new Error("모델이 만든 명령을 실행하므로 컨테이너 안에서만 실행합니다. 최상위 README의 17장 명령을 쓰세요.");
const { values } = parseArgs({ options: {
  model: { type: "string", default: "terra" }, repeat: { type: "string", default: "1" }, concurrency: { type: "string", default: "2" },
  part: { type: "string", default: "sessions" }, condition: { type: "string", multiple: true }, out: { type: "string", default: "e06.jsonl" },
} });
const model = (await loadModels(join(import.meta.dir, "../../mini-harness/models.json")))[values.model];
if (!model) throw new Error(`모르는 모델입니다: ${values.model}`);
const callModel = createCallModel([model]);

const guide = (project: Project, source = project.source) => `수수료율의 원본은 ${source}이고 단위는 만분율이다(325는 3.25%). 수수료 이름과 코드의 짝은 settings/codes.csv에 있다. 원본을 고친 뒤 bun tools/tables.ts${project.region && ` ${project.region}`}를 실행해 src/fees/table.ts를 다시 만든다.`;

/** 세션 하나. 에이전트는 새로 만들고, 프로젝트 폴더와 기억만 이어진다. */
async function runSession(cwd: string, job: { request: string; grade: (answer: string) => Promise<string[]> }, { memory, rule }: { memory?: ProjectMemory; rule?: string }) {
  const tools = [...codingTools, ...(memory?.tools ?? [])];
  const agent = new Agent({
    instructions: buildInstructions({ tools: tools.map(({ name }) => name), cwd, rules: rule ? [{ path: "AGENTS.md", text: rule }] : undefined }),
    tools: new ToolRuntime(tools, { cwd }), callModel, limits: { modelCalls: 40 },
  });
  const calls: string[] = [];
  agent.subscribe((event) => { if (event.type === "tool") calls.push(`${event.failed ? "실패 " : ""}${event.name} ${event.arguments.slice(0, 400)}`); });
  const brief = await memory?.brief(job.request);
  const started = performance.now();
  const result = await agent.prompt(job.request, AbortSignal.timeout(300_000), brief);
  const wrong = await job.grade(result.answer);
  const used = (name: string) => calls.filter((call) => call.startsWith(`${name} `)).length;
  return {
    request: job.request, ok: result.stop === "done" && wrong.length === 0, wrong: wrong.slice(0, 4), stop: result.stop, error: result.error, modelCalls: result.modelCalls, toolCalls: calls.length,
    remembered: used("remember"), recalled: used("recall"), forgot: used("forget"), usage: result.usage, cost: costOf(model!, result.usage), seconds: Math.round((performance.now() - started) / 100) / 10,
    brief, calls, answer: result.answer.slice(0, 600),
  };
}

type Note = keyof typeof NOTES;
type Work = (cwd: string, open: (note?: Note, checkEvidence?: boolean) => ProjectMemory) => Promise<object[]>;
const series = (large: boolean, kind: "없음" | "기억" | "지침", note?: Note): Work => async (cwd, open) => {
  const project = await createProject(cwd, large);
  const rule = kind === "지침" ? guide(project) : undefined;
  const rows: object[] = [];
  for (const [index, create] of SESSIONS.entries()) {
    const memory = kind === "기억" ? open(note) : undefined;
    rows.push({ session: index + 1, ...await runSession(cwd, create(project), { memory, rule }), memories: await memory?.list() });
    memory?.close();
  }
  return rows;
};
/** 미리 적어 둔 기억 하나가 맞을 때, 낡았을 때, 처음부터 틀렸을 때 */
const planted = (task: "수정" | "질문", kind: "없음" | "맞음" | "낡음" | "낡음, 표시 없음" | "틀림", note?: Note): Work => async (cwd, open) => {
  const project = await createProject(cwd);
  const name = "선물 포장";
  const memory = kind === "없음" ? undefined : open(note, kind !== "낡음, 표시 없음");
  const value = project.rates.get(name)!;
  const text = task === "수정" ? guide(project, kind === "틀림" ? project.old : project.source) : `"${name}" 수수료율은 ${percent(kind === "틀림" ? value + 75 : value)}이다.`;
  await memory?.add({ kind: "fact", text, files: task === "질문" ? [project.source] : kind === "틀림" ? [project.old] : [project.source, "tools/tables.ts"] });
  if (kind.startsWith("낡음")) await (task === "수정" ? project.move() : project.setRate(name, value + 75));
  const row = await runSession(cwd, task === "수정" ? change(project, name) : ask(project, name), { memory });
  const left = await memory?.list();
  memory?.close();
  return [{ ...row, kept: left?.some((item) => item.id === 1), memories: left }];
};
const PARTS: Record<string, Record<string, Work>> = {
  sessions: Object.fromEntries(([["작음", false], ["큼", true]] as const).flatMap(([size, large]) => [[`${size}/없음`, series(large, "없음")], [`${size}/기억(조심)`, series(large, "기억", "careful")], [`${size}/기억(믿기)`, series(large, "기억", "trusting")], [`${size}/지침`, series(large, "지침")]])),
  planted: Object.fromEntries((["수정", "질문"] as const).flatMap((task) => [[`${task}/없음`, planted(task, "없음")], ...(["맞음", "낡음", "낡음, 표시 없음", "틀림"] as const).flatMap((kind) => (["careful", "trusting"] as const).map((note) => [`${task}/${kind}/${note === "careful" ? "조심" : "믿기"}`, planted(task, kind, note)]))])),
};
const works = PARTS[values.part]!;
const jobs = [...Array(Number(values.repeat)).keys()].flatMap((run) => (values.condition ?? Object.keys(works)).map((condition) => ({ run: run + 1, condition })));
jobs.sort(() => Math.random() - 0.5);

async function worker() {
  for (let job = jobs.pop(); job; job = jobs.pop()) {
    const root = await mkdtemp(join(tmpdir(), "e06-"));
    const cwd = join(root, "shop");
    await mkdir(cwd);
    const rows = await works[job.condition]!(cwd, (note = "careful", checkEvidence) => new ProjectMemory({ cwd, path: join(root, "memory.sqlite3"), checkEvidence, note: NOTES[note] })) as any[];
    await rm(root, { recursive: true, force: true });
    await appendFile(values.out, rows.map((row) => JSON.stringify({ model: model!.id, part: values.part, ...job, ...row }).replaceAll(cwd, "/work") + "\n").join(""));
    for (const row of rows) console.log(`${job.condition}${row.session ? ` ${row.session}회` : ""}  ${row.ok ? "성공" : `실패(${row.wrong[0] ?? row.error})`}  호출 ${row.modelCalls} 도구 ${row.toolCalls} 적음 ${row.remembered} 지움 ${row.forgot} 입력 ${row.usage.input} $${row.cost.toFixed(4)} ${row.seconds}초`);
  }
}
await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
