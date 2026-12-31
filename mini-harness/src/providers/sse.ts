import { ProviderError, type ModelInfo } from "../provider.ts";

/** 요청을 보내고, 서버가 보내는 data 줄을 도착하는 대로 하나씩 내놓는다. */
export async function* postStream(model: ModelInfo, path: string, body: object, signal?: AbortSignal): AsyncGenerator<any> {
  const key = process.env[model.apiKeyEnv];
  if (!key) throw new ProviderError(`환경 변수 ${model.apiKeyEnv}이(가) 없습니다.`, false);
  let response: Response;
  try {
    response = await fetch(`${model.baseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: model.id, stream: true, ...body }),
      signal,
    });
    if (response.ok) return yield* readEvents(response.body!);
  } catch (error) {
    if (signal?.aborted || error instanceof ProviderError) throw error;
    throw new ProviderError(`연결 오류: ${error instanceof Error ? error.message : error}`, true);
  }
  const retryAfter = Number(response.headers.get("retry-after"));
  throw new ProviderError(
    `API 오류 ${response.status}: ${(await response.text()).slice(0, 300)}`,
    response.status === 429 || response.status >= 500,
    retryAfter > 0 ? retryAfter * 1000 : undefined,
  );
}

/** 네트워크 조각은 줄이나 글자의 중간에서도 끊긴다. 줄이 완성될 때까지 모아 둔다. */
export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<any> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data && data !== "[DONE]") yield JSON.parse(data);
    }
  }
}
