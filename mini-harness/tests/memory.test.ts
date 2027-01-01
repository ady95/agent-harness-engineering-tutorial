import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProjectMemory, words } from "../src/memory.ts";

let root: string;
let count = 0;
const opened: ProjectMemory[] = [];
beforeAll(async () => { root = await mkdtemp(join(tmpdir(), "memory-")); });
afterAll(async () => {
  for (const memory of opened) memory.close();
  await rm(root, { recursive: true, force: true });
});
async function setup() {
  const cwd = join(root, `p${count++}`);
  await mkdir(cwd);
  await writeFile(join(cwd, "fees.csv"), "a,1\n");
  const open = (checkEvidence = true) => {
    const memory = new ProjectMemory({ cwd, path: join(root, `${cwd.slice(-2)}.sqlite3`), session: "s1", checkEvidence });
    opened.push(memory);
    return memory;
  };
  return { cwd, open, memory: open() };
}
const fact = (text: string, files: string[] = []) => ({ kind: "fact" as const, text, files });

test("한글은 조사가 붙어도, 두 글자여도 찾는다", async () => {
  expect(words("배송비는 rates.json")).toEqual(["배송", "송비", "비는", "rates", "json"]);
  const { memory } = await setup();
  await memory.add(fact("배송비는 fees.csv에서 고친다"));
  await memory.add(fact("로그는 stderr로 보낸다"));
  for (const query of ["배송비가 이상해요", "배송", "fees.csv", "FEES"]) expect((await memory.search(query)).map(({ id }) => id)).toEqual([1]);
  expect(await memory.search('" OR * (')).toEqual([]);
});

test("다른 세션에서 다시 열어도 남아 있고, 같은 말은 한 번만 적는다", async () => {
  const { memory, open } = await setup();
  await memory.add(fact("단위는 만분율이다", ["fees.csv"]));
  expect(await open().add(fact("단위는 만분율이다 "))).toBe(1);
  expect(await open().list()).toMatchObject([{ text: "단위는 만분율이다", session: "s1", evidence: [] }]);
});

test("근거 파일이 바뀌거나 없어지면 믿지 말라고 표시한다", async () => {
  const { cwd, memory, open } = await setup();
  await memory.add(fact("a의 값은 1이다", ["fees.csv"]));
  expect(await memory.brief("a의 값")).toContain("근거 fees.csv");
  await writeFile(join(cwd, "fees.csv"), "a,2\n");
  expect(await memory.brief("a의 값")).toContain("주의: 적은 뒤에 근거가 바뀜(fees.csv)");
  expect(await open(false).brief("a의 값")).not.toContain("주의");
  await rm(join(cwd, "fees.csv"));
  expect((await memory.list())[0]!.changed).toEqual(["fees.csv"]);
});

test("무효로 만든 기억은 쓰지 않지만 이유와 함께 남는다", async () => {
  const { memory } = await setup();
  await memory.add(fact("값은 1이다"));
  memory.invalidate(1, "지금은 2다");
  expect(await memory.brief("값")).toBeUndefined();
  expect(await memory.search("값은")).toEqual([]);
  expect(await memory.list("invalid")).toMatchObject([{ id: 1, reason: "지금은 2다" }]);
  expect(() => memory.invalidate(1, "또")).toThrow("m1");
});

test("비밀로 보이는 값, 너무 긴 글, 없는 근거, 폴더 밖의 근거는 받지 않는다", async () => {
  const { memory } = await setup();
  for (const text of [`키는 sk-${"a".repeat(24)}`, "password = hunter2hunter", "-----BEGIN PRIVATE KEY-----"]) expect(memory.add(fact(text))).rejects.toThrow("비밀번호나 키");
  await memory.add(fact("비밀번호는 .env의 DB_PASSWORD에 있다"));
  expect(memory.add(fact("가".repeat(501)))).rejects.toThrow("501자");
  expect(memory.add(fact("a", ["none.csv"]))).rejects.toThrow("근거 파일이 없습니다");
  expect(memory.add(fact("a", ["../"]))).rejects.toThrow("근거 파일이 없습니다");
});

test("기억이 많으면 요청과 가까운 것만 붙이고, 나머지는 몇 개인지 알린다", async () => {
  const { memory } = await setup();
  for (let index = 0; index < 20; index++) await memory.add(fact(`모듈 ${index}의 설명`));
  await memory.add(fact("환불 수수료는 정산 뒤에 계산한다"));
  const brief = (await memory.brief("환불 수수료를 고쳐 주세요"))!;
  expect(brief).toContain("환불 수수료는");
  expect(brief).toMatch(/이 밖에도 \d+개/);
});
