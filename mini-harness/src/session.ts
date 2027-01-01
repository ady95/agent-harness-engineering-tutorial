import { appendFileSync, closeSync, openSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CompactorState } from "./compactor.ts";
import { projectHome } from "./home.ts";
import type { Message } from "./provider.ts";

type Header = { type: "session"; version: 1; id: string; cwd: string; time: string };
/** parent가 앞의 줄을 가리킨다. 예전 줄을 부모로 삼아 이어 쓰면 거기서 갈라진다. */
type Entry = { id: number; parent: number | null; time: string } & ({ type: "message"; message: Message } | { type: "compaction"; state: CompactorState });
type NewEntry = { type: "message"; message: Message } | { type: "compaction"; state: CompactorState };

export type Turn = { entry: number; text: string };
export type SessionInfo = { id: string; path: string; time: string; title: string; turns: number };

/** 대화를 한 줄씩 덧붙이는 파일. 이미 쓴 줄은 고치지 않는다. */
export class Session {
  readonly #entries = new Map<number, Entry>();
  #leaf: number | null = null;
  /** 첫 내용을 쓸 때 파일을 만든다. 인사만 하고 나간 빈 세션을 남기지 않는다. */
  #header?: Header;
  readonly #lock: string;
  #locked = false;

  private constructor(readonly id: string, readonly path: string) {
    this.#lock = `${path}.lock`;
  }

  static create(cwd: string): Session {
    const time = new Date().toISOString();
    const id = crypto.randomUUID().slice(0, 8);
    const session = new Session(id, join(projectHome(cwd, "sessions"), `${time.replace(/[:.]/g, "-")}_${id}.jsonl`));
    session.#header = { type: "session", version: 1, id, cwd, time };
    return session;
  }

  static open(path: string): Session {
    const { header, entries, whole } = read(path);
    const session = new Session(header.id, path);
    session.#acquire();
    // 쓰다가 꺼져 반만 남은 마지막 줄을 지운다. 그대로 두면 다음 줄이 그 뒤에 붙어 함께 망가진다.
    if (whole < statSync(path).size) truncateSync(path, whole);
    for (const entry of entries) session.#entries.set(entry.id, entry);
    session.#leaf = entries.at(-1)?.id ?? null;
    return session;
  }

  /** 이 폴더에서 한 세션들. 최근에 쓴 것이 먼저다. */
  static list(cwd: string): SessionInfo[] {
    const folder = projectHome(cwd, "sessions");
    const files = readdirSync(folder).filter((name) => name.endsWith(".jsonl")).map((name) => join(folder, name));
    return files.map((path) => ({ path, changed: statSync(path).mtimeMs })).sort((a, b) => b.changed - a.changed).flatMap(({ path, changed }) => {
      try {
        const { header, entries } = read(path);
        const requests = entries.flatMap((entry) => (entry.type === "message" && isRequest(entry.message) ? [entry.message.text] : []));
        return [{ id: header.id, path, time: new Date(changed).toISOString(), title: requests[0] ?? "", turns: requests.length }];
      } catch { return []; }
    });
  }

  /** 지금 가지의 대화. 맨 처음부터 지금까지 부모를 따라간다. */
  get messages(): Message[] {
    return this.#path().flatMap((entry) => (entry.type === "message" ? [entry.message] : []));
  }

  get compaction(): CompactorState | undefined {
    return this.#path().findLast((entry) => entry.type === "compaction")?.state;
  }

  /** 지금 가지에서 사용자가 한 요청들 */
  get turns(): Turn[] {
    return this.#path().flatMap((entry) => (entry.type === "message" && isRequest(entry.message) ? [{ entry: entry.id, text: entry.message.text }] : []));
  }

  add(entry: NewEntry): void {
    if (!this.#locked) this.#acquire();
    const line: Entry = { id: Math.max(0, ...this.#entries.keys()) + 1, parent: this.#leaf, time: new Date().toISOString(), ...entry };
    const text = `${this.#header ? `${JSON.stringify(this.#header)}\n` : ""}${JSON.stringify(line)}\n`;
    appendFileSync(this.path, text, { mode: 0o600 });
    this.#header = undefined;
    this.#entries.set(line.id, line);
    this.#leaf = line.id;
  }

  /** 이 요청을 하기 전으로 돌아간다. 뒤의 대화는 지우지 않고 다른 가지로 남는다. 바꾼 파일은 되돌리지 않는다. */
  rewind(turn: Turn): void {
    this.#leaf = this.#entries.get(turn.entry)!.parent;
  }

  close(): void {
    if (this.#locked) rmSync(this.#lock, { force: true });
    this.#locked = false;
  }

  #path(): Entry[] {
    const path: Entry[] = [];
    for (let id = this.#leaf; id !== null; ) {
      const entry = this.#entries.get(id);
      if (!entry) throw new Error(`세션 파일에 ${id}번 기록이 없습니다: ${this.path}`);
      path.push(entry);
      id = entry.parent;
    }
    return path.reverse();
  }

  /** 두 프로그램이 한 세션에 쓰면 대화가 뒤섞인다. 주인이 이미 꺼졌으면 잠금을 넘겨받는다. */
  #acquire(): void {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const file = openSync(this.#lock, "wx", 0o600);
        writeFileSync(file, String(process.pid));
        closeSync(file);
        this.#locked = true;
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        const owner = Number(readFileSync(this.#lock, "utf8"));
        if (owner > 0 && alive(owner)) throw new Error(`다른 프로그램(프로세스 ${owner})이 쓰고 있는 세션입니다: ${this.id}`);
        rmSync(this.#lock, { force: true });
      }
    }
    throw new Error(`세션을 잠그지 못했습니다: ${this.id}`);
  }
}

const isRequest = (message: Message): message is Extract<Message, { role: "user" }> => message.role === "user" && message.source !== "harness";

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}

/** whole은 온전한 줄이 끝나는 자리(바이트) */
function read(path: string): { header: Header; entries: Entry[]; whole: number } {
  const text = readFileSync(path, "utf8");
  const end = text.lastIndexOf("\n") + 1;
  const [first, ...rest] = text.slice(0, end).split("\n").slice(0, -1).map((line, index) => {
    try { return JSON.parse(line); } catch { throw new Error(`세션 파일의 ${index + 1}번째 줄을 읽을 수 없습니다: ${path}`); }
  });
  if (first?.type !== "session" || first.version !== 1) throw new Error(`읽을 수 있는 세션 파일이 아닙니다: ${path}`);
  return { header: first, entries: rest, whole: Buffer.byteLength(text.slice(0, end)) };
}
