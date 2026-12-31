import { spawn, type ChildProcess } from "node:child_process";
import { commandEnv } from "./command-env.ts";
import { killTreeNow } from "./process-tree.ts";

/** 서버가 물어보는 설정. 이름을 바꿀 때 옛 이름을 별칭으로 남기지 않게 한다. */
const PREFERENCES = { preferences: { useAliasesForRenames: false } };
const SETTINGS: Record<string, unknown> = { "js/ts": PREFERENCES, typescript: PREFERENCES, javascript: PREFERENCES };
type Reply = { resolve: (value: any) => void; reject: (error: Error) => void };

/** 언어 서버와 JSON-RPC로 대화한다. 서버는 표준 입출력을 쓰는 별도의 프로세스다. */
export class LspClient {
  readonly #child: ChildProcess;
  readonly #waiting = new Map<number, Reply>();
  #received: Buffer = Buffer.alloc(0);
  #nextId = 1;
  #closed?: Error;

  constructor(command: string[], cwd: string) {
    this.#child = spawn(command[0]!, command.slice(1), { cwd, env: commandEnv(), stdio: ["pipe", "pipe", "ignore"], detached: process.platform !== "win32", windowsHide: true });
    this.#child.stdout!.on("data", (chunk: Buffer) => this.#receive(chunk));
    this.#child.stdin!.on("error", () => {});
    this.#child.once("error", (error) => this.#close(error));
    this.#child.once("exit", (code) => this.#close(new Error(`언어 서버가 끝났습니다(종료 코드 ${code}).`)));
  }

  get closed(): boolean {
    return this.#closed !== undefined;
  }

  notify(method: string, params: unknown): void {
    this.#send({ method, params });
  }

  async request<Result>(method: string, params: unknown, signal?: AbortSignal, timeoutMs = 20_000): Promise<Result> {
    if (this.#closed) throw this.#closed;
    signal?.throwIfAborted();
    const id = this.#nextId++;
    const { promise, resolve, reject } = Promise.withResolvers<Result>();
    this.#waiting.set(id, { resolve, reject });
    const cancel = (error: Error) => { this.notify("$/cancelRequest", { id }); reject(error); };
    const timer = setTimeout(() => cancel(new Error(`언어 서버가 ${timeoutMs / 1000}초 안에 답하지 않았습니다: ${method}`)), timeoutMs);
    const abort = () => cancel(signal!.reason);
    signal?.addEventListener("abort", abort, { once: true });
    this.#send({ id, method, params });
    try {
      return await promise;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      this.#waiting.delete(id);
    }
  }

  dispose(): void {
    if (!this.#closed && this.#child.pid) killTreeNow(this.#child.pid);
    this.#close(new Error("언어 서버를 끝냈습니다."));
  }

  /** 글자 수가 아니라 바이트 수를 적는다. 한글은 한 글자가 3바이트다. */
  #send(message: object): void {
    if (this.#closed) return;
    const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }));
    this.#child.stdin!.write(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]));
  }

  /** 메시지는 나뉘어 오기도 하고 붙어서 오기도 한다. 길이만큼 모였을 때만 꺼낸다. */
  #receive(chunk: Buffer): void {
    this.#received = Buffer.concat([this.#received, chunk]);
    for (;;) {
      const headerEnd = this.#received.indexOf("\r\n\r\n");
      if (headerEnd < 0) return;
      const length = Number(/Content-Length: *(\d+)/i.exec(this.#received.toString("ascii", 0, headerEnd))?.[1]);
      if (!Number.isInteger(length)) return this.#close(new Error("언어 서버의 답을 읽을 수 없습니다."));
      const start = headerEnd + 4;
      if (this.#received.length < start + length) return;
      const message = JSON.parse(this.#received.toString("utf8", start, start + length));
      this.#received = this.#received.subarray(start + length);
      this.#handle(message);
    }
  }

  #handle(message: any): void {
    // 서버도 요청을 보낸다. 답하지 않으면 서버가 기다리느라 멈출 수 있다.
    if (message.method && message.id !== undefined) {
      const result = message.method === "workspace/configuration" ? message.params.items.map(({ section }: { section?: string }) => SETTINGS[section ?? ""] ?? null) : null;
      this.#send({ id: message.id, result });
    } else if (message.id !== undefined) {
      const reply = this.#waiting.get(message.id);
      if (message.error) reply?.reject(new Error(`언어 서버 오류: ${message.error.message}`));
      else reply?.resolve(message.result);
    }
  }

  #close(error: Error): void {
    this.#closed ??= error;
    for (const { reject } of this.#waiting.values()) reject(this.#closed);
    this.#waiting.clear();
  }
}
