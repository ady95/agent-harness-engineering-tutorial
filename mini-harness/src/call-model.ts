import { setTimeout as wait } from "node:timers/promises";
import { ProviderError, type CallModel, type ModelInfo, type Provider } from "./provider.ts";
import { chat } from "./providers/chat.ts";
import { responses } from "./providers/responses.ts";

const PROVIDERS: Record<ModelInfo["api"], Provider> = { responses, chat };

/** 앞의 모델부터 부른다. 잠깐의 오류는 다시 시도하고, 계속 실패하면 다음 모델로 넘어간다. */
export function createCallModel(
  models: ModelInfo[],
  { providers = PROVIDERS, maxRetries = 5, baseDelayMs = 2000 } = {},
): CallModel {
  // 한 번 넘어가면 그 모델에 머문다. 고장 난 모델을 호출할 때마다 다시 기다리지 않기 위해서다.
  let current = 0;
  return async function* (request) {
    for (; ; current++) {
      const model = models[current]!;
      for (let retry = 0; ; retry++) {
        try {
          yield* providers[model.api](model, request);
          return;
        } catch (error) {
          request.signal?.throwIfAborted();
          if (!(error instanceof ProviderError)) throw error;
          const next = models[current + 1];
          if (error.retryable && retry < maxRetries) {
            const waitMs = error.retryAfterMs ?? baseDelayMs * 2 ** retry;
            yield { type: "retry", reason: error.message, waitMs, model: model.id };
            await wait(waitMs, undefined, { signal: request.signal });
          } else if (next) {
            yield { type: "retry", reason: error.message, waitMs: 0, model: next.id };
            break;
          } else throw error;
        }
      }
    }
  };
}
