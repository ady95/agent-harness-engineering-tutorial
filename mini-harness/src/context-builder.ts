import { cut } from "./output-view.ts";
import { toolCallsOf, type Message, type ModelRequest, type ToolCall, type ToolResult } from "./provider.ts";
import type { Tool } from "./tool-runtime.ts";

/** 토큰 수의 어림값. 한글은 글자마다 약 0.85, 나머지는 네 글자에 1로 센다. 숫자가 많으면 실제보다 적게 나온다. */
export function estimate(text: string): number {
  const hangul = text.match(/[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/g)?.length ?? 0;
  return Math.ceil(hangul * 0.85 + (text.length - hangul) / 4);
}

export const KINDS = ["시스템 프롬프트", "도구 설명", "사용자", "모델의 답과 요청", "도구 결과"] as const;
export type Breakdown = Record<(typeof KINDS)[number], number>;
type Request = Pick<ModelRequest, "instructions" | "messages" | "tools">;

export const sizeOf = (message: Message): number =>
  estimate(message.role !== "assistant" ? message.text : message.content.map((part) => (part.type === "text" ? part.text : part.name + part.arguments)).join("\n"));

/** 이번 요청의 토큰이 어디에 쓰이는지 나누어 센다. */
export function measure({ instructions, messages, tools }: Request): Breakdown {
  const sum = (role: Message["role"]) => messages.reduce((total, message) => total + (message.role === role ? sizeOf(message) : 0), 0);
  return { "시스템 프롬프트": estimate(instructions), "도구 설명": estimate(JSON.stringify(tools)), "사용자": sum("user"), "모델의 답과 요청": sum("assistant"), "도구 결과": sum("tool") };
}
export const totalOf = (breakdown: Breakdown): number => Object.values(breakdown).reduce((sum, value) => sum + value, 0);

export class ContextFullError extends Error {}

const MIN_SIZE = 100;
/** 파일을 다룰 때 붙인 지침은 결과를 치워도 남긴다. 다시 붙지 않기 때문이다. */
export const RULES = /\n\n\[[^\]\n]*프로젝트 지침입니다\.[^\]\n]*\]\n<rules path=[\s\S]*$/;
const EDITS = new Set(["edit_file", "write_file"]);

export type ContextOptions = {
  /** 한 번의 요청에 넣을 입력 토큰의 한도(어림값) */
  budget: number;
  /** 넘치면 예산의 이 비율까지 한꺼번에 줄인다. 조금씩 자주 줄이면 캐시가 매번 깨진다. */
  target?: number;
  /** 예산의 이 비율만큼 최근 결과는 먼저 남긴다. */
  protect?: number;
  /** 치웠다는 것을 대화 끝에도 알린다. 치운 자리의 안내만으로는 모델이 지나치고 값을 지어내기도 한다. */
  announce?: boolean;
  /** 비운 뒤에도 예산의 이 비율을 넘으면 모자란 것으로 본다. 겨우 맞추면 금방 다시 넘친다. */
  enough?: number;
};

/** 대화 원본은 그대로 두고, 모델에게 보낼 모습만 예산에 맞춘다. */
export class ContextBuilder {
  readonly budget: number;
  readonly #target: number;
  readonly #protect: number;
  readonly #announce: boolean;
  readonly #enough: number;
  /** 치운 결과의 자리에 넣을 글. 한 번 치운 것은 계속 같은 글로 보내 앞부분이 바뀌지 않게 한다. */
  readonly #removed = new Map<string, string>();
  /** 어떤 메시지 뒤에 어떤 알림을 넣었는지. 다음 요청에도 같은 자리에 넣는다. */
  readonly #alerts = new Map<Message, string>();
  readonly #stored: { call: ToolCall; text: string }[] = [];
  /** 지금까지 보낸 요청을 모두 더한 항목별 토큰 */
  readonly spent: Breakdown = { "시스템 프롬프트": 0, "도구 설명": 0, "사용자": 0, "모델의 답과 요청": 0, "도구 결과": 0 };
  last?: Breakdown;
  trims = 0;

