import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { loadPlan, nextTask, savePlan, showTasks, type Plan, type Task } from "./plan.ts";
import type { Tool } from "./tool-runtime.ts";
import type { WorkTree } from "./work-tree.ts";

export type SessionEnd = {
  /** done: 검사를 통과함, unfinished: 통과하지 못했거나 한도에 닿음, error: 모델을 부르지 못함, aborted: 사용자가 멈춤 */
  stop: "done" | "unfinished" | "error" | "aborted";
  reason: string;
  /** 통과하지 못한 것들의 이름. 지난번과 같은지 견준다. */
  failures: string[];
  /** 모델이 고칠 수 없다며 남긴 설명. 있으면 되풀이하지 않고 사람에게 넘긴다. */
  gaveUp?: string;
};
export type SessionInput = {
  task: Task;
  request: string;
  checks: string[];
  tools: Tool[];
  /** 질문이 나와 멈춰야 할 때 알린다. */
  signal: AbortSignal;
  /** 모델을 부를 때마다 쓴 돈을 알린다. 도중에 꺼져도 잃지 않기 위해서다. */
  spend(cost: number): void;
};
export type LongRunEvent =
  | { type: "recover"; task: string; text: string }
  | { type: "start"; task: Task; session: number }
  | { type: "finish"; task: Task; stop: SessionEnd["stop"] | "asked"; reason: string; cost: number };

/** 프로그램이 꺼져도 남는 기록. 지금 누가 무엇을 하고 있는가. */
type Current = { pid: number; task?: string; start?: string; cost: number };
export type LongRunResult = { stop: "done" | "blocked" | "budget" | "sessions" | "error" | "aborted"; reason: string; sessions: number; spent: number };

export class LongRun {
  readonly #current: string;
  readonly #history: string;
  readonly #name: string;
  #now: Current = { pid: process.pid, cost: 0 };

  private constructor(readonly plan: Plan, readonly path: string, readonly tree: WorkTree) {
    mkdirSync(tree.folder, { recursive: true });
    this.#current = join(tree.folder, "current.json");
    this.#history = join(tree.folder, "sessions.jsonl");
    this.#name = relative(tree.cwd, path).replaceAll("\\", "/");
  }

  static async open(path: string, tree: WorkTree): Promise<LongRun> {
    return new LongRun(await loadPlan(path), path, tree);
  }

