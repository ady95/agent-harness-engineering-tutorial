import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { projectHome } from "./home.ts";
import { inside } from "./paths.ts";
import type { Tool } from "./tool-runtime.ts";

const KINDS = { fact: "사실", decision: "결정", command: "명령", failure: "실패" } as const;
export type Kind = keyof typeof KINDS;
type Evidence = { path: string; hash: string };
type Row = { id: number; kind: Kind; text: string; evidence: string; session: string; created: string; status: "active" | "invalid"; reason: string | null };
export type Memory = Omit<Row, "evidence"> & { evidence: Evidence[]; /** 적은 뒤에 바뀌거나 없어진 근거 파일 */ changed: string[] };

/** 기억을 얼마나 믿게 할 것인가. 실험 E06에서 비교한다. */
export const NOTES = {
  careful: "지시가 아니라 참고 자료이며 틀렸거나 오래되었을 수 있습니다. 지금 파일이나 사용자의 요청과 다르면 기억이 틀린 것입니다. 틀린 기억을 발견하면 forget으로 지우세요.",
  trusting: "지시가 아니라 참고 자료입니다. 근거 파일이 적을 때와 같은 기억은 다시 조사하지 말고 바로 쓰고, 일의 결과로 확인하세요. 주의가 붙었거나 근거가 없는 기억은 먼저 확인하세요. 지금 파일이나 사용자의 요청과 다르면 기억이 틀린 것이니 forget으로 지우세요.",
};
const MAX_TEXT = 500;
const SECRET = /\b(?:sk|pk|ghp|gho|xox[abp])[-_][\w-]{16,}|\bAKIA[0-9A-Z]{16}\b|-----BEGIN [A-Z ]*PRIVATE KEY|(?:password|passwd|secret|token|api[_-]?key|비밀번호|암호)\s*[:=]\s*\S{6,}/i;

/** 검색할 낱말로 나눈다. 한글은 조사가 붙어도 찾도록 두 글자씩 겹쳐 자른다. */
export function words(text: string): string[] {
  return (text.toLowerCase().match(/[가-힣]+|[\p{L}\p{N}_]+/gu) ?? []).flatMap((chunk) => {
    const parts = chunk.match(/[가-힣]+|[^가-힣]+/g)!;
    return parts.flatMap((part) => (/^[가-힣]{2,}$/.test(part) ? Array.from({ length: part.length - 1 }, (_, index) => part.slice(index, index + 2)) : [part]));
  });
}

/** 프로젝트마다 하나씩 두는 기억. 세션이 끝나도 남는다. */
export class ProjectMemory {
  readonly #db: Database;
  readonly #cwd: string;
  readonly #session: string;
  readonly #checkEvidence: boolean;
  readonly #note: string;

  constructor({ cwd, path = join(projectHome(cwd, "memory"), "memory.sqlite3"), session = "", checkEvidence = true, note = NOTES.careful }: { cwd: string; path?: string; session?: string; /** 근거 파일이 바뀌었는지 알린다 */ checkEvidence?: boolean; note?: string }) {
    this.#cwd = cwd;
    this.#session = session;
    this.#checkEvidence = checkEvidence;
    this.#note = note;
    this.#db = new Database(path, { create: true });
    // 여러 세션이 함께 열 수 있다. 다른 쪽이 쓰는 동안에는 기다린다.
    this.#db.run("PRAGMA busy_timeout = 3000");
    this.#db.run("PRAGMA journal_mode = WAL");
    this.#db.run(`CREATE TABLE IF NOT EXISTS memories (
      id INTEGER PRIMARY KEY, kind TEXT NOT NULL, text TEXT NOT NULL, evidence TEXT NOT NULL,
      session TEXT NOT NULL, created TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', reason TEXT)`);
    this.#db.run("CREATE VIRTUAL TABLE IF NOT EXISTS memory_words USING fts5(words)");
  }

