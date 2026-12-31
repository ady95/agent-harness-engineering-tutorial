import type { ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commandEnv } from "./command-env.ts";
import { groupAlive, killTree, killTreeNow, spawnShell } from "./process-tree.ts";

export type Exit = { code: number | null; signal: string | null };
export type Entry = { id: string; command: string; pid: number; log: string; started: number; background: boolean; exit?: Exit; exited: Promise<Exit> };

/** 에이전트가 시작한 프로세스와 로그를 모두 기억한다. 끝낼 때 빠뜨리지 않기 위해서다. */
export class ProcessTable {
  readonly #entries = new Map<string, Entry>();
  readonly #passEnv: string[];
  #folder?: string;

  constructor({ passEnv = [] }: { passEnv?: string[] } = {}) {
    this.#passEnv = passEnv;
  }

  async start(command: string, cwd: string, background = false): Promise<Entry> {
    this.#folder ??= mkdtempSync(join(tmpdir(), "mini-harness-"));
    const id = `p${this.#entries.size + 1}`;
    const log = join(this.#folder, `${id}.log`);
    const child: ChildProcess = spawnShell(command, { cwd, env: commandEnv(process.env, this.#passEnv), log });
    const exited = new Promise<Exit>((done, fail) => {
      child.once("exit", (code, signal) => done({ code, signal }));
      child.once("error", fail);
    });
    exited.catch(() => {});
    if (child.pid === undefined) await exited;
    const entry: Entry = { id, command, pid: child.pid!, log, started: Date.now(), background, exited };
    void exited.then((exit) => { entry.exit = exit; }, () => {});
    this.#entries.set(id, entry);
    return entry;
  }

  get(id: string): Entry {
    const entry = this.#entries.get(id);
    if (!entry) throw new Error(`${id}은(는) 없는 번호입니다. 지금까지 실행한 것:\n${this.list() || "없음"}`);
    return entry;
  }

  list(): string {
    return [...this.#entries.values()].slice(-10).map((entry) => `${entry.id} (${describe(entry)}) ${entry.command.slice(0, 80)}`).join("\n");
  }

  running(): Entry[] {
    return [...this.#entries.values()].filter((entry) => entry.background && !entry.exit);
  }

  /** 자식과 손자까지 끝낸다. 남은 것이 있었으면 true다. */
  async stop(entry: Entry): Promise<boolean> {
    if (entry.exit && !groupAlive(entry.pid)) return false;
    await killTree(entry.pid);
    await entry.exited;
    return true;
  }

  /** process의 exit 이벤트에서 부른다. 이때는 비동기 작업을 할 수 없다. */
  dispose(): void {
    for (const entry of this.#entries.values()) if (!entry.exit || groupAlive(entry.pid)) killTreeNow(entry.pid);
    if (this.#folder) rmSync(this.#folder, { recursive: true, force: true, maxRetries: 3 });
  }
}

export const read = (entry: Entry): Promise<string> => Bun.file(entry.log).text();
export const sizeOf = (entry: Entry): number => statSync(entry.log).size;

export function describe({ exit, started }: Entry): string {
  if (!exit) return `실행 중, ${Math.round((Date.now() - started) / 1000)}초째`;
  return exit.signal ? `신호 ${exit.signal}로 끝남` : `종료 코드 ${exit.code}`;
}
