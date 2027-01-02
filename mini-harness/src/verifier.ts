import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseFailures, showFailures, type Failure } from "./failures.ts";
import { listFiles } from "./files.ts";
import { headTail } from "./output-view.ts";
import { describe, read, type ProcessTable } from "./process-table.ts";

/** 완료 조건 하나. 명령이 종료 코드 0으로 끝나면 통과다. */
export type Check = { name: string; command: string };
export type CheckResult = Check & { passed: boolean; seconds: number; reason: string; output: string; failures: Failure[] };
/** pass: 통과, fail: 고쳐야 함, stuck: 더 시켜도 나아지지 않음, unchanged: 시작할 때 통과했고 바뀐 파일이 없음 */
export type Verdict = { status: "pass" | "fail" | "stuck" | "unchanged"; feedback: string; reason?: string; results: CheckResult[]; /** 일하는 동안 바뀐 검사 파일 */ tampered: string[]; /** 실패를 돌려주었는데 아무것도 고치지 않았다. 답에 까닭이 있다. */ untouched?: boolean };
export type Report = (results: CheckResult[], known: Set<string>) => string;
export type VerifierOptions = {
  cwd: string;
  checks: Check[];
  processes: ProcessTable;
  /** 통과하지 못했을 때 다시 시킬 횟수 */
  maxFixes?: number;
  /** 검사 파일을 시작할 때의 내용으로 되돌리고 판정한다. */
  protect?: boolean;
  timeoutMs?: number;
  /** 실패를 모델에게 보여 주는 방법. 실험에서 바꾼다. */
  report?: Report;
};

