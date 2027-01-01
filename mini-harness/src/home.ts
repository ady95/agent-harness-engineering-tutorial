import { createHash } from "node:crypto";
import { mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

/** 세션과 메모리를 두는 곳. 저장소 안에 두면 커밋에 섞이고, 저장소가 남의 기억을 심을 수도 있다. */
export function projectHome(cwd: string, kind: "sessions" | "memory"): string {
  const root = realpathSync(cwd);
  const name = `${basename(root).replace(/[^\p{L}\p{N}._-]/gu, "_") || "root"}-${createHash("sha256").update(root).digest("hex").slice(0, 8)}`;
  const folder = join(process.env.MINI_HARNESS_HOME || join(homedir(), ".mini-harness"), kind, name);
  // 대화에는 코드와 명령의 출력이 그대로 들어간다. 다른 사용자가 읽지 못하게 한다.
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return folder;
}
