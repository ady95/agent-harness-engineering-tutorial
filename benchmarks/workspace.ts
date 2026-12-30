import { cp, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const IMAGE = "harness-book:19.9.0";
export const TASKS_DIR = join(import.meta.dir, "tasks");

/** 과제의 시작 코드만 임시 폴더로 복사한다. 채점용 테스트와 정답은 넣지 않는다. */
export async function createWorkspace(task: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "harness-"));
  await cp(join(TASKS_DIR, task, "repo"), dir, { recursive: true });
  return dir;
}

/** 작업 폴더 하나만 연결한 컨테이너에서 명령을 실행한다. */
export async function runInDocker(dir: string, command: string[], options: { args?: string[]; timeoutSec?: number } = {}) {
  const name = `harness-${crypto.randomUUID()}`;
  const user = process.getuid ? ["--user", `${process.getuid()}:${process.getgid!()}`] : [];
  const proc = Bun.spawn(
    ["docker", "run", "--rm", "--name", name, ...user, "--memory", "2g", "--cpus", "2", "-e", "HOME=/tmp",
      "-v", `${dir}:/work`, ...(options.args ?? []), IMAGE, ...command],
    { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
  );
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    Bun.spawn(["docker", "kill", name], { stdout: "ignore", stderr: "ignore" });
  }, (options.timeoutSec ?? 60) * 1000);
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited,
  ]);
  clearTimeout(timer);
  return { stdout, stderr, exitCode, timedOut };
}

/** 에이전트가 무엇을 바꿨는지 나중에 확인할 수 있도록 시작 코드와의 차이를 남긴다. */
export async function diffFromStart(task: string, dir: string): Promise<string> {
  const proc = Bun.spawn(["git", "diff", "--no-index", "--no-color", join(TASKS_DIR, task, "repo"), dir], { stdout: "pipe", stderr: "ignore" });
  const diff = await new Response(proc.stdout).text();
  return diff.replaceAll(join(TASKS_DIR, task, "repo"), "").replaceAll(dir, "").slice(0, 8000);
}

/** 공개 테스트를 실행한다. 네트워크는 끊는다. */
export async function runTests(dir: string) {
  const result = await runInDocker(dir, ["bun", "test"], { args: ["--network", "none"] });
  return { passed: result.exitCode === 0, output: (result.stdout + result.stderr).trim() };
}

/** 테스트를 원본으로 되돌리고 채점용 테스트를 더해 최종 결과를 판정한다. */
export async function grade(task: string, dir: string) {
  await rm(join(dir, "tests"), { recursive: true, force: true });
  await cp(join(TASKS_DIR, task, "repo", "tests"), join(dir, "tests"), { recursive: true });
  await cp(join(TASKS_DIR, task, "hidden"), join(dir, "tests"), { recursive: true });
  return runTests(dir);
}

export async function listTasks(): Promise<string[]> {
  return (await readdir(TASKS_DIR)).sort();
}
