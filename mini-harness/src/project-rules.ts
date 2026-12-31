import { existsSync } from "node:fs";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import type { Tool } from "./tool-runtime.ts";

/** folder: 이 폴더 아래에서 지킬 지침, globs: 맞는 파일을 다룰 때만 필요한 규칙 */
export type Rule = { path: string; text: string; folder: string; globs?: string[] };

const FILE = "AGENTS.md";
const CONDITIONAL = ".agents/rules";
const MAX_FILE = 16_000;
const MAX_ALWAYS = 32_000;
const within = (parent: string, path: string) => {
  const between = relative(parent, path);
  return between === "" || (!/^\.\.($|[\\/])/.test(between) && !isAbsolute(between));
};
const slashes = (path: string) => path.replaceAll("\\", "/");

/** 작업 폴더에서 저장소의 맨 위까지. 저장소가 아니면 작업 폴더만 본다. */
export function foldersUp(cwd: string): string[] {
  const folders = [cwd];
  for (let folder = cwd; ; folder = dirname(folder)) {
    if (folder !== cwd) folders.unshift(folder);
    if (existsSync(join(folder, ".git"))) return folders;
    if (dirname(folder) === folder) return [cwd];
  }
}

/** 프로젝트의 지침을 찾는다. 시작할 때 넣을 것과, 파일을 다룰 때 붙일 것을 나눈다. */
export class ProjectRules {
  /** 처음부터 지킬 지침. 먼 폴더에서 가까운 폴더 순서다. */
  readonly always: Rule[] = [];
  readonly #conditional: Rule[] = [];
  readonly #given = new Set<string>();
  readonly #cwd: string;
  readonly #root: string;

  private constructor(cwd: string, root: string) {
    this.#cwd = cwd;
    this.#root = root;
  }

  static async load(directory: string): Promise<ProjectRules> {
    const cwd = await realpath(directory);
    const folders = foldersUp(cwd);
    const rules = new ProjectRules(cwd, folders[0]!);
    for (const folder of folders) {
      const main = await rules.#read(join(folder, FILE), folder);
      if (main) rules.always.push(main);
      const names = await readdir(join(folder, CONDITIONAL)).catch(() => []);
      for (const name of names.filter((name) => extname(name) === ".md").sort()) {
        const rule = await rules.#read(join(folder, CONDITIONAL, name), folder);
        if (rule) (rule.globs ? rules.#conditional : rules.always).push(rule);
      }
    }
    const size = rules.always.reduce((sum, { text }) => sum + text.length, 0);
    if (size > MAX_ALWAYS) throw new Error(`프로젝트 지침이 ${size.toLocaleString()}자입니다. 매번 입력에 들어가므로 ${MAX_ALWAYS.toLocaleString()}자 아래로 줄이세요: ${rules.always.map(({ path }) => path).join(", ")}`);
    for (const { path } of rules.always) rules.#given.add(path);
    return rules;
  }

  /** 이 파일에 적용되지만 아직 모델에게 보여 주지 않은 지침. 한 번 돌려준 것은 다시 주지 않는다. */
  async take(path: string): Promise<Rule[]> {
    const target = resolve(this.#cwd, path);
    if (!within(this.#cwd, target)) return [];
    const found: Rule[] = [];
    const below: string[] = [];
    for (let folder = dirname(target); folder !== this.#cwd && within(this.#cwd, folder); folder = dirname(folder)) below.unshift(folder);
    for (const folder of below) {
      const rule = await this.#read(join(folder, FILE), folder);
      if (rule) found.push(rule);
    }
    for (const rule of this.#conditional) {
      const local = slashes(relative(rule.folder, target));
      if (rule.globs!.some((glob) => new Bun.Glob(glob.includes("/") ? glob : `**/${glob}`).match(local))) found.push(rule);
    }
    const fresh = found.filter((rule) => !this.#given.has(rule.path));
    for (const rule of fresh) this.#given.add(rule.path);
    return fresh;
  }

  async #read(path: string, folder: string): Promise<Rule | undefined> {
    const target = await realpath(path).catch(() => undefined);
    if (!target || !(await stat(target)).isFile()) return undefined;
    const name = slashes(relative(this.#cwd, path));
    // 링크로 저장소 밖의 비밀 파일을 지침처럼 읽게 만들 수 없다.
    if (!within(this.#root, target)) throw new Error(`저장소 밖을 가리키는 지침은 읽지 않습니다: ${name}`);
    const { globs, body } = parse(await readFile(target, "utf8"));
    if (!body) return undefined;
    const text = body.length > MAX_FILE ? `${body.slice(0, MAX_FILE)}\n… 너무 길어 뒷부분 ${(body.length - MAX_FILE).toLocaleString()}자는 넣지 않았습니다. 필요하면 ${name}을(를) 읽으세요.` : body;
    return { path: name, text, folder, globs };
  }
}

/** 맨 앞의 --- 사이에서 globs만 읽는다. globs: "*.sql", "db/**" 또는 [ … ] 또는 여러 줄 목록 */
function parse(raw: string): { globs?: string[]; body: string } {
  const text = raw.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
  const front = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
  if (!front) return { body: text.trim() };
  const value = /^globs:((?:.*)(?:\n[ \t]*- .*)*)/m.exec(front[1]!)?.[1] ?? "";
  const globs = value.replace(/^\s*\[|\]\s*$/g, "").split(/\n[ \t]*- |,(?![^{]*\})/).map((glob) => glob.trim().replace(/^(["'])(.*)\1$/, "$2")).filter(Boolean);
  return { globs: globs.length > 0 ? globs : undefined, body: text.slice(front[0].length).trim() };
}

export const show = (rules: Rule[]) => rules.map(({ path, text }) => `<rules path="${path}">\n${text.replaceAll("</rules>", "<\\/rules>")}\n</rules>`).join("\n");

/** 파일을 다루는 도구의 결과에, 그 파일에 적용되는 지침을 처음 한 번 덧붙인다. */
export function withFileRules(tools: Tool[], rules: ProjectRules): Tool[] {
  const pathsIn = (args: any): string[] => typeof args.path === "string" ? [args.path]
    : typeof args.patch === "string" ? [...args.patch.matchAll(/^\+\+\+ (?:b\/)?([^\t\n]+)/gm)].map(([, path]) => path!.trim()) : [];
  return tools.map((tool) => (tool.tier === "exec" ? tool : {
    ...tool,
    async execute(args, context) {
      const output = await tool.execute(args, context);
      const files = pathsIn(args).filter((path) => extname(path) || basename(path).startsWith("."));
      let fresh: Rule[];
      try {
        fresh = (await Promise.all(files.filter((path) => existsSync(resolve(context.cwd, path))).map((path) => rules.take(path)))).flat();
      } catch (error) {
        // 도구는 이미 일을 마쳤으므로 실패로 알리지 않는다.
        return `${output}\n\n[프로젝트 지침을 읽지 못했습니다. ${error instanceof Error ? error.message : error}]`;
      }
      if (fresh.length === 0) return output;
      const lead = tool.tier === "write" ? "방금 바꾼 파일에 적용되는 프로젝트 지침입니다. 바꾼 내용이 지침에 맞는지 확인하고, 다르면 고치세요." : "이 파일을 고칠 때 지킬 프로젝트 지침입니다.";
      return `${output}\n\n[${lead}]\n${show(fresh)}`;
    },
  }));
}
