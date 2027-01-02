import { spawnSync } from "node:child_process";
import { isAbsolute, join } from "node:path";

/** 끝낸 일은 커밋으로, 하던 일은 커밋하지 않은 파일로 남는다. 그 상태를 다루는 곳이다. */
export class WorkTree {
  /** 저장소의 설정 폴더. 커밋에 섞이지 않는 기록을 둔다. */
  readonly folder: string;

  constructor(readonly cwd: string) {
    const top = this.#try("rev-parse", "--show-prefix");
    if (top === undefined || this.#try("rev-parse", "HEAD") === undefined) throw new Error("커밋이 하나 이상 있는 Git 저장소에서 시작하세요. 예: git init && git add -A && git commit -m 시작");
    if (top !== "") throw new Error("저장소의 맨 위 폴더에서 시작하세요.");
    const folder = this.#git("rev-parse", "--git-dir");
    this.folder = join(isAbsolute(folder) ? folder : join(cwd, folder), "mini-harness");
  }

  get head(): string { return this.#git("rev-parse", "HEAD"); }
  get branch(): string { return this.#git("rev-parse", "--abbrev-ref", "HEAD"); }

  /** 커밋하지 않은 파일. except는 빼고 센다. */
  changes(except: string): string[] {
    return this.#git("-c", "core.quotePath=false", "status", "--porcelain", "--untracked-files=all", "--", ".", `:(exclude)${except}`).split("\n").filter(Boolean).map((line) => line.trim().replace(/^\S+\s+/, ""));
  }

  log(count: number): string { return this.#git("log", `-${count}`, "--format=%h %s"); }

  commitAll(message: string): void {
    this.#git("add", "-A");
    this.#commit("--allow-empty", "-m", message);
  }

  /** 하던 일은 그대로 두고 파일 하나만 커밋한다. */
  commitOnly(path: string, message: string): void {
    this.#git("add", "--", path);
    if (this.#try("diff", "--cached", "--quiet", "--", path) === undefined) this.#commit("-m", message, "--only", "--", path);
  }

  /** 모델이 스스로 한 커밋을 풀어 하나로 모은다. 파일은 그대로다. */
  foldInto(start: string): void {
    if (this.head === start) return;
    if (this.#try("merge-base", "--is-ancestor", start, "HEAD") === undefined) throw new Error(`시작할 때의 커밋 ${start.slice(0, 7)}이(가) 지금 가지에 없습니다. 기록이 바뀌었으니 직접 확인하세요.`);
    this.#git("reset", "--soft", start);
  }

  /** 하던 일을 치운다. 버리지 않고 stash에 두며, 그 번호를 돌려준다. */
  setAside(message: string): string | undefined {
    const before = this.#try("rev-parse", "--verify", "--quiet", "refs/stash");
    this.#git(...IDENTITY, "stash", "push", "--include-untracked", "-m", message);
    const after = this.#try("rev-parse", "--verify", "--quiet", "refs/stash");
    return after === before ? undefined : after?.slice(0, 10);
  }

  #commit(...args: string[]) { this.#git(...IDENTITY, "commit", "--quiet", "--no-verify", ...args); }

  #run(args: string[]) {
    // 모델이 바꿀 수 있는 훅은 실행하지 않는다.
    return spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd: this.cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  }

  #git(...args: string[]): string {
    const { status, stdout, stderr, error } = this.#run(args);
    if (status !== 0) throw new Error(`git ${args.find((arg) => /^[a-z]/.test(arg) && !arg.includes("=")) ?? ""} 실패: ${(error?.message ?? stderr).trim()}`);
    return stdout.trimEnd();
  }

  #try(...args: string[]): string | undefined {
    const { status, stdout } = this.#run(args);
    return status === 0 ? stdout.trim() : undefined;
  }
}

const IDENTITY = ["-c", "user.name=mini-harness", "-c", "user.email=mini-harness@localhost"];
