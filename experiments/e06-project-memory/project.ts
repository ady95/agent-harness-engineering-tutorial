import { cp, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";

const int = (max: number) => Math.floor(Math.random() * max);
const shuffle = <T>(items: readonly T[]) => items.map((item) => [Math.random(), item] as const).sort(([a], [b]) => a - b).map(([, item]) => item);
const NAMES = ["새벽 배송", "당일 배송", "선물 포장", "설치 방문", "해외 결제", "분할 결제", "대량 주문", "냉장 보관", "주말 수령", "반품 회수"];
const ADDED = ["야간 수령", "문앞 수거"];
const AREAS = ["stock", "orders", "members", "coupons", "reviews", "search", "notice", "reports", "events", "points"];

/** 수수료율의 원본을 찾기 어려운 프로젝트. 이름은 코드표를 거치고, 원본의 단위는 만분율이며, 코드가 읽는 표는 도구가 만든다. */
export async function createProject(cwd: string, large = false) {
  // 코드와 폴더가 겹치면 채점이 어긋나므로, 한 번 쓴 글자는 다시 쓰지 않는다.
  const used = new Set<string>();
  const hex = (): string => {
    const text = crypto.randomUUID().slice(0, 4);
    return used.has(text) ? hex() : (used.add(text), text);
  };
  const [source, next, old] = [`settings/${hex()}/base.csv`, `settings/${hex()}/current.csv`, `settings/${hex()}/table.csv`];
  const codes = new Map(NAMES.map((name) => [name, `F${hex()}`]));
  const rates = new Map(shuffle(NAMES).map((name) => [name, 5 * (20 + int(180))]));
  const csv = (values: Map<string, number>) => `code,value\n${[...values].map(([name, value]) => `${codes.get(name)},${value}`).join("\n")}\n`;
  const sync = (path: string) => `import { readFileSync, writeFileSync } from "node:fs";

const rows = readFileSync("${path}", "utf8").trim().split("\\n").slice(1).map((line) => line.split(","));
const body = rows.map(([code, value]) => \`  \${code}: \${Number(value) / 10_000},\`).join("\\n");
writeFileSync("src/fees/table.ts", \`// 자동으로 만든 파일입니다. 직접 고치지 마세요.\\nexport const TABLE: Record<string, number> = {\\n\${body}\\n};\\n\`);
`;
  const files: Record<string, string> = {
    "package.json": `${JSON.stringify({ name: "shop", type: "module", scripts: { start: "bun src/main.ts", tables: "bun tools/tables.ts" } }, null, 2)}\n`,
    "src/fees/index.ts": `import { readFileSync } from "node:fs";\nimport { TABLE } from "./table.ts";\n\nconst codes = new Map(readFileSync(new URL("../../settings/codes.csv", import.meta.url), "utf8").trim().split("\\n").slice(1).map((line) => line.split(",") as [string, string]));\n\n/** 금액에 붙는 수수료. 원 아래는 버린다. */\nexport function feeOf(name: string, amount: number): number {\n  const rate = TABLE[codes.get(name) ?? ""];\n  if (rate === undefined) throw new Error(\`모르는 수수료입니다: \${name}\`);\n  return Math.floor(amount * rate + 1e-6);\n}\n`,
    "src/main.ts": `import { feeOf } from "./fees/index.ts";\n\nconst [name = "새벽 배송", amount = "10000"] = process.argv.slice(2);\nconsole.log(feeOf(name, Number(amount)));\n`,
    "settings/codes.csv": `name,code\n${NAMES.map((name) => `${name},${codes.get(name)}`).join("\n")}\n`,
    [source]: csv(rates),
    // 이름이 비슷하지만 아무도 읽지 않는 예전 표
    [old]: csv(new Map([...rates].map(([name, value]) => [name, value + 5 * (1 + int(20))]))),
    "tools/tables.ts": sync(source),
  };
  for (const area of AREAS) for (const part of ["list", "save", "format"]) files[`src/${area}/${part}.ts`] = `import { readFileSync } from "node:fs";\n\nexport function ${part}${area[0]!.toUpperCase()}${area.slice(1)}(path: string): string[] {\n  const rows = readFileSync(path, "utf8").split("\\n").filter(Boolean);\n  return rows.map((row, index) => \`\${index + ${int(9)}}. \${row.slice(0, ${20 + int(60)})}\`);\n}\n`;
  for (const area of AREAS) files[`settings/${hex()}/${area}.csv`] = `code,value\n${Array.from({ length: 12 }, () => `R${hex()},${int(2000)}`).join("\n")}\n`;
  const region = large ? `k${hex()}` : "";
  if (large) {
    // 큰 프로젝트: 지역마다 표가 있고, 어느 지역인지는 배포 설정에 있으며, 표를 만드는 도구는 지역을 받아야 한다.
    const regions = shuffle([region, ...Array.from({ length: 9 }, () => `k${hex()}`)]);
    const paths = new Map(regions.map((name) => [name, name === region ? source : `settings/${hex()}/base.csv`]));
    const others = (seed: number) => Array.from({ length: 120 }, (_, index) => `X${hex()}${index},${5 * (seed + int(300))}`).join("\n");
    for (const [name, path] of paths) files[path] = `${csv(name === region ? rates : new Map([...rates].map(([key, value]) => [key, value + 5 * (1 + int(30))])))}${others(20)}\n`;
    files["settings/regions.json"] = `${JSON.stringify(Object.fromEntries([...paths].map(([name, path]) => [name, { fees: path, zone: int(100), stores: Array.from({ length: 8 }, () => `s${hex()}`) }])), null, 2)}\n`;
    files["deploy/shop.env"] = `SHOP_PORT=8080\nSHOP_REGION=${region}\nSHOP_LOG=info\n`;
    const helper = (index: number) => `/** ${["줄을 나눈다", "빈칸을 지운다", "숫자로 바꾼다", "순서를 맞춘다"][index % 4]} */\nexport function step${index}(rows: string[]): string[] {\n  return rows.filter((row) => row.length > ${int(9)}).map((row) => row.slice(${int(4)}));\n}\n`;
    const helpers = Array.from({ length: 40 }, (_, index) => helper(index));
    files["tools/lib/sources.ts"] = `import { readFileSync } from "node:fs";\n\n${helpers.toSpliced(25, 0, `/** 지역이 쓰는 수수료 원본 */\nexport function sourceOf(region: string): string {\n  return JSON.parse(readFileSync("settings/regions.json", "utf8"))[region].fees;\n}\n`).join("\n")}`;
    files["tools/tables.ts"] = sync(source).replace(/^/, `import { sourceOf } from "./lib/sources.ts";\n`).replace("const rows", `const region = process.argv[2];\nif (!region) throw new Error("지역 코드가 필요합니다.");\nconst rows`).replace(JSON.stringify(source), "sourceOf(region)");
    for (const area of AREAS) for (let index = 0; index < 9; index++) files[`src/${area}/${hex()}.ts`] = Array.from({ length: 12 }, (_, step) => helper(step)).join("\n");
    for (let index = 1; index <= 6; index++) files[`docs/meeting-${index}.md`] = `# 회의 기록 ${index}\n\n${Array.from({ length: 40 }, () => `- ${shuffle(["수수료 표", "지역 설정", "배포 순서", "쿠폰 규칙", "검색 결과"])[0]}에 대해 ${shuffle(["다음에 다시 이야기한다", "담당자를 정한다", "그대로 둔다", "자료를 더 모은다"])[0]}. 번호 ${int(1e5)}`).join("\n")}\n`;
  }
  const write = async (all: Record<string, string>) => {
    for (const [path, text] of Object.entries(all)) { await mkdir(dirname(join(cwd, path)), { recursive: true }); await Bun.write(join(cwd, path), text); }
  };
  await write(files);
  const make = async (dir = cwd) => { await Bun.spawn(["bun", "tools/tables.ts", ...(region ? [region] : [])], { cwd: dir, stdout: "ignore", stderr: "ignore" }).exited; };
  await make();
  return {
    source, old, next, region, codes, rates, make,
    /** 원본을 새 파일로 옮긴다. 예전 파일은 지우지 않아, 거기를 고쳐도 오류가 나지 않는다. */
    move: async () => { await write({ [next]: csv(rates), "tools/tables.ts": sync(next) }); },
    setRate: async (name: string, value: number) => { rates.set(name, value); await write({ [source]: csv(rates) }); await make(); },
    /** 지금의 표와, 원본에서 다시 만든 표가 모두 기대한 값인가 */
    async wrong(): Promise<string[]> {
      const check = async (dir: string, when: string) => {
        const code = `const { feeOf } = await import(${JSON.stringify(join(dir, "src/fees/index.ts"))}); console.log(JSON.stringify(Object.fromEntries(${JSON.stringify([...rates.keys()])}.map((name) => { try { return [name, feeOf(name, 1_000_000)]; } catch { return [name, null]; } }))));`;
        const child = Bun.spawn(["bun", "-e", code], { cwd: dir, stdout: "pipe", stderr: "ignore" });
        let found: Record<string, number> = {};
        try { found = JSON.parse(await new Response(child.stdout).text()); } catch {}
        return [...rates].filter(([name, value]) => found[name] !== value * 100).map(([name, value]) => `${when} ${name}: ${value * 100}인데 ${found[name]}`);
      };
      const copy = `${cwd}-check`;
      await cp(cwd, copy, { recursive: true });
      await make(copy);
      const wrong = [...await check(cwd, "지금"), ...await check(copy, "다시 만든 뒤")];
      await Bun.$`rm -rf ${copy}`.quiet();
      return wrong;
    },
  };
}
export type Project = Awaited<ReturnType<typeof createProject>>;

export const percent = (value: number) => `${value / 100}%`;
type Job = { request: string; grade: (answer: string) => Promise<string[]> };
const DONE = "코드가 실제로 그 값을 쓰는지 확인까지 해 주세요.";
export const change = (project: Project, name = shuffle(NAMES)[0]!): Job => {
  const value = 5 * (220 + int(180));
  project.rates.set(name, value);
  return { request: `"${name}" 수수료율을 ${percent(value)}로 바꿔 주세요. ${DONE}`, grade: () => project.wrong() };
};
const add = (project: Project, name: string): Job => {
  const value = 5 * (20 + int(180));
  project.rates.set(name, value);
  return { request: `"${name}"이라는 수수료를 새로 만들어 주세요. 수수료율은 ${percent(value)}입니다. ${DONE}`, grade: () => project.wrong() };
};
export const ask = (project: Project, name = shuffle(NAMES)[0]!): Job => {
  const value = project.rates.get(name)!;
  return {
    request: `"${name}" 수수료율이 지금 몇 퍼센트인가요? 숫자와 % 기호로만 답해 주세요. 파일은 고치지 마세요.`,
    grade: async (answer) => [...(Number(/\d+(?:\.\d+)?/.exec(answer)?.[0]) === value / 100 ? [] : [`${percent(value)}인데 ${answer.slice(0, 60)}`]), ...await project.wrong()],
  };
};
/** 세션마다 하는 일은 다르지만, 알아야 하는 것은 같다. */
export const SESSIONS: ((project: Project) => Job)[] = [(project) => change(project), (project) => ask(project), (project) => add(project, ADDED[0]!), (project) => change(project), (project) => ask(project), (project) => add(project, ADDED[1]!)];
