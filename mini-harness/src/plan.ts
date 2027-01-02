import { renameSync, writeFileSync } from "node:fs";

/** todo: 할 일, done: 검사를 통과해 커밋함, blocked: 사람이 필요함 */
export type TaskStatus = "todo" | "done" | "blocked";

export type Task = {
  id: string;
  title: string;
  /** 무엇이 되면 끝인가. 사람과 모델이 읽는다. */
  done: string;
  /** 끝났는지 판정할 명령 */
  check: string;
  /** 먼저 끝나야 하는 일 */
  after?: string[];
  status: TaskStatus;
  /** 끝내지 못하고 멈춘 횟수 */
  attempts: number;
  /** 막힌 까닭이나 사람에게 묻는 말 */
  question?: string;
  /** 사람의 대답 */
  answer?: string;
  /** 지난 시도가 끝나지 못한 까닭과 통과하지 못한 것 */
  reason?: string;
  failures?: string[];
  /** 치워 둔 지난 시도(git stash) */
  saved?: string;
};

export type Plan = {
  goal: string;
  /** 하지 않을 것 */
  exclude?: string[];
  tasks: Task[];
  /** 다음 세션에 넘기는 사실. 최근 것이 뒤에 있다. */
  notes: string[];
};

const MAX_NOTES = 20;

export async function loadPlan(path: string): Promise<Plan> {
  const raw = await Bun.file(path).json();
  const fail = (message: string): never => { throw new Error(`계획 파일이 잘못되었습니다(${path}): ${message}`); };
  if (typeof raw?.goal !== "string" || !Array.isArray(raw.tasks) || raw.tasks.length === 0) fail("goal과 tasks가 필요합니다.");
  const ids = new Set<string>();
  const tasks = raw.tasks.map((task: Partial<Task>): Task => {
    const { id, title, done, check } = task;
    if (!id || !title || !done || !check) return fail("할 일마다 id, title, done, check가 필요합니다.");
    if (!/^[\w-]+$/.test(id)) fail(`id에는 영문자, 숫자, -, _만 씁니다: ${id}`);
    if (ids.has(id)) fail(`id가 겹칩니다: ${id}`);
    // 앞에 있는 일만 가리킬 수 있게 하면 서로를 기다리는 고리가 생기지 않는다.
    for (const before of task.after ?? []) if (!ids.has(before)) fail(`${id}의 after에 있는 ${before}이(가) 앞에 없습니다.`);
    ids.add(id);
    return { ...task, id, title, done, check, status: task.status ?? "todo", attempts: task.attempts ?? 0 };
  });
  return { ...raw, tasks, notes: raw.notes ?? [] };
}

/** 쓰다가 꺼져도 반만 적힌 파일이 남지 않게, 옆에 쓰고 이름을 바꾼다. */
export function savePlan(path: string, plan: Plan): void {
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, `${JSON.stringify({ ...plan, notes: plan.notes.slice(-MAX_NOTES) }, null, 2)}\n`);
  renameSync(temporary, path);
}

/** 지금 할 수 있는 첫 번째 일. 막힌 일을 기다리는 일은 건너뛴다. */
export function nextTask({ tasks }: Plan): Task | undefined {
  const done = new Set(tasks.filter(({ status }) => status === "done").map(({ id }) => id));
  return tasks.find(({ status, after = [] }) => status === "todo" && after.every((id) => done.has(id)));
}

const MARK: Record<TaskStatus, string> = { done: "[x]", todo: "[ ]", blocked: "[!]" };

export const showTasks = ({ tasks }: Plan): string => tasks.map(({ status, id, title, question }) => `- ${MARK[status]} ${id} ${title}${status === "blocked" && question ? ` (막힘: ${question})` : ""}`).join("\n");
