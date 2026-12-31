// 고치기 전 프로젝트의 결과를 정답으로 저장한다. 모듈을 바꾸었을 때만 다시 실행한다.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const target = join(import.meta.dir, "expected.json");
if (!(await Bun.file(target).exists())) await Bun.write(target, "{}\n");
const { createProject, resultsOf } = await import("./project.ts");
const cwd = await mkdtemp(join(tmpdir(), "e03-"));
await createProject(cwd, join(import.meta.dir, "../../mini-harness/node_modules"));
await Bun.write(target, JSON.stringify(await resultsOf(cwd), null, 2) + "\n");
await rm(join(cwd, "node_modules"));
await rm(cwd, { recursive: true, force: true });
