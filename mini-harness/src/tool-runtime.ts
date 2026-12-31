import type { ToolCall, ToolSchema } from "./provider.ts";
import { check, type ObjectSchema } from "./schema.ts";

/** read: 보기만 함, write: 작업 폴더의 파일을 바꿈, exec: 코드를 실행함 */
export type Tier = "read" | "write" | "exec";

export type Tool = {
  name: string;
  description: string;
  parameters: ObjectSchema;
  tier: Tier;
  timeoutMs?: number;
  /** 검사를 통과한 입력만 들어온다. */
  execute: (args: any, context: { cwd: string; signal: AbortSignal }) => Promise<string>;
};

export type Outcome = { text: string; failed: boolean; ran: boolean };
export type Approve = (request: { tool: Tool; args: unknown }, signal: AbortSignal) => Promise<boolean>;
/** 묻지 않고 실행할 등급. all은 모두 실행한다. */
export type ApprovalMode = "read" | "write" | "all";

const AUTO_APPROVED: Record<ApprovalMode, Tier[]> = { read: ["read"], write: ["read", "write"], all: ["read", "write", "exec"] };

/** 묻는 일을 도구 바깥에서 처리한다. 도구도 루프도 승인을 모른다. */
export function withApproval(tool: Tool, mode: ApprovalMode, approve: Approve): Tool {
  if (AUTO_APPROVED[mode].includes(tool.tier)) return tool;
  return {
    ...tool,
    // 사람이 고민하는 시간까지 제한하지 않도록 허락을 받은 뒤부터 시간을 잰다.
    timeoutMs: Infinity,
    async execute(args, context) {
      if (!(await approve({ tool, args }, context.signal)))
        throw new Error("사용자가 허락하지 않았습니다. 같은 요청을 되풀이하지 말고, 다른 방법이 없으면 왜 필요한지 설명하고 끝내세요.");
      return withTimeout(tool, args, context);
    },
  };
}

export class ToolRuntime {
  #tools = new Map<string, Tool>();
  readonly #cwd: string;
  readonly #maxOutput: number;

  constructor(tools: Tool[], { cwd, maxOutput = 50_000 }: { cwd: string; maxOutput?: number }) {
    this.#cwd = cwd;
    this.#maxOutput = maxOutput;
    for (const tool of tools) {
      if (this.#tools.has(tool.name)) throw new Error(`도구 이름이 겹칩니다: ${tool.name}`);
      this.#tools.set(tool.name, tool);
    }
  }

  schemas(): ToolSchema[] {
    return [...this.#tools.values()].map(({ name, description, parameters }) => ({ name, description, parameters }));
  }

  /** 순서를 지키면서 함께 실행해도 되는 것끼리 묶는다. 이어진 읽기만 한 묶음이 된다. */
  batches(calls: ToolCall[]): ToolCall[][] {
    const batches: ToolCall[][] = [];
    let previousIsRead = false;
    for (const call of calls) {
      const isRead = this.#tools.get(call.name)?.tier === "read";
      if (isRead && previousIsRead) batches.at(-1)!.push(call);
      else batches.push([call]);
      previousIsRead = isRead;
    }
    return batches;
  }

  /** 어떤 일이 있어도 예외를 던지지 않고 모델이 읽을 결과를 돌려준다. */
  async run(call: ToolCall, signal: AbortSignal): Promise<Outcome> {
    const refuse = (text: string): Outcome => ({ text: `오류: ${text}`, failed: true, ran: false });
    const tool = this.#tools.get(call.name);
    if (!tool) return refuse(`${call.name}은(는) 없는 도구입니다. 쓸 수 있는 도구: ${[...this.#tools.keys()].join(", ")}`);
    let args: unknown;
    try {
      args = JSON.parse(call.arguments || "{}");
    } catch (error) {
      return refuse(`입력이 올바른 JSON이 아닙니다. ${error instanceof Error ? error.message : error}`);
    }
    const problems = check(tool.parameters, args);
    if (problems.length > 0) return refuse(`입력을 고쳐서 다시 요청하세요.\n${problems.map((problem) => `- ${problem}`).join("\n")}`);

    try {
      const output = await withTimeout(tool, args, { cwd: this.#cwd, signal });
      if (signal.aborted) throw signal.reason;
      return { text: this.#shorten(output), failed: false, ran: true };
    } catch (error) {
      if (signal.aborted) return { text: "실행 도중 중단되었습니다. 일부만 처리되었을 수 있으니 상태를 확인하세요.", failed: true, ran: true };
      return { text: this.#shorten(`오류: ${error instanceof Error ? error.message : error}`), failed: true, ran: true };
    }
  }

  #shorten(text: string): string {
    if (text.length <= this.#maxOutput) return text;
    const half = Math.floor(this.#maxOutput / 2);
    return `${text.slice(0, half)}\n\n… 가운데 ${(text.length - half * 2).toLocaleString()}자를 생략했습니다 …\n\n${text.slice(-half)}`;
  }
}

/** 도구가 신호를 무시하더라도 제한 시간이 지나면 기다리지 않는다. */
async function withTimeout(tool: Tool, args: unknown, { cwd, signal }: { cwd: string; signal: AbortSignal }): Promise<string> {
  const ms = tool.timeoutMs ?? 60_000;
  if (ms === Infinity) return tool.execute(args, { cwd, signal });
  const timeout = new AbortController();
  const message = `${ms / 1000}초 안에 끝나지 않아 멈췄습니다. 일부만 처리되었을 수 있으니 상태를 확인하세요.`;
  const timer = setTimeout(() => timeout.abort(new Error(message)), ms);
  const combined = AbortSignal.any([signal, timeout.signal]);
  const stopped = Promise.withResolvers<never>();
  stopped.promise.catch(() => {});
  const stop = () => stopped.reject(combined.reason);
  combined.addEventListener("abort", stop, { once: true });
  if (combined.aborted) stop();
  try {
    const output = await Promise.race([tool.execute(args, { cwd, signal: combined }), stopped.promise]);
    // 신호를 받고 조용히 끝난 도구의 결과를 성공으로 보지 않는다.
    combined.throwIfAborted();
    return output;
  } finally {
    clearTimeout(timer);
    combined.removeEventListener("abort", stop);
  }
}
