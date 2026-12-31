/** 줄 묶음이 나오는 곳을 모두 찾는다. 똑같은 곳이 없을 때만 줄 끝의 공백 차이를 눈감아 준다. */
export function locate(lines: string[], wanted: string[]): { at: number[]; ignoredTrailing: boolean } {
  const exact = positions(lines, wanted, (a, b) => a === b);
  if (exact.length > 0) return { at: exact, ignoredTrailing: false };
  const loose = positions(lines, wanted, (a, b) => a.trimEnd() === b.trimEnd());
  return { at: loose, ignoredTrailing: loose.length > 0 };
}

function positions(lines: string[], wanted: string[], same: (a: string, b: string) => boolean): number[] {
  const found: number[] = [];
  for (let at = 0; at + wanted.length <= lines.length; at++) if (wanted.every((line, index) => same(lines[at + index]!, line))) found.push(at);
  return found;
}

/** 찾지 못했을 때 가장 비슷한 곳의 실제 내용을 보여 준다. 모델이 무엇이 다른지 알고 그 둘레만 다시 읽을 수 있다. */
export function describeClosest(lines: string[], wanted: string[]): string {
  let best = { at: -1, score: 0 };
  for (let at = 0; at < lines.length; at++) {
    let score = 0;
    for (const [index, line] of wanted.entries()) {
      const actual = lines[at + index]?.trim();
      if (actual && actual === line.trim()) score += 1;
      else if (actual && line.trim()) score += similarity(actual, line.trim()) * 0.8;
    }
    if (score > best.score) best = { at, score };
  }
  if (best.at < 0 || best.score / wanted.length < 0.35) return "비슷한 곳도 없습니다. 파일을 다시 읽고 실제 내용을 그대로 옮기세요.";
  const actual = lines.slice(best.at, best.at + Math.min(wanted.length, 20));
  const onlyIndent = wanted.length <= actual.length && wanted.every((line, index) => line.trim() === actual[index]!.trim());
  return `${onlyIndent ? "들여쓰기만 다른 곳이 있습니다." : "가장 비슷한 곳은 다음과 같습니다."} ${best.at + 1}줄부터의 실제 내용:\n${actual.join("\n")}`;
}

/** 두 줄이 함께 가진 단어의 비율 */
function similarity(a: string, b: string): number {
  const words = (text: string) => new Set(text.match(/[\p{L}\p{N}_]+/gu) ?? []);
  const [left, right] = [words(a), words(b)];
  const shared = [...left].filter((word) => right.has(word)).length;
  return shared / Math.max(left.size, right.size, 1);
}
