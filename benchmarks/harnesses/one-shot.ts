import { mkdir } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { runTests } from "../workspace";
import { EFFORT, env, type Harness, type HarnessResult } from "./types";

type Message = { role: "user" | "assistant"; content: string };
type Change = { path: string; content: string };

const INSTRUCTIONS =
  "당신은 TypeScript 개발자입니다. 요청을 해결하기 위해 바꿀 파일만 골라 전체 내용을 다시 작성하세요. 테스트 파일은 바꾸지 마세요.";

const SCHEMA = {
  type: "object",
  properties: {
    files: {
      type: "array",
      items: {
        type: "object",
        properties: { path: { type: "string" }, content: { type: "string" } },
        required: ["path", "content"],
        additionalProperties: false,
      },
    },
  },
  required: ["files"],
  additionalProperties: false,
};

/** 저장소의 모든 텍스트 파일을 하나의 프롬프트로 모은다. */
async function readRepository(dir: string): Promise<string> {
  const paths = await Array.fromAsync(new Bun.Glob("**/*.{ts,json,md}").scan(dir));
  const files = await Promise.all(paths.sort().map(async (path) => `### ${path}\n${await Bun.file(join(dir, path)).text()}`));
  return files.join("\n\n");
}

/** 호출 한도(429)와 서버 오류는 하네스의 실력과 관계없으므로 잠시 기다렸다가 다시 보낸다. */
async function postWithRetry(body: object, signal: AbortSignal): Promise<Response> {
  for (let retry = 0; ; retry++) {
    const response = await fetch(`${env("OPENAI_BASE_URL")}/responses`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${env("OPENAI_API_KEY")}` },
      body: JSON.stringify(body),
      signal,
    });
    const temporary = response.status === 429 || response.status >= 500;
    if (!temporary || retry === 5) return response;
    console.warn(`API ${response.status}, 다시 시도합니다 (${retry + 1}/5)`);
    await Bun.sleep(2000 * 2 ** retry);
  }
}

async function askModel(messages: Message[], signal: AbortSignal) {
  const response = await postWithRetry(
    {
      model: env("OPENAI_MODEL"),
      instructions: INSTRUCTIONS,
      input: messages,
      reasoning: { effort: EFFORT },
      text: { format: { type: "json_schema", name: "changes", strict: true, schema: SCHEMA } },
    },
    signal,
  );
  if (!response.ok) throw new Error(`API 오류 ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const body: any = await response.json();
  const text: string = body.output
    .filter((item: any) => item.type === "message")
    .flatMap((item: any) => item.content)
    .map((part: any) => part.text ?? "")
    .join("");
  return { text, usage: body.usage };
}

async function applyChanges(dir: string, changes: Change[]) {
  for (const { path, content } of changes) {
    const target = resolve(dir, path);
    if (relative(dir, target).startsWith("..")) throw new Error(`작업 폴더 밖의 파일입니다: ${path}`);
    await mkdir(dirname(target), { recursive: true });
    await Bun.write(target, content);
  }
}

/** maxAttempts가 1이면 한 번에 답하고 끝난다. 2 이상이면 테스트 실패 내용을 돌려주고 다시 고치게 한다. */
export function createOneShot(maxAttempts: number): Harness {
  return async ({ issue, dir, timeoutSec }) => {
    const result: HarnessResult = { usage: { input: 0, cachedInput: 0, output: 0 }, modelCalls: 0 };
    const signal = AbortSignal.timeout(timeoutSec * 1000);
    const messages: Message[] = [{ role: "user", content: `## 요청\n${issue}\n\n## 저장소\n${await readRepository(dir)}` }];
    try {
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const { text, usage } = await askModel(messages, signal);
        result.modelCalls++;
        result.usage.input += usage.input_tokens;
        result.usage.cachedInput += usage.input_tokens_details?.cached_tokens ?? 0;
        result.usage.output += usage.output_tokens;
        await applyChanges(dir, JSON.parse(text).files);
        if (attempt === maxAttempts) break;
        const tests = await runTests(dir);
        if (tests.passed) break;
        messages.push(
          { role: "assistant", content: text },
          { role: "user", content: `수정한 뒤 테스트가 실패했습니다. 원인을 찾아 다시 고쳐 주세요.\n\n${tests.output.slice(-4000)}` },
        );
      }
    } catch (error) {
      result.error = String(error);
    }
    return result;
  };
}
