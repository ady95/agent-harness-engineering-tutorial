import { applyLineEdits, around, excerpt, lineEditSchema, numbered, splitLines, type LineEdit } from "./line-edit.ts";
import { createReadFile } from "./read-file.ts";
import { openText, saveText } from "./text-file.ts";
import type { Tool } from "./tool-runtime.ts";

const MAX_VERSIONS = 8;

/** 파일 내용으로 만든 네 자리 표식 */
export const tagOf = (text: string): string => (Bun.hash.xxHash32(text) & 0xffff).toString(16).toUpperCase().padStart(4, "0");

type Snapshot = { text: string; seen: Set<number> };

/** 모델에게 보여 준 파일의 모습을 기억한다. */
export class SnapshotStore {
  #files = new Map<string, Map<string, Snapshot>>();

  /** 모습을 기록하고 표식을 돌려준다. seen은 모델에게 실제로 보여 준 줄이다. */
  record(target: string, text: string, seen: Iterable<number>): string {
    const tag = tagOf(text);
    const versions = this.#files.get(target) ?? new Map<string, Snapshot>();
    this.#files.set(target, versions);
    const known = versions.get(tag);
    const snapshot = known?.text === text ? known : { text, seen: new Set<number>() };
    for (const line of seen) snapshot.seen.add(line);
    versions.delete(tag);
    versions.set(tag, snapshot);
    if (versions.size > MAX_VERSIONS) versions.delete(versions.keys().next().value!);
    return tag;
  }

  get(target: string, tag: string): Snapshot | undefined {
    return this.#files.get(target)?.get(tag);
  }
}

/**
 * 예전 줄들이 지금 어디에 있는지 찾는다. 예전 파일에서 하나뿐일 때까지 둘레를 넓힌 다음 지금 파일에서 찾으므로,
 * 똑같이 생긴 다른 곳을 가리키지 않는다. 확실하지 않으면 undefined다.
 */
export function relocate(before: string[], now: string[], start: number, end: number): number | undefined {
  for (let pad = 0; pad <= 30; pad++) {
    const [from, to] = [Math.max(0, start - 1 - pad), Math.min(before.length, end + pad)];
    const wanted = before.slice(from, to);
    if (positions(before, wanted).length > 1) continue;
    const found = positions(now, wanted);
    return found.length === 1 ? found[0]! + (start - from) : undefined;
  }
  return undefined;
}

const positions = (lines: string[], wanted: string[]): number[] =>
  lines.flatMap((_, at) => (at + wanted.length <= lines.length && wanted.every((line, index) => lines[at + index] === line) ? [at] : []));

/** 스냅샷 태그 방식의 읽기와 편집 도구. 둘이 같은 기록을 써야 하므로 함께 만든다. */
export function createHashlineTools(store = new SnapshotStore()): Tool[] {
  const read = createReadFile(({ file, lines, first, cut }) => {
    // 잘려서 끝까지 보이지 않은 줄은 본 것으로 치지 않는다.
    const tag = store.record(file.target, file.text, cut ? [] : lines.map((_, index) => first + index));
    return `[${file.path}#${tag}]\n${numbered(lines, first)}`;
  });

  const edit: Tool = {
    name: "edit_lines",
    description: "read_file로 읽은 줄 번호로 파일을 고친다. tag에는 [경로#태그]의 네 자리를 그대로 옮긴다. 떨어진 곳은 edits에 나누어 넣고, 줄 번호는 모두 고치기 전의 번호로 쓴다. 고치면 태그가 바뀌므로 다음 수정에는 결과에 나온 새 태그와 줄 번호를 쓴다.",
    parameters: lineEditSchema(
      { type: "integer", description: "첫 줄의 번호. 파일의 맨 앞에 끼워 넣을 때만 0", minimum: 0 },
      { tag: { type: "string", description: "읽은 결과의 [경로#태그]에서 # 뒤의 네 자리" } },
    ),
    tier: "write",
    async execute({ path, tag, edits: requested }: { path: string; tag: string; edits: { op: LineEdit["op"]; start: number; end: number; new_text: string }[] }, { cwd }) {
      const file = await openText(cwd, path);
      if (!file.exists) throw new Error(`${path} 파일이 없습니다. 새 파일은 write_file로 만드세요.`);
      const edits = requested.map(({ op, start, end, new_text }): LineEdit => ({ op, start, end: op === "replace" ? end : start, text: new_text }));
      const lines = splitLines(file.text);
      const show = (ranges: [number, number][]) => {
        const shown = around(ranges, lines.length);
        return `[${path}#${store.record(file.target, file.text, shown)}]\n${excerpt(lines, shown)}`;
      };

      const snapshot = store.get(file.target, tag.replace(/^.*#/, "").toUpperCase());
      if (!snapshot) throw new Error(`#${tag}은(는) ${path}을(를) 읽을 때 받은 태그가 아닙니다. read_file로 읽고 태그를 그대로 옮기세요. 파일은 바꾸지 않았습니다.`);
      if (snapshot.text !== file.text) {
        const before = splitLines(snapshot.text);
        const places = edits.map(({ start, end }) => {
          const now = relocate(before, lines, Math.max(1, start), Math.max(1, end));
          const name = start === end ? `${start}줄` : `${start}~${end}줄`;
          if (now === undefined) return { range: [start, end] as [number, number], note: `${name}: 내용이 바뀌었거나 없어졌습니다.` };
          const moved = now + end - start;
          return { range: [now, moved] as [number, number], note: now === start ? `${name}: 그대로입니다.` : `${name}: 지금은 ${start === end ? `${now}줄` : `${now}~${moved}줄`}입니다.` };
        });
        throw new Error(`읽은 뒤에 파일이 바뀌어 수정하지 않았습니다. 고치려던 곳은 이렇게 되었습니다.\n${places.map(({ note }) => `- ${note}`).join("\n")}\n아래의 지금 내용을 확인하고, 새 태그와 줄 번호로 다시 요청하세요.\n${show(places.map(({ range }) => range))}`);
      }
      const unseen = edits.flatMap(({ start, end }) => Array.from({ length: end - start + 1 }, (_, index) => start + index)).filter((line) => line > 0 && line <= lines.length && !snapshot.seen.has(line));
      if (unseen.length > 0)
        throw new Error(`아직 읽지 않은 줄을 고치려고 했습니다(${unseen[0]}줄${unseen.length > 1 ? ` 등 ${unseen.length}줄` : ""}). 이 내용이 맞는지 확인하고 다시 요청하세요. 파일은 바꾸지 않았습니다.\n${show([[unseen[0]!, Math.min(unseen.at(-1)!, unseen[0]! + 40)]])}`);

      const { text, ranges } = applyLineEdits(file.text, edits);
      await saveText(file, text);
      const after = splitLines(text);
      const shown = around(ranges, after.length);
      // 번호와 내용이 그대로인 줄은 이미 본 줄이다.
      const kept = [...snapshot.seen].filter((line) => line <= after.length && after[line - 1] === lines[line - 1]);
      const next = store.record(file.target, text, [...kept, ...shown]);
      return `${path}에서 ${edits.length}곳을 고쳤습니다. 바뀐 곳의 지금 모습입니다.\n[${path}#${next}]\n${excerpt(after, shown)}`;
    },
  };
  return [read, edit];
}
