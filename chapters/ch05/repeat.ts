// 반복 횟수에 따라 성공률을 얼마나 정확히 알 수 있는지 계산한다.
// 사용법: bun chapters/ch05/repeat.ts

/** 성공률의 95% 신뢰 구간(윌슨 방법) */
export function interval(wins: number, runs: number): [number, number] {
  const z = 1.96;
  const rate = wins / runs;
  const center = rate + (z * z) / (2 * runs);
  const margin = z * Math.sqrt((rate * (1 - rate)) / runs + (z * z) / (4 * runs * runs));
  const scale = 1 + (z * z) / runs;
  return [(center - margin) / scale, (center + margin) / scale];
}
const percent = (value: number) => `${Math.round(value * 100)}%`;

console.log("| 결과 | 실제 성공률로 볼 수 있는 범위(95%) |\n|---|---|");
for (const [wins, runs] of [[1, 1], [3, 3], [5, 5], [4, 5], [10, 10], [20, 20], [40, 40]] as const) {
  const [low, high] = interval(wins, runs);
  console.log(`| ${wins}/${runs} | ${percent(low)}~${percent(high)} |`);
}

console.log("\n| 실제 성공률 | 1번 | 3번 | 5번 | 10번 |\n|---|---:|---:|---:|---:|");
for (const rate of [0.5, 0.8, 0.9, 0.95])
  console.log(`| ${percent(rate)} | ${[1, 3, 5, 10].map((runs) => percent(1 - rate ** runs)).join(" | ")} |`);
