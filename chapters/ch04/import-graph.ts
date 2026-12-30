// Oh My Pi의 TypeScript 패키지가 서로를 얼마나 불러오는지 센다.
// 사용법: bun chapters/ch04/import-graph.ts <oh-my-pi 소스 폴더> [패키지 이름 ...]
import { Glob } from "bun";
import { join } from "node:path";

const [root, ...only] = process.argv.slice(2);
if (!root) {
  console.error("사용법: bun chapters/ch04/import-graph.ts <oh-my-pi 소스 폴더> [패키지 이름 ...]");
  process.exit(1);
}

// npm 이름(@oh-my-pi/pi-ai)을 폴더 이름(ai)으로 바꾸는 표
const folders = new Map<string, string>();
for await (const file of new Glob("packages/*/package.json").scan(root)) {
  const { name } = await Bun.file(join(root, file)).json();
  folders.set(name, file.split(/[\\/]/)[1]!);
}

const files = new Map<string, number>();
const lines = new Map<string, number>();
const imports = new Map<string, Map<string, number>>();
for await (const file of new Glob("packages/*/src/**/*.{ts,tsx}").scan(root)) {
  if (file.includes(".test.")) continue;
  const from = file.split(/[\\/]/)[1]!;
  const source = await Bun.file(join(root, file)).text();
  files.set(from, (files.get(from) ?? 0) + 1);
  lines.set(from, (lines.get(from) ?? 0) + source.split("\n").length - 1);

  // 한 파일이 같은 패키지를 여러 번 불러와도 한 번으로 센다.
  const targets = new Set([...source.matchAll(/from\s+"(@oh-my-pi\/[^/"]+)/g)].map((match) => folders.get(match[1]!)));
  for (const to of targets) {
    if (!to || to === from) continue;
    const row = imports.get(from) ?? new Map<string, number>();
    imports.set(from, row.set(to, (row.get(to) ?? 0) + 1));
  }
}

console.log("| 패키지 | 파일 | 줄 | 불러오는 패키지(파일 수) |\n|---|---:|---:|---|");
for (const [name, count] of [...lines].sort((a, b) => b[1] - a[1])) {
  if (only.length && !only.includes(name)) continue;
  const row = [...(imports.get(name) ?? [])].sort((a, b) => b[1] - a[1]).map(([to, n]) => `${to}(${n})`);
  console.log(`| ${name} | ${files.get(name)} | ${count.toLocaleString()} | ${row.join(", ") || "없음"} |`);
}
