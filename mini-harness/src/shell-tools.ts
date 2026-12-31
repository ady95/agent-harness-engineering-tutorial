import { stat } from "node:fs/promises";
import { cut, headTail, plain, type View } from "./output-view.ts";
import { inside } from "./paths.ts";
import { describe, read, sizeOf, type Entry, type ProcessTable } from "./process-table.ts";
import { SHELL } from "./process-tree.ts";
import type { ObjectSchema, Schema } from "./schema.ts";
import type { Tool } from "./tool-runtime.ts";

const MAX_LOG = 50 * 1024 * 1024;
const MAX_RUNNING = 5;
const text = (description: string): Schema => ({ type: "string", description });
const whole = (description: string, minimum: number, maximum: number): Schema => ({ type: "integer", description, minimum, maximum });
const object = (properties: Record<string, Schema>): ObjectSchema => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const DIRECTORY = text("실행할 폴더. 작업 폴더 기준이며, 보통은 .");

async function folder(cwd: string, path: string): Promise<string> {
  const target = await inside(cwd, path || ".");
  if (!(await stat(target).catch(() => undefined))?.isDirectory()) throw new Error(`없는 폴더입니다: ${path}`);
  return target;
}

export function createShellTools(processes: ProcessTable, { view = headTail(40, 160) }: { view?: View } = {}): Tool[] {
  const show = async (entry: Entry) => view(await read(entry), entry.id) || "(출력 없음)";

  const runCommand: Tool = {
    name: "run_command",
    description: `${SHELL} 명령을 실행하고 끝날 때까지 기다린다. 테스트, 빌드, 형식 검사, git 조회에 쓴다. 긴 출력은 알아서 줄이고 전체를 보관하므로 | tail을 붙이지 않는다. 끝나지 않는 서버는 start_process로 실행한다. 파일을 읽고 찾고 고칠 때는 전용 도구를 쓴다.`,
    parameters: object({ command: text("실행할 명령"), directory: DIRECTORY, timeout_sec: whole("기다릴 시간(초). 보통은 120", 1, 600) }),
    tier: "exec",
    // 시간 초과와 중단을 여기서 처리해야 프로세스를 정리한 뒤에 돌아갈 수 있다.
    timeoutMs: Infinity,
    async execute({ command, directory, timeout_sec }, { cwd, signal }) {
      const entry = await processes.start(command, await folder(cwd, directory));
      const until = Date.now() + timeout_sec * 1000;
      let reason = "";
      while (!entry.exit && !reason) {
        await Promise.race([entry.exited, Bun.sleep(100)]);
        if (entry.exit) break;
        if (signal.aborted) reason = "중단되었습니다.";
        else if (Date.now() > until) reason = `${timeout_sec}초 안에 끝나지 않아 멈췄습니다. 계속 떠 있는 프로그램이면 start_process를 쓰세요.`;
        else if (sizeOf(entry) > MAX_LOG) reason = "출력이 50MB를 넘어 멈췄습니다.";
      }
      const left = await processes.stop(entry);
      signal.throwIfAborted();
      if (reason) throw new Error(`${reason}\n여기까지의 출력(${entry.id}):\n${await show(entry)}`);
      const seconds = ((Date.now() - entry.started) / 1000).toFixed(1);
      const notice = left ? "\n명령이 뒤에 남긴 프로세스를 정리했습니다. 계속 떠 있어야 하면 start_process를 쓰세요." : "";
      return `${describe(entry)} (${entry.id}, ${seconds}초)${notice}\n${await show(entry)}`;
    },
  };

  const startProcess: Tool = {
    name: "start_process",
    description: `개발 서버처럼 끝나지 않는 ${SHELL} 명령을 뒤에서 실행한다. 준비될 때까지 기다린 뒤 번호를 돌려준다. 다 쓰면 stop_process로 끝낸다.`,
    parameters: object({ command: text("실행할 명령. &를 붙이지 않는다"), directory: DIRECTORY, ready_text: text("준비되면 로그에 나오는 글. 모르면 빈 문자열"), timeout_sec: whole("준비를 기다릴 시간(초). 보통은 30", 1, 120) }),
    tier: "exec",
    timeoutMs: Infinity,
    async execute({ command, directory, ready_text, timeout_sec }, { cwd, signal }) {
      if (processes.running().length >= MAX_RUNNING) throw new Error(`한꺼번에 ${MAX_RUNNING}개까지만 실행합니다. 쓰지 않는 것을 stop_process로 끝내세요.\n${processes.list()}`);
      const entry = await processes.start(command, await folder(cwd, directory), true);
      // 준비를 알리는 글을 모르면 바로 죽지 않는지만 잠깐 지켜본다.
      const until = Date.now() + (ready_text ? timeout_sec * 1000 : 2000);
      let ready = false;
      while (!entry.exit && !ready && Date.now() < until && !signal.aborted) {
        await Promise.race([entry.exited, Bun.sleep(100)]);
        ready = ready_text !== "" && plain(await read(entry)).includes(ready_text);
      }
      if (signal.aborted) await processes.stop(entry);
      signal.throwIfAborted();
      if (entry.exit) {
        await processes.stop(entry);
        throw new Error(`바로 끝났습니다. ${describe(entry)} (${entry.id})\n${await show(entry)}`);
      }
      const state = ready ? "준비되었습니다." : ready_text ? `${timeout_sec}초 동안 "${ready_text}"가 나오지 않았지만 아직 실행 중입니다.` : "실행 중입니다.";
      return `${entry.id}: ${state}\n${await show(entry)}`;
    },
  };

  const readOutput: Tool = {
    name: "read_output",
    description: "실행했거나 실행 중인 명령의 전체 로그를 본다. 생략된 곳을 볼 때, 서버의 새 로그를 볼 때 쓴다.",
    parameters: object({
      id: text("p1 같은 번호"), search: text("이 글이 있는 줄과 둘레만 본다. 대소문자를 가리지 않고, 여러 글은 |로 나눈다. 모두 보려면 빈 문자열"),
      start_line: whole("볼 첫 줄. 0이면 마지막 부분", 0, 10_000_000), line_count: whole("볼 줄 수. 보통은 100", 1, 500),
    }),
    tier: "read",
    async execute({ id, search, start_line, line_count }) {
      const entry = processes.get(id);
      const lines = plain(await read(entry)).trimEnd().split("\n");
      const head = `${id} (${describe(entry)}, 모두 ${lines.length.toLocaleString()}줄)`;
      const wanted = search.toLowerCase().split("|").filter(Boolean);
      let picked = lines.map((_, index) => index);
      if (wanted.length > 0) {
        const near = new Set(lines.flatMap((line, index) => (wanted.some((word: string) => line.toLowerCase().includes(word)) ? [index - 2, index - 1, index, index + 1, index + 2] : [])));
        picked = picked.filter((index) => near.has(index));
        if (picked.length === 0) return `${head}\n일치하는 줄이 없습니다.`;
      }
      const from = start_line === 0 ? (wanted.length > 0 ? 0 : Math.max(0, picked.length - line_count)) : picked.findIndex((index) => index >= start_line - 1);
      if (from < 0) return `${head}\n${start_line}줄 뒤에는 볼 줄이 없습니다.`;
      const shown = picked.slice(from, from + line_count);
      const rest = picked.length - from - shown.length;
      return `${head}\n${shown.map((index) => `${index + 1}:${cut(lines[index]!)}`).join("\n")}${rest > 0 ? `\n… ${rest.toLocaleString()}줄이 더 있습니다. start_line을 ${shown.at(-1)! + 2}(으)로 하면 이어서 볼 수 있습니다.` : ""}`;
    },
  };

  const stopProcess: Tool = {
    name: "stop_process",
    description: "start_process로 실행한 프로세스를 자식까지 모두 끝낸다.",
    parameters: object({ id: text("p1 같은 번호") }),
    // 스스로 시작한 것만 끝낼 수 있으므로 묻지 않는다. 읽기와 함께 실행하지는 않는다.
    tier: "write",
    async execute({ id }) {
      const entry = processes.get(id);
      return (await processes.stop(entry)) ? `${id}을(를) 끝냈습니다.` : `${id}은(는) 이미 끝났습니다. ${describe(entry)}`;
    },
  };
  return [runCommand, startProcess, readOutput, stopProcess];
}
