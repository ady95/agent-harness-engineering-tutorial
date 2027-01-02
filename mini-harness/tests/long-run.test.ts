import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LongRun, type LongRunEvent, type SessionEnd, type SessionInput } from "../src/long-run.ts";
import { loadPlan } from "../src/plan.ts";
import { WorkTree } from "../src/work-tree.ts";

let cwd = "";
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8" }).trim();
const put = (name: string, text: string) => writeFileSync(join(cwd, name), text);
const planPath = () => join(cwd, "plan.json");
const marker = () => join(cwd, ".git/mini-harness/current.json");
const open = () => LongRun.open(planPath(), new WorkTree(cwd));
const status = async () => (await loadPlan(planPath())).tasks.map(({ id, status }) => `${id}:${status}`).join(" ");
const DONE: SessionEnd = { stop: "done", reason: "", failures: [] };
const failed = (...failures: string[]): SessionEnd => ({ stop: "unfinished", reason: "통과하지 못했습니다.", failures });
/** 검사 대신, 일의 이름과 같은 파일이 있으면 통과로 본다. */
const check = async (checks: string[]) => checks.every((name) => existsSync(join(cwd, name)));
const finish = async ({ task }: SessionInput) => { put(task.check, "끝"); return DONE; };

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "long-"));
  put("plan.json", JSON.stringify({ goal: "앱", tasks: [{ id: "a", title: "가", done: "가가 된다", check: "a.txt" }, { id: "b", title: "나", done: "나가 된다", check: "b.txt", after: ["a"] }, { id: "c", title: "다", done: "다가 된다", check: "c.txt" }] }));
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "시작");
});
afterEach(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 3 }));

test("일마다 새 세션을 열고, 코드와 진행 표시를 커밋 하나에 담는다", async () => {
  const requests: string[] = [];
  const result = await (await open()).run({ check, work: async (input) => {
    requests.push(input.request);
    if (input.task.id === "a") await input.tools[0]!.execute({ note: "포트는 3000" }, { cwd, signal: input.signal });
    input.spend(0.5);
    return finish(input);
  } });
  expect(result).toMatchObject({ stop: "done", sessions: 3, spent: 1.5 });
  expect(git("log", "--format=%s").split("\n")).toEqual(["다", "나", "가", "시작"]);
  expect(git("show", "--name-only", "--format=", "HEAD~1").split("\n").sort()).toEqual(["b.txt", "plan.json"]);
  expect(git("status", "--porcelain")).toBe("");
  expect(requests[1]).toContain("a: 포트는 3000");
  expect(requests[1]).toContain("[x] a 가");
  expect(existsSync(marker())).toBe(false);
});

test("끝낸 일의 검사도 계속 함께 한다", async () => {
  const checks: string[][] = [];
  await (await open()).run({ check, work: async (input) => { checks.push(input.checks); return finish(input); } });
  expect(checks).toEqual([["a.txt"], ["a.txt", "b.txt"], ["a.txt", "b.txt", "c.txt"]]);
});

test("일하다 꺼지면 남은 파일에서 잇고, 그때까지 쓴 돈도 센다", async () => {
  put("half.txt", "쓰다 만 것");
  const start = git("rev-parse", "HEAD");
  new WorkTree(cwd);
  await (await open()).run({ check, work: finish, maxSessions: 0 }).catch(() => {});
  writeFileSync(marker(), JSON.stringify({ pid: 999_999_999, task: "a", start, cost: 0.25 }));
  let request = "";
  const result = await (await open()).run({ check, maxSessions: 1, work: async (input) => { request = input.request; return finish(input); } });
  expect(request).toContain("갑자기 꺼졌습니다");
  expect(request).toContain("half.txt");
  expect(result.spent).toBe(0.25);
});

test("끝냈는데 커밋 전에 꺼졌으면 모델을 부르지 않고 커밋한다", async () => {
  await (await open()).run({ check, work: finish, maxSessions: 0 });
  put("a.txt", "끝");
  writeFileSync(marker(), JSON.stringify({ pid: 999_999_999, task: "a", start: git("rev-parse", "HEAD"), cost: 0 }));
  const events: LongRunEvent[] = [];
  const result = await (await open()).run({ check, work: finish, maxSessions: 0, report: (event) => events.push(event) });
  expect(result.sessions).toBe(0);
  expect(events.map(({ type }) => type)).toEqual(["recover"]);
  expect(await status()).toBe("a:done b:todo c:todo");
  expect(git("status", "--porcelain")).toBe("");
});

