// 과제 점검: 시작 코드는 채점에 실패하고, 정답 코드는 통과해야 한다.
import { cp, rm } from "node:fs/promises";
import { join } from "node:path";
import { createWorkspace, grade, listTasks, TASKS_DIR } from "./workspace";

let ok = true;
for (const task of await listTasks()) {
  const before = await createWorkspace(task);
  const after = await createWorkspace(task);
  await cp(join(TASKS_DIR, task, "solution"), after, { recursive: true });
  const start = await grade(task, before);
  const solution = await grade(task, after);
  const good = !start.passed && solution.passed;
  ok &&= good;
  console.log(`${good ? "정상" : "오류"}  ${task}  시작 코드: ${start.passed ? "통과" : "실패"}, 정답: ${solution.passed ? "통과" : "실패"}`);
  if (!solution.passed) console.log(solution.output);
  await Promise.all([before, after].map((dir) => rm(dir, { recursive: true, force: true })));
}
process.exit(ok ? 0 : 1);
