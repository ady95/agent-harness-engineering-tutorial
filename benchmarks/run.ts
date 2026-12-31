// 사용법: bun benchmarks/run.ts --repeat 5 --out reports/ch01/results.jsonl
import { appendFile, mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { createMini } from "./harnesses/mini";
import { omp } from "./harnesses/omp";
import { createOneShot } from "./harnesses/one-shot";
import { EFFORT, env, type Harness } from "./harnesses/types";
import { createWorkspace, diffFromStart, grade, listTasks, TASKS_DIR } from "./workspace";

const HARNESSES: Record<string, Harness> = {
  "one-shot": createOneShot(1),
  feedback: createOneShot(3),
  omp,
  h0: createMini(),
  "mini-write": createMini("--edit", "write"),
  "mini-patch": createMini("--edit", "patch"),
  "mini-hashline": createMini("--edit", "hashline"),
  "mini-chat": createMini("--models", "/mini-harness/models.json", "--model", "terra-chat"),
};

const { values } = parseArgs({
  options: {
    repeat: { type: "string", default: "1" },
    concurrency: { type: "string", default: "2" },
    timeout: { type: "string", default: "300" },
    task: { type: "string", multiple: true },
    harness: { type: "string", multiple: true },
    out: { type: "string", default: "results.jsonl" },
  },
});

const tasks = values.task ?? (await listTasks());
const names = values.harness ?? ["one-shot", "feedback", "omp"];
const jobs: { run: number; task: string; name: string }[] = [];
for (let run = 1; run <= Number(values.repeat); run++)
  for (const task of tasks) for (const name of names) jobs.push({ run, task, name });
// 특정 하네스가 같은 시간대에 몰리지 않도록 순서를 섞는다.
jobs.sort(() => Math.random() - 0.5);
await mkdir(dirname(values.out), { recursive: true });

async function worker() {
  for (let job = jobs.pop(); job; job = jobs.pop()) {
    const { run, task, name } = job;
    const dir = await createWorkspace(task);
    const issue = (await Bun.file(join(TASKS_DIR, task, "issue.md")).text()).trim();
    const started = performance.now();
    const result = await HARNESSES[name]!({ issue, dir, timeoutSec: Number(values.timeout) });
    const seconds = Math.round((performance.now() - started) / 100) / 10;
    const diff = await diffFromStart(task, dir);
    const { passed, output } = await grade(task, dir);
    const record = {
      time: new Date().toISOString(), model: env("OPENAI_MODEL"), effort: EFFORT,
      harness: name, task, run, passed, seconds, ...result, diff,
      failure: passed ? undefined : output.slice(-1500),
    };
    await appendFile(values.out, JSON.stringify(record) + "\n");
    console.log(`${passed ? "성공" : "실패"}  ${task}  ${name}  ${seconds}초  입력 ${result.usage.input}  출력 ${result.usage.output}${result.error ? `  ${result.error}` : ""}`);
    await rm(dir, { recursive: true, force: true });
  }
}
await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
