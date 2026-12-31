import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { inside } from "./paths.ts";

/** 모델은 언제나 줄바꿈이 \n인 글을 보고 쓴다. 원래의 줄바꿈과 BOM은 저장할 때 되살린다. */
export type TextFile = { path: string; target: string; exists: boolean; raw: string; text: string; bom: string; crlf: boolean };

export async function openText(cwd: string, path: string): Promise<TextFile> {
  const target = await inside(cwd, path);
  const file = Bun.file(target);
  if (!(await file.exists())) return { path, target, exists: false, raw: "", text: "", bom: "", crlf: false };
  // Bun의 text()는 BOM을 지우므로 직접 해석한다.
  const raw = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await file.arrayBuffer());
  if (raw.includes("\0")) throw new Error(`${path}은(는) 텍스트 파일이 아닙니다(${file.size.toLocaleString()}바이트). 이 도구로는 읽을 수 없습니다.`);
  const bom = raw.startsWith("\uFEFF") ? "\uFEFF" : "";
  const newline = raw.indexOf("\n");
  return { path, target, exists: true, raw, text: raw.slice(bom.length).replaceAll("\r\n", "\n"), bom, crlf: newline > 0 && raw[newline - 1] === "\r" };
}

export async function saveText({ target, bom, crlf }: TextFile, text: string): Promise<void> {
  await mkdir(dirname(target), { recursive: true });
  const lf = text.replaceAll("\r\n", "\n");
  await Bun.write(target, bom + (crlf ? lf.replaceAll("\n", "\r\n") : lf));
}