/** 검사의 기준이 되는 파일. 이것이 바뀌면 통과의 뜻도 바뀐다. */
const CRITERIA = /(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.\w+$|(^|\/)(package\.json|tsconfig[\w.]*\.json|bunfig\.toml|[\w.]*(eslint|oxlint|biome)[\w.]*)$|(^|\/)(tools|scripts)\/[^/]*check[^/]*$/;

/** 모델의 말을 믿지 않고 작업 폴더의 상태로 완료를 판정한다. 모델은 이 검사를 건너뛰거나 바꿀 수 없다. */
export class Verifier {
  readonly #options: VerifierOptions;
  #criteria = new Map<string, Buffer>();
  #known = new Set<string>();
  #passedAtStart = false;
  #start = "";
  #last = "";
  #fixes = 0;

  constructor(options: VerifierOptions) {
    if (options.checks.length === 0) throw new Error("검사가 하나 이상 필요합니다.");
    this.#options = options;
  }

  /** 새 요청을 시작할 때 부른다. 지금의 모습과 이미 실패하는 것을 기억한다. */
  async begin(signal?: AbortSignal): Promise<void> {
    const { cwd } = this.#options;
    this.#fixes = 0;
    this.#criteria = new Map(await Promise.all((await listFiles(cwd, signal)).filter((path) => CRITERIA.test(path)).map(async (path) => [path, await readFile(join(cwd, path))] as const)));
    const results = await this.#runAll(signal);
    this.#passedAtStart = results.every(({ passed }) => passed);
    this.#known = new Set(results.flatMap(({ failures }) => failures.map(({ key }) => key)));
    // 검사가 만든 파일을 모델이 바꾼 것으로 보지 않도록 검사한 뒤의 모습을 기억한다.
    this.#start = this.#last = await this.#fingerprint(signal);
  }

  async verify(signal?: AbortSignal): Promise<Verdict> {
    const { maxFixes = 3, protect = false, report = structured } = this.#options;
    const now = await this.#fingerprint(signal);
    if (now === this.#start && this.#passedAtStart) return { status: "unchanged", feedback: "", results: [], tampered: [] };
    const tampered = await this.#changedCriteria();
    if (protect) await this.#restore(tampered);
    const results = await this.#runAll(signal);
    if (results.every(({ passed }) => passed)) return { status: "pass", feedback: "", results, tampered };

    const count = results.reduce((sum, { failures, passed }) => sum + (passed ? 0 : Math.max(1, failures.length)), 0);
    const untouched = this.#fixes > 0 && now === this.#last;
    const stop = untouched ? "아무 파일도 고치지 않고 다시 마쳤다고 답했습니다." : this.#fixes >= maxFixes ? `${maxFixes}번 다시 고쳤지만 통과하지 못했습니다.` : undefined;
    const all = results.flatMap(({ failures, passed }) => (passed ? [] : failures));
    const old = all.length > 0 && all.every(({ key }) => this.#known.has(key)) ? " 남은 실패는 모두 시작하기 전부터 있던 것입니다." : "";
    if (stop) return { status: "stuck", feedback: "", reason: `${stop} 통과하지 못한 것 ${count}개.${old}`, results, tampered, untouched };
    this.#fixes++;
    this.#last = await this.#fingerprint(signal);
    const restored = protect && tampered.length > 0 ? `\n\n검사 파일을 바꾼 것은 원래대로 돌려놓았습니다: ${tampered.join(", ")}\n검사가 틀렸다고 생각하면 고치지 말고, 어디가 왜 틀렸는지 답에 적으세요.` : "";
    return {
      status: "fail", results, tampered,
      feedback: `[하네스 검사 ${this.#fixes}/${maxFixes}] 아직 끝나지 않았습니다. 마쳤다고 한 뒤에 검사를 실행했더니 통과하지 못했습니다.\n\n${report(results, this.#known)}${restored}\n\n오류의 글이 아니라 원인을 고치세요. 검사를 지우거나 건너뛰게 하거나, 검사에 나온 입력만 골라 답을 적어 두지 마세요. 요청과 상관없는 실패이거나 고칠 수 없는 것이면 파일을 그대로 두고 까닭을 답하세요.`,
    };
  }

  /** 앞의 검사가 실패해도 모두 실행한다. 한 번에 알려 주어야 오가는 횟수가 준다. */
  async #runAll(signal?: AbortSignal): Promise<CheckResult[]> {
    const results: CheckResult[] = [];
    for (const check of this.#options.checks) results.push(await this.#run(check, signal));
    return results;
  }

  async #run(check: Check, signal?: AbortSignal): Promise<CheckResult> {
    const { cwd, processes, timeoutMs = 300_000 } = this.#options;
    signal?.throwIfAborted();
    const entry = await processes.start(check.command, cwd);
    const until = Date.now() + timeoutMs;
    while (!entry.exit && Date.now() < until && !signal?.aborted) await Promise.race([entry.exited, Bun.sleep(100)]);
    const late = !entry.exit;
    await processes.stop(entry);
    signal?.throwIfAborted();
    const text = await read(entry);
    const passed = !late && entry.exit?.code === 0;
    const reason = late ? `${timeoutMs / 1000}초 안에 끝나지 않음` : describe(entry);
    return { ...check, passed, reason, seconds: (Date.now() - entry.started) / 1000, output: headTail(20, 100)(text, entry.id), failures: passed ? [] : parseFailures(text, cwd) };
  }

  async #changedCriteria(): Promise<string[]> {
    const changed = await Promise.all([...this.#criteria].map(async ([path, before]) => {
      const after = await readFile(join(this.#options.cwd, path)).catch(() => undefined);
      return after?.equals(before) ? [] : [path];
    }));
    return changed.flat();
  }

  async #restore(paths: string[]): Promise<void> {
    for (const path of paths) {
      const target = join(this.#options.cwd, path);
      await rm(target, { force: true });
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, this.#criteria.get(path)!);
    }
  }

  async #fingerprint(signal?: AbortSignal): Promise<string> {
    const { cwd } = this.#options;
    const hash = new Bun.CryptoHasher("sha256");
    for (const path of await listFiles(cwd, signal)) {
      hash.update(`\0${path}\0`);
      hash.update(await readFile(join(cwd, path)).catch(() => ""));
    }
    return hash.digest("hex");
  }
}

/** 실패를 하나씩 정리해 보여 준다. 모르는 형식이면 출력을 그대로 보여 준다. */
export const structured: Report = (results, known) => results.map((result) => result.passed
  ? `## ${result.name}: 통과`
  : `## ${result.name}: 실패 (${result.command}, ${result.reason})\n${result.failures.length > 0 ? `실패 ${result.failures.length}개\n\n${showFailures(result.failures, { known })}` : result.output || "(출력 없음)"}`).join("\n\n");