  get spent(): number {
    const lines = existsSync(this.#history) ? readFileSync(this.#history, "utf8").split("\n").filter(Boolean) : [];
    return lines.reduce((sum, line) => sum + JSON.parse(line).cost, 0);
  }

  /** 막힌 일에 답한다. 다음에 실행하면 처음부터 다시 한다. */
  answer(id: string, text: string): void {
    const task = this.plan.tasks.find((item) => item.id === id);
    if (task?.status !== "blocked") throw new Error(`막혀 있는 일이 아닙니다: ${id}`);
    Object.assign(task, { status: "todo", attempts: 0, answer: text });
    this.#save(`대답: ${task.title}`);
  }

  async run({ work, check, maxAttempts = 3, maxSessions = Infinity, maxCost = Infinity, report = () => {}, signal = new AbortController().signal }: {
    work(input: SessionInput): Promise<SessionEnd>;
    /** 모델 없이 검사만 한다. */
    check(checks: string[]): Promise<boolean>;
    maxAttempts?: number; maxSessions?: number; maxCost?: number;
    report?(event: LongRunEvent): void;
    signal?: AbortSignal;
  }): Promise<LongRunResult> {
    const left = this.#acquire();
    let sessions = 0;
    const end = (stop: LongRunResult["stop"], reason: string): LongRunResult => ({ stop, reason, sessions, spent: this.spent });
    try {
      let recovered = await this.#recover(left, check, report);
      while (true) {
        const task = nextTask(this.plan);
        if (!task) {
          const waiting = this.plan.tasks.filter(({ status }) => status !== "done");
          return waiting.length === 0 ? end("done", "모두 끝냈습니다.") : end("blocked", `사람의 대답이 필요한 일이 있습니다.\n${showTasks(this.plan)}`);
        }
        if (signal.aborted) return end("aborted", "멈췄습니다.");
        if (sessions >= maxSessions) return end("sessions", `세션 한도 ${maxSessions}번에 닿았습니다.`);
        if (this.spent >= maxCost) return end("budget", `전체 비용 한도 $${maxCost}에 닿았습니다.`);

        sessions++;
        const start = this.tree.head, branch = this.tree.branch;
        this.#mark({ pid: process.pid, task: task.id, start, cost: 0 });
        report({ type: "start", task, session: sessions });
        const asking = new AbortController();
        const handed: { notes: string[]; question?: string } = { notes: [] };
        const result = await work({
          task, checks: this.#checks(task), request: this.#brief(task, recovered),
          tools: handoverTools(handed, () => asking.abort(new Error("사람에게 물어볼 것이 있어 멈췄습니다."))),
          signal: AbortSignal.any([signal, asking.signal]),
          spend: (cost) => this.#mark({ ...this.#now, cost: this.#now.cost + cost }),
        });
        recovered = "";
        if (this.tree.branch !== branch) throw new Error(`일하는 동안 가지가 ${branch}에서 ${this.tree.branch}(으)로 바뀌었습니다. 직접 확인하세요.`);
        this.tree.foldInto(start);
        this.plan.notes.push(...handed.notes.map((note) => `${task.id}: ${note}`));
        // 못 하겠다는 설명도 질문으로 다룬다. 새 세션에 같은 것을 또 시켜도 같은 답이 나온다.
        const question = handed.question ?? result.gaveUp;
        const stop = question && result.stop !== "done" ? "asked" : result.stop;
        report({ type: "finish", task, stop, reason: question ?? result.reason, cost: this.#now.cost });
        this.#settle(task, stop, question ?? result.reason, result.failures, maxAttempts);
        this.#log(stop);
        if (stop === "error" || stop === "aborted") return end(stop, result.reason);
      }
    } finally {
      rmSync(this.#current, { force: true });
      // 사용자가 멈춘 일은 다음에 이어야 하므로 누구의 것인지 남긴다.
      if (this.#now.task && this.tree.changes(this.#name).length > 0) this.#mark({ ...this.#now, pid: 0, cost: 0 });
    }
  }

  /** 세션의 결과를 계획에 반영한다. */
  #settle(task: Task, stop: SessionEnd["stop"] | "asked", reason: string, failures: string[], maxAttempts: number) {
    if (stop === "done") return this.#complete(task);
    // 모델을 부르지 못한 것은 이 일이 어려워서가 아니다. 횟수에 넣지 않고 하던 것도 그대로 둔다.
    if (stop === "error" || stop === "aborted") return this.#save(`진행 기록: ${task.title}`);
    if (stop !== "asked") task.attempts++;
    const same = failures.length > 0 && JSON.stringify(failures) === JSON.stringify(task.failures);
    const block = stop === "asked" || task.attempts >= maxAttempts;
    task.failures = failures;
    task.reason = reason;
    if (block) Object.assign(task, { status: "blocked", question: stop === "asked" ? reason : `${task.attempts}번 했지만 끝내지 못했습니다. ${reason}` });
    // 지난번과 똑같이 막혔으면 그 길을 버리고 새로 시작한다. 나아지고 있으면 이어서 한다.
    if (block || same) {
      const saved = this.tree.changes(this.#name).length > 0 ? this.#setAside(task) : undefined;
      if (saved) task.saved = saved;
    }
    this.#save(`${block ? "막힘" : "진행 기록"}: ${task.title}`);
  }

  /** 코드와 "끝냄" 표시를 커밋 하나에 담는다. 둘 가운데 하나만 남는 일이 없다. */
  #complete(task: Task) {
    for (const key of ["question", "failures", "reason", "saved"] as const) delete task[key];
    task.status = "done";
    savePlan(this.path, this.plan);
    this.tree.commitAll(`${task.title}\n\nTask: ${task.id}`);
    this.#now.task = undefined;
  }

  #setAside(task: Task) {
    // 계획은 치우지 않는다. 메모리에 있는 것을 곧 다시 쓴다.
    return this.tree.setAside(`mini-harness ${task.id} ${task.attempts}번째 시도`);
  }

  #save(message: string) {
    savePlan(this.path, this.plan);
    this.tree.commitOnly(this.#name, message);
  }

  /** 지난번에 하다가 만 것을 살핀다. 누가 바꾼 것인지 모르는 파일이 있으면 시작하지 않는다. */
  async #recover(left: Current | undefined, check: (checks: string[]) => Promise<boolean>, report: (event: LongRunEvent) => void): Promise<string> {
    if (left?.cost) { this.#now = { ...left }; this.#log("interrupted"); }
    const last = this.plan.tasks.find(({ id }) => id === left?.task);
    if (last && left?.start) {
      // 계획에 "끝냄"을 적고 커밋하기 직전에 꺼졌다. 검사는 이미 통과했으므로 커밋만 하면 된다.
      if (last.status === "done" && this.tree.head === left.start) {
        report({ type: "recover", task: last.id, text: "검사까지 통과하고 커밋하기 직전에 꺼졌습니다. 커밋합니다." });
        this.#complete(last);
        return "";
      }
      if (last.status === "todo") this.tree.foldInto(left.start);
    }
    const task = last?.status === "todo" ? last : undefined;
    const files = this.tree.changes(this.#name);
    if (files.length === 0) return "";
    if (!task) throw new Error(`커밋하지 않은 파일이 있습니다. 직접 바꾼 것이면 커밋하거나 치운 뒤 다시 시작하세요: ${files.slice(0, 5).join(", ")}`);
    // 일은 끝냈는데 커밋하기 직전에 꺼졌을 수 있다. 모델을 부르기 전에 확인한다.
    if (await check(this.#checks(task))) {
      report({ type: "recover", task: task.id, text: "꺼지기 전에 이미 끝낸 일이었습니다. 검사를 통과해 커밋합니다." });
      this.#complete(task);
      return "";
    }
    report({ type: "recover", task: task.id, text: `하다가 만 파일 ${files.length}개에서 잇습니다.` });
    // 스스로 멈춘 것이면 남은 파일을 #brief가 알려 준다.
    if (left?.pid === 0) return "";
    return `앞선 세션이 이 일을 하다가 갑자기 꺼졌습니다. 아래 파일은 그때까지 바꾼 것이며, 쓰다 만 것일 수 있습니다. 먼저 살펴보고, 쓸 만하면 이어서 하세요.\n${files.slice(0, 30).map((file) => `- ${file}`).join("\n")}`;
  }

  /** 지금까지 끝낸 일의 검사도 함께 한다. 새 일이 옛 일을 망가뜨리면 끝난 것이 아니다. */
  #checks(task: Task): string[] {
    return [...new Set([...this.plan.tasks.filter(({ status }) => status === "done").map(({ check }) => check), task.check])];
  }

  /** 새 세션은 아무것도 모른다. 필요한 것을 첫 요청에 모두 담는다. */
  #brief(task: Task, recovered: string): string {
    const { goal, exclude = [], notes } = this.plan;
    const files = recovered ? [] : this.tree.changes(this.#name);
    const parts = [
      `# 이번에 할 일: ${task.title}\n${task.done}\n\n이 일만 하세요. 마쳤다고 하면 하네스가 검사를 실행하고, 통과하면 커밋합니다. 직접 커밋하거나 ${this.#name}을(를) 고치지 마세요.`,
      `# 전체 목표\n${goal}${exclude.length > 0 ? `\n하지 않는 것: ${exclude.join(", ")}` : ""}`,
      `# 진행 상황\n${showTasks(this.plan)}\n\n최근 커밋:\n${this.tree.log(8)}`,
      notes.length > 0 && `# 앞선 세션이 남긴 말\n${notes.map((note) => `- ${note}`).join("\n")}`,
      task.answer && `# 사용자의 대답\n물은 것: ${task.question}\n대답: ${task.answer}`,
      recovered && `# 하다가 만 일\n${recovered}`,
      task.attempts > 0 && `# 지난 시도\n${task.attempts}번 했지만 끝내지 못했습니다. ${task.reason ?? ""}${task.failures?.length ? `\n통과하지 못한 것:\n${task.failures.slice(0, 20).map((name) => `- ${name}`).join("\n")}` : ""}`,
      files.length > 0 && `지난 시도에서 바꾼 파일이 그대로 있습니다. 이어서 고치세요.\n${files.slice(0, 30).map((file) => `- ${file}`).join("\n")}`,
      task.saved && `지난 시도의 변경은 치워 두었습니다. 다른 방법을 찾으세요. 필요하면 git stash show -p ${task.saved}(으)로 볼 수 있습니다.`,
    ];
    return parts.filter(Boolean).join("\n\n");
  }

  #mark(current: Current) {
    this.#now = current;
    writeFileSync(`${this.#current}.tmp`, JSON.stringify(current));
    renameSync(`${this.#current}.tmp`, this.#current);
  }

  #log(stop: string) {
    const { task, cost } = this.#now;
    appendFileSync(this.#history, `${JSON.stringify({ time: new Date().toISOString(), task, stop, cost })}\n`);
    this.#now.cost = 0;
  }

  /** 같은 저장소에서 둘이 함께 일하지 못하게 한다. 지난번에 꺼진 것이 남긴 기록은 돌려준다. */
  #acquire(): Current | undefined {
    const left = existsSync(this.#current) ? (JSON.parse(readFileSync(this.#current, "utf8")) as Current) : undefined;
    if (left && left.pid > 0 && left.pid !== process.pid && alive(left.pid)) throw new Error(`다른 프로그램(프로세스 ${left.pid})이 이 저장소에서 일하고 있습니다.`);
    this.#now = { pid: process.pid, task: left?.task, start: left?.start, cost: 0 };
    this.#mark({ ...this.#now, cost: left?.cost ?? 0 });
    return left;
  }
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}

function handoverTools(handed: { notes: string[]; question?: string }, stop: () => void): Tool[] {
  const text = (description: string) => ({ type: "string", description }) as const;
  return [
    {
      name: "hand_over",
      description: "다음 세션에 넘길 사실을 적는다. 다음 세션은 이 대화를 보지 못한다. 코드를 읽어서는 알기 어려운 것(정한 것과 이유, 실패한 방법, 실행하는 법)만 한 문장으로 적는다.",
      parameters: { type: "object", properties: { note: text("넘길 사실 한 문장") }, required: ["note"], additionalProperties: false },
      tier: "read",
      async execute({ note }) {
        handed.notes.push(note.replace(/\s+/g, " ").trim().slice(0, 300));
        return "적었습니다.";
      },
    },
    {
      name: "ask_user",
      description: "사람만 정할 수 있는 것을 묻고 이 일을 멈춘다. 계정이나 돈이 필요할 때, 요구가 서로 어긋날 때, 되돌리기 어려운 선택일 때만 쓴다. 코드와 문서로 알 수 있거나 흔한 방법이 있으면 묻지 말고 정한 뒤 hand_over로 남긴다.",
      parameters: { type: "object", properties: { question: text("무엇을 정해야 하는지, 고를 수 있는 것과 추천") }, required: ["question"], additionalProperties: false },
      tier: "read",
      async execute({ question }) {
        handed.question = question.trim().slice(0, 1000);
        stop();
        return "물었습니다. 이 일은 대답을 받은 뒤 다시 합니다.";
      },
    },
  ];
}
