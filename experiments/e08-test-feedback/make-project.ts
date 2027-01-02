// 과제 하나를 새 폴더에 만든다. 사용법: bun make-project.ts "수식 고치기" <새 폴더>
import { existsSync } from "node:fs";
import { createProject, TASKS } from "./tasks.ts";

const [name, folder] = process.argv.slice(2);
const task = TASKS.find((task) => task.name === name);
if (!task || !folder) throw new Error(`사용법: bun make-project.ts "${TASKS.map(({ name }) => name).join('" | "')}" <새 폴더>`);
if (existsSync(folder)) throw new Error(`이미 있는 폴더입니다: ${folder}`);
await createProject(folder, task);
console.log(`${folder}에 만들었습니다. 에이전트에게 이렇게 시키세요:\n${task.request}`);
