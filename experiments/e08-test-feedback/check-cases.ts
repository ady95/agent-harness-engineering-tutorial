// 모범 답안이 모든 테스트를 통과하는지, 심은 버그가 정말 드러나는지 확인한다. 모델을 부르지 않는다.
import { failuresOfSource, SUBJECTS, type SubjectName, withBugs } from "./tasks.ts";

for (const name of Object.keys(SUBJECTS) as SubjectName[]) {
  const { shown, hidden, solution, bugs } = SUBJECTS[name];
  console.log(`${name}: 테스트 ${shown.length}개, 채점용 ${hidden.length}개. 모범 답안의 실패 ${JSON.stringify(await failuresOfSource(name, solution))}`);
  const broken = await Promise.all(bugs.map((bug) => failuresOfSource(name, withBugs(solution, [bug]))));
  for (const [index, found] of broken.entries()) console.log(`  버그 "${bugs[index]!.name}": 테스트 ${found.shown.length}개 [${found.shown}], 채점용 ${found.hidden.length}개 [${found.hidden}]`);
}