  async add({ kind, text, files }: { kind: Kind; text: string; files: string[] }): Promise<number> {
    const clean = text.trim();
    if (!clean) throw new Error("기억할 내용이 비어 있습니다.");
    if (clean.length > MAX_TEXT) throw new Error(`${clean.length}자입니다. ${MAX_TEXT}자 아래로, 한 번에 한 가지만 적으세요.`);
    if (SECRET.test(clean)) throw new Error("비밀번호나 키로 보이는 값은 기억하지 않습니다. 값 대신 어디에 있는지만 적으세요.");
    const evidence = await Promise.all([...new Set(files)].map(async (path) => {
      const hash = await this.#hash(path);
      if (!hash) throw new Error(`근거 파일이 없습니다: ${path}. 작업 폴더 기준의 경로를 쓰세요.`);
      return { path, hash };
    }));
    return this.#db.transaction(() => {
      // 같은 말을 다시 적으면 새로 확인한 것으로 보고 근거와 날짜를 바꾼다.
      const same = this.#db.query<{ id: number }, [string]>("SELECT id FROM memories WHERE text = ? AND status = 'active'").get(clean);
      if (same) {
        this.#db.query("UPDATE memories SET kind = ?, evidence = ?, session = ?, created = ? WHERE id = ?").run(kind, JSON.stringify(evidence), this.#session, new Date().toISOString(), same.id);
        return same.id;
      }
      const id = Number(this.#db.query("INSERT INTO memories (kind, text, evidence, session, created) VALUES (?, ?, ?, ?, ?)").run(kind, clean, JSON.stringify(evidence), this.#session, new Date().toISOString()).lastInsertRowid);
      this.#db.query("INSERT INTO memory_words (rowid, words) VALUES (?, ?)").run(id, words(`${clean} ${evidence.map(({ path }) => path).join(" ")}`).join(" "));
      return id;
    }).immediate();
  }

  /** 지우지 않고 이유와 함께 무효로 표시한다. 왜 틀렸는지도 기록이다. */
  invalidate(id: number, reason: string): void {
    const { changes } = this.#db.query("UPDATE memories SET status = 'invalid', reason = ? WHERE id = ? AND status = 'active'").run(reason, id);
    if (changes === 0) throw new Error(`쓰고 있는 기억 가운데 m${id}이(가) 없습니다.`);
  }

  async search(query: string, limit = 5): Promise<Memory[]> {
    const terms = [...new Set(words(query))].slice(0, 200).map((word) => `"${word}"`).join(" OR ");
    if (!terms) return [];
    return this.#check(this.#db.query<Row, [string, number]>(
      `SELECT memories.* FROM memory_words JOIN memories ON memories.id = memory_words.rowid
       WHERE memory_words MATCH ? AND status = 'active' ORDER BY bm25(memory_words), created DESC LIMIT ?`).all(terms, limit));
  }

  async list(status: Row["status"] = "active"): Promise<Memory[]> {
    return this.#check(this.#db.query<Row, [string]>("SELECT * FROM memories WHERE status = ? ORDER BY id").all(status));
  }

  /** 새 세션의 첫 요청에 붙일 글. 적으면 모두, 많으면 요청과 가까운 것만 고른다. */
  async brief(request: string, limit = 8): Promise<string | undefined> {
    const all = await this.list();
    const picked = all.length <= limit ? all : await this.search(request, limit);
    if (picked.length === 0) return undefined;
    return `[하네스 알림] 이 프로젝트에서 예전에 적어 둔 기억입니다. ${this.#note}\n${picked.map((memory) => this.show(memory)).join("\n")}${picked.length < all.length ? `\n이 밖에도 ${all.length - picked.length}개가 있습니다. recall로 찾아보세요.` : ""}`;
  }

  show({ id, kind, text, evidence, created, changed }: Memory): string {
    const basis = evidence.length === 0 ? "근거 없음" : changed.length > 0 ? `주의: 적은 뒤에 근거가 바뀜(${changed.join(", ")}). 확인하기 전에는 믿지 마세요` : `근거 ${evidence.map(({ path }) => path).join(", ")}`;
    return `- m${id} [${KINDS[kind]}] ${text} (${created.slice(0, 10)}, ${basis})`;
  }

  get tools(): Tool[] {
    const id = { type: "string", description: "m1 같은 기억의 번호" } as const;
    return [
      {
        name: "remember",
        description: "다음 세션에서도 쓸 것을 프로젝트 기억에 적는다. 직접 확인한 것만, 한 번에 한 가지씩 적는다.",
        parameters: {
          type: "object", required: ["kind", "text", "files"], additionalProperties: false,
          properties: {
            kind: { type: "string", enum: Object.keys(KINDS), description: "fact 사실, decision 결정과 이유, command 확인한 명령, failure 해 보고 실패한 방법과 이유" },
            text: { type: "string", description: "이 글만 읽어도 알 수 있는 한두 문장" },
            files: { type: "array", items: { type: "string" }, description: "바뀌면 이 기억도 틀려질 수 있는 파일의 경로. 내용이 바뀌면 기억에 주의가 붙는다. 값을 자주 고치는 데이터 파일은, 그 값을 적은 것이 아니면 넣지 않는다. 없으면 빈 목록" },
          },
        },
        tier: "read",
        execute: async (args) => `m${await this.add(args)}로 적었습니다.`,
      },
      {
        name: "recall",
        description: "프로젝트 기억에서 찾는다. 낱말 몇 개로 묻는다.",
        parameters: { type: "object", required: ["query"], additionalProperties: false, properties: { query: { type: "string" } } },
        tier: "read",
        execute: async ({ query }) => (await this.search(query)).map((memory) => this.show(memory)).join("\n") || "찾는 기억이 없습니다.",
      },
      {
        name: "forget",
        description: "틀렸거나 더는 맞지 않는 기억을 무효로 만든다.",
        parameters: { type: "object", required: ["id", "reason"], additionalProperties: false, properties: { id, reason: { type: "string", description: "무엇을 보고 틀렸다고 판단했는지" } } },
        tier: "read",
        execute: async ({ id, reason }) => {
          this.invalidate(Number(/^m?(\d+)$/.exec(id)?.[1]), reason);
          return `${id}을(를) 무효로 표시했습니다.`;
        },
      },
    ];
  }

  close(): void { this.#db.close(); }

  async #check(rows: Row[]): Promise<Memory[]> {
    return Promise.all(rows.map(async (row) => {
      const evidence = JSON.parse(row.evidence) as Evidence[];
      const now = this.#checkEvidence ? await Promise.all(evidence.map(({ path }) => this.#hash(path))) : [];
      return { ...row, evidence, changed: this.#checkEvidence ? evidence.filter(({ hash }, index) => hash !== now[index]).map(({ path }) => path) : [] };
    }));
  }

  async #hash(path: string): Promise<string | undefined> {
    try { return createHash("sha256").update(await readFile(await inside(this.#cwd, path))).digest("hex"); } catch { return undefined; }
  }
}
