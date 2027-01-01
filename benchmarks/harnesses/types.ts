export type Usage = { input: number; cachedInput: number; output: number };

export type HarnessResult = {
  usage: Usage;
  modelCalls: number;
  /** 하네스가 정상적으로 끝나지 못한 이유 */
  error?: string;
  /** 도구를 쓰는 하네스가 남기는 기록 */
  retries?: number;
  toolCalls?: { name: string; failed: boolean }[];
  answer?: string;
  context?: unknown;
};

export type Harness = (task: { issue: string; dir: string; timeoutSec: number }) => Promise<HarnessResult>;

export const EFFORT = process.env.OPENAI_REASONING_EFFORT || "low";

export function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`.env에 ${name} 값을 채워 주세요.`);
  return value;
}
