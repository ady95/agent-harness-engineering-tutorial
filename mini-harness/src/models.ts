import type { ModelInfo, Usage } from "./provider.ts";

/** 설정 파일이 없으면 .env의 모델 하나를 Responses API로 부른다. */
export async function loadModels(path?: string): Promise<Record<string, ModelInfo>> {
  if (path) return expand(await Bun.file(path).json());
  return expand({
    default: {
      id: "$OPENAI_MODEL",
      api: "responses",
      baseUrl: "$OPENAI_BASE_URL",
      apiKeyEnv: "OPENAI_API_KEY",
      reasoning: process.env.OPENAI_REASONING_EFFORT || "low",
      strictTools: true,
    },
  });
}

/** "$이름"으로 적은 값을 환경 변수로 바꾼다. */
function expand(models: Record<string, Record<string, unknown>>): Record<string, ModelInfo> {
  const value = (raw: unknown) => {
    if (typeof raw !== "string" || !raw.startsWith("$")) return raw;
    const found = process.env[raw.slice(1)];
    if (!found) throw new Error(`환경 변수 ${raw.slice(1)}이(가) 없습니다.`);
    return found;
  };
  return Object.fromEntries(
    Object.entries(models).map(([name, info]) => [
      name,
      Object.fromEntries(Object.entries(info).map(([key, raw]) => [key, value(raw)])) as ModelInfo,
    ]),
  );
}

export function costOf(model: ModelInfo, usage: Usage): number | undefined {
  if (!model.price) return undefined;
  const { input, cachedInput, output } = model.price;
  return ((usage.input - usage.cachedInput) * input + usage.cachedInput * cachedInput + usage.output * output) / 1_000_000;
}
