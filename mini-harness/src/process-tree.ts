import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { closeSync, openSync } from "node:fs";

const windows = process.platform === "win32";
/** 명령을 해석할 셸. 모델에게도 알려야 문법에 맞는 명령을 쓴다. */
export const SHELL = windows ? "Windows PowerShell" : "bash";

const shellArgs = (command: string): [string, string[]] =>
  windows
    ? ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `[Console]::OutputEncoding=[Text.Encoding]::UTF8; & {\n${command}\n} | Out-Default; exit $LASTEXITCODE`]]
    : ["bash", ["-c", command]];

/** 새 프로세스 그룹에서 명령을 시작한다. 출력은 파이프가 아니라 파일로 바로 보낸다. */
export function spawnShell(command: string, { cwd, env, log }: { cwd: string; env: NodeJS.ProcessEnv; log: string }): ChildProcess {
  const [file, args] = shellArgs(command);
  const output = openSync(log, "a");
  try {
    return spawn(file, args, { cwd, env, stdio: ["ignore", output, output], detached: !windows, windowsHide: true });
  } finally {
    closeSync(output);
  }
}

/** 음수 PID는 그 번호의 프로세스 그룹 전체를 뜻한다. 받을 프로세스가 없으면 false다. */
function signalGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** 셸이 끝난 뒤에도 그룹에 남은 프로세스가 있는가. Windows에서는 알 수 없다. */
export const groupAlive = (pid: number): boolean => !windows && signalGroup(pid, 0);

/** 먼저 정리할 기회를 주고(TERM), 기다려도 남아 있으면 강제로 끝낸다(KILL). */
export async function killTree(pid: number, graceMs = 2000): Promise<void> {
  if (windows) {
    await new Promise((done) => spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).once("close", done).once("error", done));
    return;
  }
  signalGroup(pid, "SIGTERM");
  for (const until = Date.now() + graceMs; Date.now() < until; await Bun.sleep(20)) if (!groupAlive(pid)) return;
  signalGroup(pid, "SIGKILL");
}

/** 프로그램이 끝나는 순간에는 기다릴 수 없으므로 바로 강제로 끝낸다. */
export function killTreeNow(pid: number): void {
  if (windows) spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  else signalGroup(pid, "SIGKILL");
}
