import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent } from "../src/agent.ts";
import { Compactor } from "../src/compactor.ts";
import type { AssistantMessage, CallModel, Message } from "../src/provider.ts";
import { Session } from "../src/session.ts";
import { ToolRuntime, type Tool } from "../src/tool-runtime.ts";

let root: string;
let count = 0;
const before = process.env.MINI_HARNESS_HOME;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "session-"));
  process.env.MINI_HARNESS_HOME = join(root, "home");
});
afterAll(async () => {
  if (before === undefined) delete process.env.MINI_HARNESS_HOME; else process.env.MINI_HARNESS_HOME = before;
  await rm(root, { recursive: true, force: true });
});
async function project() {
  const cwd = join(root, `p${count++}`);
  await mkdir(cwd);
  return cwd;
}
const user = (text: string): Message => ({ role: "user", text });
const said = (text: string): AssistantMessage => ({ role: "assistant", model: "fake", content: [{ type: "text", text }] });
const wants = (id: string, name: string): AssistantMessage => ({ role: "assistant", model: "fake", content: [{ type: "tool_call", id, name, arguments: "{}" }] });
const save = (session: Session, ...messages: Message[]) => messages.forEach((message) => session.add({ type: "message", message }));
const model = (answers: AssistantMessage[], seen: Message[][] = []): CallModel => async function* ({ messages }) {
  seen.push(structuredClone(messages));
  yield { type: "done", message: answers.shift()!, usage: { input: 1, cachedInput: 0, output: 1 }, stop: "end" };
};

test("저장한 대화를 그대로 되살리고, 빈 세션은 파일을 만들지 않는다", async () => {
  const cwd = await project();
  Session.create(cwd).close();
  expect(Session.list(cwd)).toEqual([]);
  const session = Session.create(cwd);
  save(session, user("안녕\n하세요"), said("네"));
  session.close();
  const again = Session.open(session.path);
  expect(again.messages).toEqual([user("안녕\n하세요"), said("네")]);
  again.close();
  expect(Session.list(cwd)).toMatchObject([{ id: session.id, title: "안녕\n하세요", turns: 1 }]);
  expect(Session.list(await project())).toEqual([]);
});

test("쓰다가 끊긴 마지막 줄은 버리고, 그 뒤에 이어 써도 망가지지 않는다", async () => {
  const session = Session.create(await project());
  save(session, user("하나"), said("둘"));
  session.close();
  await appendFile(session.path, '{"id":3,"parent":2,"type":"message","message":{"role":"user","text":"반만');
  const again = Session.open(session.path);
  save(again, user("셋"));
  again.close();
  const last = Session.open(session.path);
  expect(last.messages).toEqual([user("하나"), said("둘"), user("셋")]);
  last.close();
});

test("가운데 줄이 망가졌으면 조용히 건너뛰지 않고 알린다", async () => {
  const session = Session.create(await project());
  save(session, user("하나"), said("둘"));
  session.close();
  const text = await readFile(session.path, "utf8");
  await writeFile(session.path, text.replace('"하나"', '"하나'));
  expect(() => Session.open(session.path)).toThrow("2번째 줄");
});

test("예전 요청 앞으로 돌아가면 갈라지고, 원래 대화도 파일에 남는다", async () => {
  const session = Session.create(await project());
  save(session, user("하나"), said("답1"), user("둘"), said("답2"));
  session.rewind(session.turns[1]!);
  save(session, user("다른 둘"));
  expect(session.messages).toEqual([user("하나"), said("답1"), user("다른 둘")]);
  session.close();
  const again = Session.open(session.path);
  expect(again.messages).toEqual([user("하나"), said("답1"), user("다른 둘")]);
  again.close();
  expect(await readFile(session.path, "utf8")).toContain("답2");
});

test("쓰고 있는 세션은 다른 쪽이 열 수 없고, 주인이 꺼진 잠금은 넘겨받는다", async () => {
  const session = Session.create(await project());
  save(session, user("하나"));
  expect(() => Session.open(session.path)).toThrow("쓰고 있는 세션");
  const dead = Bun.spawn([process.execPath, "-e", ""]);
  await dead.exited;
  await writeFile(`${session.path}.lock`, String(dead.pid));
  const taken = Session.open(session.path);
  expect(taken.messages).toHaveLength(1);
  taken.close();
});

test("요약한 상태까지 되살려, 이어 간 뒤에도 같은 요청을 보낸다", async () => {
  const session = Session.create(await project());
  const create = (onCompact?: (state: any) => void) => new Compactor({ budget: 3_000, onCompact: onCompact && (({ state }) => onCompact(state)) });
  const messages: Message[] = [user("시작"), ...["a", "b", "c", "d"].flatMap((id): Message[] => [wants(id, "read_file"), { role: "tool", callId: id, text: "x".repeat(4_000), failed: false }])];
  save(session, ...messages);
  const first = create((state) => session.add({ type: "compaction", state }));
  const call = async () => said("요약한 내용");
  const sent = await first.build({ instructions: "", tools: [], messages }, call);
  expect(first.history).toHaveLength(1);
  session.close();

  const again = Session.open(session.path);
  const second = create();
  second.restore(again.compaction);
  expect(await second.build({ instructions: "", tools: [], messages: again.messages }, async () => { throw new Error("다시 요약하면 안 된다"); })).toEqual(sent);
  // 요약하기 전의 요청으로 돌아가면 요약도 없던 일이 된다.
  again.rewind(again.turns[0]!);
  expect(again.compaction).toBeUndefined();
  again.close();
});

test("도구를 실행하다 꺼졌으면, 다시 실행하지 않고 결과를 모른다고 알린다", async () => {
  const session = Session.create(await project());
  save(session, user("보내 줘"), wants("c1", "send"));
  session.close();
  const again = Session.open(session.path);
  let runs = 0;
  const send: Tool = { name: "send", description: "", parameters: { type: "object", properties: {}, required: [], additionalProperties: false }, tier: "exec", execute: async () => `${++runs}` };
  const seen: Message[][] = [];
  const agent = new Agent({ instructions: "", tools: new ToolRuntime([send], { cwd: root }), callModel: model([said("확인했습니다")], seen), messages: again.messages });
  agent.subscribe((event) => { if (event.type === "message") again.add({ type: "message", message: event.message }); });
  expect(agent.unfinished).toBe(true);
  expect((await agent.resume()).stop).toBe("done");
  expect(runs).toBe(0);
  expect(seen[0]!.at(-1)).toMatchObject({ role: "tool", callId: "c1", failed: true, text: expect.stringContaining("알 수 없습니다") });
  expect(again.messages).toEqual(agent.messages);
  again.close();
});
