export type View = (text: string, id: string) => string;

/** 색을 바꾸는 표시를 지우고, 같은 줄을 덮어쓰는 진행 막대는 마지막 모습만 남긴다. */
export const plain = (text: string): string =>
  text.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g, "").replaceAll("\r\n", "\n").replace(/[^\n]*\r(?=[^\n])/g, "").replaceAll("\r", "");

export const cut = (line: string, max = 500): string => (line.length > max ? `${line.slice(0, max)}… (${(line.length - max).toLocaleString()}자 생략)` : line);

/** 앞에는 무엇을 실행했는지, 뒤에는 결과와 요약이 있다. 뒤를 더 많이 남긴다. */
export function headTail(head: number, tail: number): View {
  return (text, id) => {
    const lines = plain(text).trimEnd().split("\n");
    if (lines.length <= head + tail) return lines.map((line) => cut(line)).join("\n");
    const hidden = lines.length - head - tail;
    const notice = `… ${head + 1}~${head + hidden}줄을 생략했습니다. 다시 실행하지 말고 read_output으로 ${id}에서 찾아보세요 …`;
    return [...lines.slice(0, head).map((line) => cut(line)), "", notice, "", ...lines.slice(-tail).map((line) => cut(line))].join("\n");
  };
}
