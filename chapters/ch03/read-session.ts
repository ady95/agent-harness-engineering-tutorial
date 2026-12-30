// Oh My Pi 세션 기록(JSONL)을 모델 호출 단위의 표로 보여 준다.
// 사용법: bun chapters/ch03/read-session.ts <세션 파일>

type ToolCall = { type: "toolCall"; id: string; name: string; arguments?: Record<string, unknown> };
type Content = { type: "text"; text: string } | { type: "thinking" } | ToolCall;
type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };
type Message = { role: string; content: string | Content[]; usage?: Usage; toolCallId?: string; isError?: boolean };
type Entry = { type: string; timestamp: string; message?: Message; purpose?: string; usage?: Usage };

const path = process.argv[2];
if (!path) {
  console.error("사용법: bun chapters/ch03/read-session.ts <세션 파일>");
  process.exit(1);
}

const entries: Entry[] = (await Bun.file(path).text()).split("\n").filter(Boolean).map((line) => JSON.parse(line));

const parts = (message: Message): Content[] =>
  typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content;
const textOf = (message: Message) => parts(message).flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
const short = (text: string, max = 40) => {
  const line = text.replace(/\s+/g, " ").replaceAll("|", "\\|").trim();
  return line.length > max ? `${line.slice(0, max)}…` : line;
};

/** 도구마다 눈여겨볼 인자 하나만 고른다. */
function describe({ name, arguments: args = {} }: ToolCall): string {
  // 기본 편집 방식(sloppy)은 고칠 파일을 "@@:open 경로" 줄로 적는다.
  const opened = [...String(args.input ?? "").matchAll(/^@@:open (.+)$/gm)].map((match) => match[1]);
  const detail = opened.length ? opened.join(", ") : (args.command ?? args.pattern ?? args.path ?? args.op ?? JSON.stringify(args));
  return `${name}: ${short(String(detail))}`;
}

// 도구 결과는 toolCallId로 요청과 짝을 맞춘다.
const results = new Map(
  entries.flatMap(({ message }) => (message?.toolCallId ? [[message.toolCallId, message] as const] : [])),
);

const newTotal = () => ({ calls: 0, input: 0, cached: 0, output: 0 });
const main = newTotal();
const extra = newTotal();
function add(total: typeof main, usage: Usage) {
  total.calls++;
  total.input += usage.input + usage.cacheWrite;
  total.cached += usage.cacheRead;
  total.output += usage.output;
  return [usage.input + usage.cacheWrite, usage.cacheRead, usage.output].map((n) => n.toLocaleString());
}

const start = Date.parse(entries.find((entry) => entry.message)?.timestamp ?? "");
console.log("| 호출 | 경과(초) | 행동 | 결과 | 새 입력 | 캐시 | 출력 |\n|---:|---:|---|---:|---:|---:|---:|");
for (const { type, timestamp, message, purpose, usage } of entries) {
  const elapsed = Math.round((Date.parse(timestamp) - start) / 1000);
  if (type === "model_usage" && usage) {
    console.log(`| 보조 | ${elapsed} | (${purpose}) | | ${add(extra, usage).join(" | ")} |`);
  } else if (message?.role === "user") {
    console.log(`| | ${elapsed} | **사용자**: ${short(textOf(message))} | | | | |`);
  } else if (message?.role === "assistant" && message.usage) {
    const tokens = add(main, message.usage).join(" | ");
    const calls = parts(message).filter((part): part is ToolCall => part.type === "toolCall");
    const outcomes = calls.map(({ id }) => {
      const result = results.get(id);
      if (!result) return "없음";
      return result.isError ? "오류" : `${textOf(result).length.toLocaleString()}자`;
    });
    const action = calls.map(describe).join("<br>") || `**답변**: ${short(textOf(message))}`;
    console.log(`| ${main.calls} | ${elapsed} | ${action} | ${outcomes.join("<br>")} | ${tokens} |`);
  }
}

for (const [name, total] of [["대화", main], ["보조", extra]] as const) {
  const input = total.input + total.cached;
  const rate = input ? Math.round((total.cached / input) * 100) : 0;
  console.log(`\n${name} 호출 ${total.calls}번: 입력 ${input.toLocaleString()}토큰(캐시 ${rate}%), 출력 ${total.output.toLocaleString()}토큰`);
}
