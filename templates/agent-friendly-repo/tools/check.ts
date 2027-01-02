// 저장소의 규칙을 검사한다. 사용법: bun tools/check.ts [--base 견줄 커밋. 기본값 HEAD]
// 오류마다 어디가, 왜, 어떻게 고치면 되는지를 적는다. 읽는 쪽이 사람이든 에이전트든 바로 고칠 수 있어야 한다.
import { existsSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { base: { type: "string", default: "HEAD" } } });
const problems: string[] = [];
const report = (where: string, what: string, how: string) => problems.push(`${where}\n  ${what}\n  고치는 법: ${how}`);
const files = async (pattern: string) => (await Array.fromAsync(new Bun.Glob(pattern).scan("."))).map((path) => path.replaceAll("\\", "/")).sort();
const read = (path: string) => Bun.file(path).text();

/** 한 줄씩 보고 찾는 규칙 */
const LINE_RULES = [
  { name: "구조", in: /^src\/routes\//, find: /^import (?!type ).*from "\.\.\/data\//, why: "routes는 data를 직접 부르지 않습니다.", how: "src/services에 함수를 두고 그것을 부르세요." },
  { name: "구조", in: /^src\/(services|data)\//, find: /from "\.\.\/routes\//, why: "안쪽 폴더는 routes를 부르지 않습니다.", how: "내보낼 모양은 routes에서 만드세요." },
  { name: "구조", in: /^src\/shared\//, find: /from "\.\.\//, why: "shared는 다른 폴더를 부르지 않습니다.", how: "한 기능에만 쓰는 함수라면 그 기능의 service로 옮기세요." },
  { name: "시각", in: /^src\/(?!shared\/clock\.ts)/, find: /new Date\(\)|Date\.now\(\)/, why: "테스트에서 시각을 바꿀 수 없습니다.", how: "src/shared/clock.ts의 clock.now()를 쓰세요." },
  { name: "금액", in: /^src\/(routes|services)\//, find: /Math\.(round|floor|ceil|trunc)\(/, why: "금액을 저마다 다르게 다듬으면 정산이 어긋납니다. 원 아래는 버립니다.", how: "src/shared/money.ts의 rateOf나 floorWon을 쓰세요." },
  { name: "오류", in: /^src\/(routes|services)\//, find: /throw new Error\(|Response\.json\(/, why: "앱이 알아볼 수 있는 오류 코드가 나가지 않습니다.", how: 'src/shared/errors.ts의 ERRORS에 코드를 더하고 throw new AppError("코드")를 쓰세요.' },
];
/** 규칙이 생기기 전의 코드. 여기에 더하지 않는다. 고치면 뺀다. */
const OLD: Record<string, string[]> = {
  "src/routes/points.ts": ["구조", "오류"],
  "src/services/points.ts": ["시각", "금액", "오류"],
  "src/services/reviews.ts": ["시각", "오류"],
};

for (const path of await files("src/**/*.ts")) {
  const lines = (await read(path)).split("\n");
  const left = new Set(OLD[path]);
  for (const rule of LINE_RULES.filter((rule) => rule.in.test(path))) lines.forEach((line, index) => {
    if (!rule.find.test(line)) return;
    if (OLD[path]?.includes(rule.name)) left.delete(rule.name);
    else report(`${path}:${index + 1} [${rule.name}] ${line.trim()}`, rule.why, rule.how);
  });
  for (const name of left) report(`tools/check.ts [${name}]`, `${path}은(는) 이제 이 규칙을 지킵니다.`, "OLD에서 빼서 다시 나빠지지 않게 하세요.");
}

// 코드와 함께 바뀌어야 하는 것
const git = Bun.spawnSync(["git", "status", "--porcelain", "-uall", "--no-renames"]);
const diff = Bun.spawnSync(["git", "diff", "--name-only", "--no-renames", `${values.base}...HEAD`]);
if (git.success && diff.success) {
  const changed = [...git.stdout.toString().split("\n").filter(Boolean).map((line) => line.slice(3)), ...diff.stdout.toString().split("\n").filter(Boolean)];
  const source = changed.filter((path) => /^src\/(routes|services)\//.test(path));
  if (source.length > 0 && !changed.some((path) => path.startsWith("tests/"))) report(`${source.join(", ")} [테스트]`, "코드가 바뀌었는데 tests는 그대로입니다.", "바꾼 동작의 테스트를 더하세요. 거절하는 경우도 넣으세요.");
  if (source.length > 0 && !changed.includes("CHANGELOG.md")) report("CHANGELOG.md [변경 기록]", "코드가 바뀌었는데 변경 기록은 그대로입니다.", '"다음 버전" 아래에 고객이 알아챌 변화를 한 줄 더하세요. 그런 변화가 없으면 "안쪽:"으로 시작하세요.');
}

// 문서가 가리키는 것이 정말 있는가
const scripts = Object.keys((await Bun.file("package.json").json()).scripts);
for (const path of [...await files("*.md"), ...await files("docs/**/*.md")]) {
  const text = await read(path);
  for (const [, link] of text.matchAll(/\]\((?!https?:|#)([^)#]+)[^)]*\)/g)) if (!existsSync(join(dirname(path), link!))) report(`${path} [문서]`, `없는 파일을 가리킵니다: ${link}`, "옮긴 곳으로 고치거나 지우세요.");
  for (const [, name] of text.matchAll(/`(src\/[\w./-]+)`/g)) if (!existsSync(normalize(name!))) report(`${path} [문서]`, `없는 경로를 적었습니다: ${name}`, "옮긴 곳으로 고치거나 지우세요.");
  for (const [, name] of text.matchAll(/bun run ([\w:-]+)/g)) if (!scripts.includes(name!)) report(`${path} [문서]`, `package.json에 없는 명령입니다: bun run ${name}`, "지금 쓰는 명령으로 고치세요.");
}
const API = "docs/rules/api.md";
if (existsSync(API)) {
  const { routes } = await import("../src/app.ts");
  const real = new Set(routes.map(({ method, path }) => `${method} ${path}`));
  const written = new Set([...(await read(API)).matchAll(/^\| `((?:GET|POST) [^`]+)`/gm)].map(([, name]) => name!));
  for (const name of real) if (!written.has(name)) report(`${API} [문서]`, `코드에는 있는데 표에는 없는 주소입니다: ${name}`, "표에 한 줄을 더하세요.");
  for (const name of written) if (!real.has(name)) report(`${API} [문서]`, `표에는 있는데 코드에는 없는 주소입니다: ${name}`, "표에서 지우세요.");
}

if (problems.length > 0) {
  console.error(`${problems.join("\n\n")}\n\n규칙 ${problems.length}건을 어겼습니다.`);
  process.exit(1);
}
console.log("규칙을 모두 지켰습니다.");
