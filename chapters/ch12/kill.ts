// 명령을 멈추는 방법에 따라 무엇이 남는지 비교한다. 모델을 부르지 않는다.
// 사용법: bun chapters/ch12/kill.ts
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { killTree } from "../../mini-harness/src/process-tree.ts";

const windows = process.platform === "win32";
const dir = await mkdtemp(join(tmpdir(), "kill-"));
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** 셸이 개발 서버를, 개발 서버가 작업 프로세스를 띄운 모습을 흉내 낸다. */
await Bun.write(join(dir, "server.js"), `
import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
const [kind] = process.argv.slice(2);
if (kind === "stubborn") process.on("SIGTERM", () => {});
appendFileSync("pids", process.pid + "\\n");
if (kind !== "worker") spawn(process.execPath, ["server.js", "worker"], { stdio: "ignore", detached: kind === "escape" });
setInterval(() => {}, 1000);
`);
const bun = process.execPath;
const SCENES = { "평범한 서버": "plain", "TERM을 무시하는 서버": "stubborn", "작업 프로세스가 그룹을 벗어남": "escape" };
const METHODS: Record<string, (pid: number) => Promise<void> | void> = {
  "셸만 끝내기": (pid) => { process.kill(pid, "SIGTERM"); },
  "셸만 강제로": (pid) => { process.kill(pid, "SIGKILL"); },
  "killTree": (pid) => killTree(pid),
};

console.log(`| 상황 | 방법 | 남은 프로세스 | 걸린 시간 |\n|---|---|---:|---:|`);
for (const [scene, kind] of Object.entries(SCENES)) {
  for (const [method, kill] of Object.entries(METHODS)) {
    await rm(join(dir, "pids"), { force: true });
    const command = windows ? `& '${bun}' server.js ${kind}; echo done` : `'${bun}' server.js ${kind}; echo done`;
    const [file, args] = windows ? ["powershell.exe", ["-NoProfile", "-Command", command]] as const : ["bash", ["-c", command]] as const;
    const shell = spawn(file, args, { cwd: dir, stdio: "ignore", detached: !windows, windowsHide: true });
    let pids: number[] = [];
    while (pids.length < 2) {
      await Bun.sleep(50);
      pids = (await Bun.file(join(dir, "pids")).text().catch(() => "")).trim().split("\n").filter(Boolean).map(Number);
    }
    const started = performance.now();
    await kill(shell.pid!);
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    await Bun.sleep(300);
    const left = pids.filter(alive);
    console.log(`| ${scene} | ${method} | ${left.length}/2 | ${seconds}초 |`);
    for (const pid of left) process.kill(pid, "SIGKILL");
    if (alive(shell.pid!)) process.kill(shell.pid!, "SIGKILL");
    await Bun.sleep(100);
  }
}
await rm(dir, { recursive: true, force: true, maxRetries: 5 });