test("계획에 끝냄을 적고 커밋하기 전에 꺼져도 잃지 않는다", async () => {
  await (await open()).run({ check, work: finish, maxSessions: 0 });
  put("a.txt", "끝");
  const plan = await loadPlan(planPath());
  plan.tasks[0]!.status = "done";
  put("plan.json", JSON.stringify(plan));
  writeFileSync(marker(), JSON.stringify({ pid: 999_999_999, task: "a", start: git("rev-parse", "HEAD"), cost: 0 }));
  await (await open()).run({ check, work: finish, maxSessions: 0 });
  expect(git("log", "-1", "--format=%s")).toBe("가");
  expect(git("status", "--porcelain")).toBe("");
});

test("누가 바꿨는지 모르는 파일이 있거나 다른 프로그램이 일하고 있으면 시작하지 않는다", async () => {
  put("mine.txt", "내가 쓰던 것");
  await expect((await open()).run({ check, work: finish })).rejects.toThrow("커밋하지 않은 파일");
  expect(readFileSync(join(cwd, "mine.txt"), "utf8")).toBe("내가 쓰던 것");
  writeFileSync(marker(), JSON.stringify({ pid: process.ppid, cost: 0 }));
  await expect((await open()).run({ check, work: finish })).rejects.toThrow("다른 프로그램");
});

test("나아지면 이어서 하고, 똑같이 막히면 치우고 새로 하고, 그래도 안 되면 다른 일로 넘어간다", async () => {
  const seen: string[] = [];
  const results = [failed("x", "y"), failed("x"), failed("x")];
  const result = await (await open()).run({ check, maxAttempts: 4, work: async (input) => {
    if (input.task.id !== "a") return finish(input);
    seen.push(existsSync(join(cwd, "try.txt")) ? "이어서" : "새로");
    put("try.txt", `${seen.length}`);
    return results[seen.length - 1] ?? failed("z");
  } });
  expect(seen).toEqual(["새로", "이어서", "이어서", "새로"]);
  expect(result.stop).toBe("blocked");
  // b는 a를 기다리므로 하지 못하고, c는 한다.
  expect(await status()).toBe("a:blocked b:todo c:done");
  expect(git("stash", "list").split("\n")).toHaveLength(2);
  expect(git("status", "--porcelain")).toBe("");
});

test("사람에게 물으면 그 일만 멈추고, 대답하면 대답을 들고 다시 한다", async () => {
  const ask = async (input: SessionInput): Promise<SessionEnd> => {
    if (input.task.id !== "a") return finish(input);
    await input.tools[1]!.execute({ question: "결제는 어디로?" }, { cwd, signal: input.signal });
    expect(input.signal.aborted).toBe(true);
    return { stop: "aborted", reason: "", failures: [] };
  };
  expect((await (await open()).run({ check, work: ask })).stop).toBe("blocked");
  (await open()).answer("a", "하지 않는다");
  let request = "";
  const result = await (await open()).run({ check, work: async (input) => { request ||= input.request; return finish(input); } });
  expect(result.stop).toBe("done");
  expect(request).toContain("대답: 하지 않는다");
});

test("고칠 수 없다고 설명하면 되풀이하지 않고 그 설명을 사람에게 넘긴다", async () => {
  let tries = 0;
  await (await open()).run({ check, work: async (input) => {
    if (input.task.id !== "a") return finish(input);
    tries++;
    return { ...failed("x"), gaveUp: "요구와 테스트가 어긋납니다." };
  } });
  expect(tries).toBe(1);
  expect((await loadPlan(planPath())).tasks[0]).toMatchObject({ status: "blocked", question: "요구와 테스트가 어긋납니다." });
});

test("모델을 부르지 못한 것은 횟수에 넣지 않고, 하던 파일도 둔다", async () => {
  const broken = await (await open()).run({ check, work: async () => { put("half.txt", "1"); return { stop: "error", reason: "연결 실패", failures: [] }; } });
  expect(broken.stop).toBe("error");
  expect((await loadPlan(planPath())).tasks[0]!.attempts).toBe(0);
  let request = "";
  await (await open()).run({ check, maxSessions: 1, work: async (input) => { request = input.request; return finish(input); } });
  expect(request).toContain("half.txt");
});

test("전체 비용 한도는 다시 실행해도 이어진다", async () => {
  const work = async (input: SessionInput) => { input.spend(1); return finish(input); };
  expect((await (await open()).run({ check, work, maxCost: 2 })).stop).toBe("budget");
  const again = await (await open()).run({ check, work, maxCost: 2 });
  expect(again).toMatchObject({ stop: "budget", sessions: 0, spent: 2 });
});

test("모델이 스스로 커밋하거나 계획을 고쳐도 하네스의 기록이 남는다", async () => {
  await (await open()).run({ check, maxSessions: 1, work: async (input) => {
    await finish(input);
    put("plan.json", "{}");
    git("add", "-A");
    git("commit", "-qm", "내 맘대로");
    return DONE;
  } });
  expect(git("log", "--format=%s").split("\n")).toEqual(["가", "시작"]);
  expect(await status()).toBe("a:done b:todo c:todo");
});