  constructor({ budget, target = 0.6, protect = 0.25, announce = true, enough = 1 }: ContextOptions) {
    this.budget = budget;
    this.#target = budget * target;
    this.#protect = budget * protect;
    this.#announce = announce;
    this.#enough = budget * enough;
  }

  get removed(): number {
    return this.#removed.size;
  }

  build(request: Request): Message[] {
    let messages = this.#view(request.messages);
    let breakdown = measure({ ...request, messages });
    if (totalOf(breakdown) > this.budget) {
      this.trims++;
      const before = this.#stored.length;
      // 최근 결과를 남기고도 넘치면, 모델이 아직 보지 못한 마지막 결과만 남긴다.
      for (const protect of [this.#protect, 0]) {
        this.#trim(request.messages, totalOf(breakdown) - this.#target, protect);
        if (this.#announce && this.#stored.length > before) this.#alerts.set(request.messages.at(-1)!, this.#alert(before));
        messages = this.#view(request.messages);
        breakdown = measure({ ...request, messages });
        if (totalOf(breakdown) <= this.#enough) break;
      }
      if (totalOf(breakdown) > this.#enough) throw new ContextFullError(`컨텍스트가 예산을 넘었습니다. 도구 결과를 치워도 약 ${totalOf(breakdown).toLocaleString()}토큰이고 예산은 ${this.budget.toLocaleString()}토큰입니다.`);
    }
    for (const kind of KINDS) this.spent[kind] += breakdown[kind];
    this.last = breakdown;
    return messages;
  }

  #view(messages: Message[]): Message[] {
    return messages.flatMap((message): Message[] => {
      const shown = message.role === "tool" && this.#removed.has(message.callId) ? { ...message, text: this.#removed.get(message.callId)! } : message;
      const alert = this.#alerts.get(message);
      return alert ? [shown, { role: "user", source: "harness", text: alert }] : [shown];
    });
  }

  #alert(from: number): string {
    const list = this.#stored.slice(from).map(({ call }, index) => `- r${from + index + 1}: ${call.name} ${cut(call.arguments, 120)}`);
    return `[하네스 알림] 자리를 비우려고 앞의 도구 결과 ${list.length}개를 치웠습니다. 그 안의 값과 규칙은 이제 보이지 않습니다. 남은 일에 필요하면 짐작하지 말고 recall_result로 다시 보세요. 필요하지 않으면 하던 일을 계속하세요.\n${list.join("\n")}`;
  }

  #trim(messages: Message[], excess: number, protect: number): void {
    const calls = new Map(messages.flatMap((message) => (message.role === "assistant" ? toolCallsOf(message).map((call) => [call.id, call] as const) : [])));
    const unseen = messages.findLastIndex(({ role }) => role === "assistant");
    const outdated = this.#outdated(messages, calls);
    const old: ToolResult[] = [];
    let recent = 0;
    for (const [index, message] of [...messages.entries()].reverse()) {
      if (message.role !== "tool" || this.#removed.has(message.callId)) continue;
      const size = sizeOf(message);
      recent += size;
      if (index > unseen || size < MIN_SIZE) continue;
      if (recent > protect || outdated.has(message.callId)) old.unshift(message);
    }
    // 내용이 낡은 것을 먼저, 그다음에는 오래된 순서로 치운다.
    for (const message of [...old.filter(({ callId }) => outdated.has(callId)), ...old.filter(({ callId }) => !outdated.has(callId))]) {
      if (excess <= 0) return;
      const call = calls.get(message.callId)!;
      const id = `r${this.#stored.push({ call, text: message.text })}`;
      const reason = outdated.has(message.callId) ? "이 파일은 뒤에서 다시 읽었거나 바뀌었습니다. 지금 내용은 read_file로 보세요." : `다시 필요하면 짐작하지 말고 recall_result로 ${id}을(를) 보세요.`;
      const notice = `[자리를 비우려고 이 결과를 치웠습니다: ${id}, ${message.text.split("\n").length.toLocaleString()}줄. ${reason}]${RULES.exec(message.text)?.[0] ?? ""}`;
      this.#removed.set(message.callId, notice);
      excess -= sizeOf(message) - estimate(notice);
    }
  }

  /** 뒤에서 같은 곳을 다시 읽었거나 고쳐서, 지금과 다를 수 있는 읽기 결과. */
  #outdated(messages: Message[], calls: Map<string, ToolCall>): Set<string> {
    const outdated = new Set<string>();
    const reads = new Map<string, { id: string; from: number; to: number }[]>();
    for (const message of messages) {
      const call = message.role === "tool" && !message.failed ? calls.get(message.callId) : undefined;
      if (!call || (call.name !== "read_file" && !EDITS.has(call.name))) continue;
      const args = JSON.parse(call.arguments);
      const path = String(args.path).replaceAll("\\", "/").replace(/^\.\//, "");
      const from = call.name === "read_file" ? Number(args.start_line) : 0;
      const to = call.name === "read_file" ? from + Number(args.line_count) : Infinity;
      const before = reads.get(path) ?? [];
      for (const read of before) if (from <= read.from && to >= read.to) outdated.add(read.id);
      reads.set(path, call.name === "read_file" ? [...before, { id: call.id, from, to }] : []);
    }
    return outdated;
  }

  /** 치운 결과를 다시 보는 도구. 도중에 더하면 캐시가 깨지므로 처음부터 넣어 둔다. */
  get tool(): Tool {
    return {
      name: "recall_result",
      description: "치워진 예전 도구 결과를 다시 본다. 전체가 필요하지 않으면 search로 필요한 줄만 찾는다. 파일의 지금 내용은 read_file로 본다.",
      parameters: {
        type: "object", required: ["id", "search", "start_line", "line_count"], additionalProperties: false,
        properties: {
          id: { type: "string", description: "치웠다는 안내에 적힌 r1 같은 번호" },
          search: { type: "string", description: "이 글이 있는 줄만 본다. 모두 보려면 빈 문자열" },
          start_line: { type: "integer", description: "볼 첫 줄. 1부터 센다.", minimum: 1 },
          line_count: { type: "integer", description: "볼 줄 수. 보통은 100", minimum: 1, maximum: 500 },
        },
      },
      tier: "read",
      execute: async ({ id, search, start_line, line_count }) => {
        const found = this.#stored[Number(/^r(\d+)$/.exec(id)?.[1]) - 1];
        if (!found) throw new Error(`없는 번호입니다: ${id}. ${this.#stored.length > 0 ? `r1부터 r${this.#stored.length}까지 있습니다.` : "아직 치운 결과가 없습니다."}`);
        const lines = found.text.split("\n");
        const picked = lines.map((line, index) => ({ line, number: index + 1 })).filter(({ line, number }) => number >= start_line && line.toLowerCase().includes(search.toLowerCase()));
        const shown = picked.slice(0, line_count);
        const rest = picked.length - shown.length;
        return `${id}: ${found.call.name} ${cut(found.call.arguments, 200)}, 모두 ${lines.length.toLocaleString()}줄. 그때의 내용입니다.\n${shown.map(({ line, number }) => `${number}: ${cut(line, 2000)}`).join("\n") || "일치하는 줄이 없습니다."}${rest > 0 ? `\n… ${rest.toLocaleString()}줄이 더 있습니다.` : ""}`;
      },
    };
  }
}

/** 항목별 토큰을 표로 보여 준다. */
export function table(breakdown: Breakdown): string {
  const total = totalOf(breakdown) || 1;
  return KINDS.map((kind) => `${`${Math.round(breakdown[kind]).toLocaleString()}`.padStart(10)}  ${`${Math.round((breakdown[kind] / total) * 100)}%`.padStart(4)}  ${kind}`).join("\n");
}
