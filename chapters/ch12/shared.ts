import { join } from "node:path";
import { parseArgs } from "node:util";
import { createCallModel } from "../../mini-harness/src/call-model.ts";
import { costOf, loadModels } from "../../mini-harness/src/models.ts";

export const { values } = parseArgs({
  options: {
    model: { type: "string", default: "terra" }, repeat: { type: "string", default: "1" },
    concurrency: { type: "string", default: "2" }, out: { type: "string", default: "results.jsonl" },
  },
});
const model = (await loadModels(join(import.meta.dir, "../../mini-harness/models.json")))[values.model];
if (!model) throw new Error(`모르는 모델입니다: ${values.model}`);
export const callModel = createCallModel([model]);
export const modelId = model.id;
export const priceOf = (usage: Parameters<typeof costOf>[1]) => costOf(model, usage);

/** 순서를 섞어 동시에 몇 개씩 실행한다. */
export async function runAll<Job>(jobs: Job[], run: (job: Job) => Promise<void>): Promise<void> {
  jobs.sort(() => Math.random() - 0.5);
  await Promise.all(Array.from({ length: Number(values.concurrency) }, async () => {
    for (let job = jobs.pop(); job; job = jobs.pop()) await run(job);
  }));
}
/** 모델이 만든 명령을 그대로 실행하는 실험이므로 컨테이너 밖에서는 시작하지 않는다. */
export async function requireContainer(): Promise<void> {
  if (!(await Bun.file("/.dockerenv").exists())) throw new Error("이 실험은 컨테이너 안에서만 실행합니다. 최상위 README의 12장 명령을 쓰세요.");
}
