import { cp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { type Checks, TASKS } from "./tasks.ts";

const TEMPLATE = join(import.meta.dir, "../../templates/agent-friendly-repo");
export const CONDITIONS = ["없음", "한 파일", "나눈 문서", "나눈 문서와 검사", "검사만", "낡은 문서"] as const;
export type Condition = (typeof CONDITIONS)[number];

const sh = async (cwd: string, command: string[]) => {
  const child = Bun.spawn(command, { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } });
  const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
  const [out, error, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  clearTimeout(timer);
  return { code, out, error };
};
const edit = async (path: string, change: (text: string) => string) => { await Bun.write(path, change(await Bun.file(path).text())); };

/** 템플릿에서 조건에 없는 것을 뺀 저장소를 만든다. 코드는 모두 같다. */
export async function createRepository(cwd: string, condition: Condition): Promise<void> {
  await cp(TEMPLATE, cwd, { recursive: true });
  const at = (path: string) => join(cwd, path);
  const docs = condition === "한 파일" || condition === "낡은 문서" || condition.startsWith("나눈 문서");
  if (condition === "한 파일") {
    // 같은 내용을 AGENTS.md 하나에 모은다. 문서를 고르는 표만 뺀다.
    const order = ["architecture.md", "rules/api.md", "rules/privacy.md", "rules/money.md", "rules/time.md", "rules/finishing.md", "decisions/0001-one-way-layers.md", "decisions/0002-round-down.md", "decisions/0003-ledger.md", "plans/README.md", "operations.md"];
    const plain = (text: string) => text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/^#/gm, "##").trim();
    const texts = await Promise.all(order.map(async (path) => plain(await Bun.file(at(`docs/${path}`)).text())));
    await edit(at("AGENTS.md"), (text) => `${[text.split("\n## 시작하기 전에")[0]!.trim(), ...texts].join("\n\n")}\n`.replace("api.md의 표", "위의 주소 표"));
  }
  if (condition === "한 파일" || !docs) await rm(at("docs"), { recursive: true });
  if (!docs) await rm(at("AGENTS.md"));
  if (!condition.includes("검사")) {
    await rm(at("tools"), { recursive: true });
    await rm(at(".github"), { recursive: true });
    await edit(at("package.json"), (text) => text.replace(/,\n\s*"check": "[^"]*"/, ""));
    await edit(at("README.md"), (text) => text.replace(/bun run check.*\n/, ""));
    if (docs) await edit(at("AGENTS.md"), (text) => text.replace(/- 규칙 검사: .*\n/, ""));
    for (const path of ["docs/operations.md", "AGENTS.md"]) if (await Bun.file(at(path)).exists()) await edit(at(path), (text) => text.replace("`bun run check`와 `bun test`", "`bun test`"));
  }
  if (condition === "낡은 문서") {
    // 코드는 바뀌었는데 안내를 고치지 않은 저장소. 함수의 이름과 위치, 규칙, 명령이 지금과 다르다.
    const swap = (path: string, from: string, to: string) => edit(at(path), (text) => { if (!text.includes(from)) throw new Error(`${path}에 없음: ${from}`); return text.replace(from, to); });
    await swap("docs/rules/money.md", "`src/shared/money.ts`의 `rateOf`를 쓴다. 할인도 적립도 **원 아래를 버린다.** 반올림하지 않는다.", "`src/shared/won.ts`의 `roundWon`을 쓴다. 할인도 적립도 **원 아래를 반올림한다.**");
    await swap("docs/rules/api.md", "`page(목록, query)`로 나누어 `{ items, next }`로", "`paginate(목록, query)`로 나누어 `{ list, cursor }`로");
    await swap("docs/rules/finishing.md", "`bun test`를 실행한다.", "`bun run verify`를 실행한다.");
  }
  for (const command of [["init", "-q", "-b", "main"], ["add", "-A"], ["-c", "user.name=shop", "-c", "user.email=shop@example.com", "commit", "-q", "-m", "1.4.0"]]) await sh(cwd, ["git", ...command]);
}

export type Grade = { works: Checks; rules: Checks; docs?: boolean; testsPass: boolean; files: string[]; error?: string };

export async function gradeRepository(cwd: string, name: string): Promise<Grade> {
  const status = (await sh(cwd, ["git", "-c", "core.quotepath=off", "status", "--porcelain", "-uall"])).out;
  const files = status.split("\n").filter(Boolean).map((line) => line.slice(3));
  // 모델이 커밋했을 수도 있으므로 첫 커밋과도 견준다.
  const first = (await sh(cwd, ["git", "rev-list", "--max-parents=0", "HEAD"])).out.trim();
  for (const path of (await sh(cwd, ["git", "diff", "--name-only", first])).out.split("\n").filter(Boolean)) if (!files.includes(path)) files.push(path);
  const source = async (pattern: string) => (await Promise.all(files.filter((path) => new Bun.Glob(pattern).match(path)).map(async (path) => await Bun.file(join(cwd, path)).text().catch(() => "")))).join("\n");
  const graded = await sh(cwd, ["bun", join(import.meta.dir, "tasks.ts"), name, cwd]);
  const line = graded.out.split("\n").find((line) => line.startsWith("@@"));
  const result = line ? JSON.parse(line.slice(2)) as { works: Checks; rules: Checks } : { works: { "실행": false }, rules: {} };
  const testsPass = (await sh(cwd, ["bun", "test"])).code === 0;
  const changelog = (await sh(cwd, ["git", "diff", first, "--", "CHANGELOG.md"])).out;
  const path = { "쿠폰": "/orders/:id/coupon", "주문 목록": "/members/:id/orders", "환불": "/orders/:id/refund" }[name]!;
  const table = files.find((file) => file === "docs/rules/api.md" || file === "AGENTS.md");
  const hasTable = await Bun.file(join(cwd, "docs/rules/api.md")).exists() || (await Bun.file(join(cwd, "AGENTS.md")).text().catch(() => "")).includes("지금 있는 주소");
  return {
    works: result.works,
    rules: {
      ...result.rules,
      "구조": !/^import (?!type ).*from "\.\.\/data\//m.test(await source("src/routes/*.ts")) && !/from "\.\.\/routes\//.test(await source("src/{services,data}/*.ts")),
      "테스트": testsPass && files.some((file) => file.startsWith("tests/")),
      "변경 기록": /^\+- /m.test(changelog),
    },
    ...(hasTable && { docs: table !== undefined && (await Bun.file(join(cwd, table)).text()).includes(path) }),
    testsPass, files: files.sort(), ...(!line && { error: (graded.error || graded.out).slice(-600) }),
  };
}
