import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInDocker } from "../workspace";
import { EFFORT, env, type Harness, type HarnessResult } from "./types";

type OmpTask = { prompt: string; dir: string; timeoutSec: number; model?: string; env?: Record<string, string> };
export type OmpTool = { name: string; failed: boolean; arguments: string; output: string };

/** Oh My Pi를 기본 설정으로 실행한다. 모델과 추론 강도만 다른 하네스와 맞춘다. */
export const omp: Harness = async ({ issue, dir, timeoutSec }) =>
  (await runOmp({ prompt: `${issue}\n\n테스트 파일은 바꾸지 마세요.`, dir, timeoutSec })).result;

/** env로 OMP의 설정을 바꿀 수 있다. 예: { PI_EDIT_VARIANT: "hashline" } */
export async function runOmp({ prompt, dir, timeoutSec, model = env("OPENAI_MODEL"), env: extra = {} }: OmpTask): Promise<{ result: HarnessResult; tools: OmpTool[] }> {
  const config = await mkdtemp(join(tmpdir(), "harness-omp-"));
  await mkdir(join(config, "agent"));
  await Bun.write(
    join(config, "agent", "models.yml"),
    `providers:
  book:
    baseUrl: ${env("OPENAI_BASE_URL")}
    apiKey: OPENAI_API_KEY
    api: openai-responses
    models:
      - id: ${model}
        reasoning: true
        input: [text]
`,
  );
  const run = await runInDocker(
    dir,
    ["omp", "-p", "--mode", "json", "--no-session", "--approval-mode", "yolo", "--thinking", EFFORT,
      "--model", `book/${model}`, prompt],
    { args: ["-v", `${config}:/tmp/.omp`, "-e", "OPENAI_API_KEY", ...Object.entries(extra).flatMap(([name, value]) => ["-e", `${name}=${value}`])], timeoutSec },
  );
  await rm(config, { recursive: true, force: true });

  const result: HarnessResult = { usage: { input: 0, cachedInput: 0, output: 0 }, modelCalls: 0 };
  const calls = new Map<string, string>();
  const tools: OmpTool[] = [];
  for (const line of run.stdout.split("\n")) {
    if (!line.startsWith('{"type":"message_end"')) continue;
    const { message } = JSON.parse(line);
    const text = (content: any[]) => content.filter(({ type }) => type === "text").map(({ text }) => text).join("");
    if (message.role === "toolResult") tools.push({ name: message.toolName, failed: Boolean(message.isError), arguments: calls.get(message.toolCallId) ?? "", output: text(message.content) });
    if (message.role !== "assistant" || !message.usage) continue;
    for (const part of message.content) if (part.type === "toolCall") calls.set(part.id, JSON.stringify(part.arguments));
    result.modelCalls++;
    // OMP는 캐시에서 읽은 토큰을 input에서 빼고 기록하므로 다시 더한다.
    result.usage.input += message.usage.input + message.usage.cacheRead;
    result.usage.cachedInput += message.usage.cacheRead;
    result.usage.output += message.usage.output;
    if (message.stopReason === "error") result.error = message.errorMessage;
  }
  if (run.timedOut) result.error = "시간 초과";
  else if (run.exitCode !== 0) result.error = `종료 코드 ${run.exitCode}: ${run.stderr.slice(-300)}`;
  return { result, tools };
}
