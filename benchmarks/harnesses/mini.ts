import { join } from "node:path";
import { runInDocker } from "../workspace";
import type { Harness } from "./types";

const SOURCE = join(import.meta.dir, "../../mini-harness");

/** MiniHarness를 컨테이너 안에서 실행한다. 소스는 읽기 전용으로 연결한다. */
export const createMini = (...options: string[]): Harness => async ({ issue, dir, timeoutSec }) => {
  const run = await runInDocker(
    dir,
    ["bun", "/mini-harness/src/cli.ts", "--json", "--approval", "all", "--timeout", String(timeoutSec), ...options, `${issue}\n\n테스트 파일은 바꾸지 마세요.`],
    {
      args: ["-v", `${SOURCE}:/mini-harness:ro`, "-e", "OPENAI_API_KEY", "-e", "OPENAI_BASE_URL", "-e", "OPENAI_MODEL", "-e", "OPENAI_REASONING_EFFORT"],
      timeoutSec: timeoutSec + 10,
    },
  );
  try {
    const { stop, error, usage, modelCalls, retries, toolCalls, answer, context } = JSON.parse(run.stdout);
    return { usage, modelCalls, retries, toolCalls, answer, context, error: stop === "done" ? undefined : (error ?? stop) };
  } catch {
    const error = run.timedOut ? "시간 초과" : `종료 코드 ${run.exitCode}: ${run.stderr.slice(-300)}`;
    return { usage: { input: 0, cachedInput: 0, output: 0 }, modelCalls: 0, error };
  }
};
