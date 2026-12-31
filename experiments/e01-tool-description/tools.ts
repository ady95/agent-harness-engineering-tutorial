import type { ToolSchema } from "../../mini-harness/src/provider.ts";

/** 도구 하나의 네 가지 모습. 하는 일과 입력은 같고 이름과 설명만 다르다. */
type Variant = { id: string; vague: string; clear: string; short: string; detailed: string; input: Record<string, string> };

const VARIANTS: Variant[] = [
  {
    id: "grep", vague: "search", clear: "search_text", short: "코드를 검색한다.",
    detailed: "파일 내용에서 글자나 정규식과 일치하는 줄을 찾아 파일과 줄 번호를 돌려준다. 오류 메시지, 문구, 설정값의 위치를 찾을 때 쓴다. 파일 이름으로 찾을 때나 함수의 사용처를 찾을 때는 쓰지 않는다.",
    input: { pattern: "찾을 글자나 정규식" },
  },
  {
    id: "glob", vague: "find", clear: "find_files", short: "파일을 찾는다.",
    detailed: "파일 이름이나 경로의 패턴으로 파일 목록을 찾는다. 파일의 내용은 보지 않는다. 특정 확장자나 이름의 파일이 어디에 있는지 알고 싶을 때 쓴다.",
    input: { pattern: "예: **/*.test.ts" },
  },
  {
    id: "definition", vague: "lookup", clear: "go_to_definition", short: "심볼을 조회한다.",
    detailed: "함수, 클래스, 타입의 이름으로 그것이 정의된 위치와 코드를 돌려준다. 이름을 정확히 알고 구현을 보고 싶을 때 쓴다. 어디에서 쓰이는지는 알려 주지 않는다.",
    input: { symbol: "함수, 클래스, 타입의 이름" },
  },
  {
    id: "references", vague: "refs", clear: "find_references", short: "참조를 조회한다.",
    detailed: "함수, 클래스, 타입을 사용하는 모든 곳을 돌려준다. 이름이 같은 다른 심볼이나 주석은 제외하므로, 이름이나 형식을 바꾸기 전에 영향받는 코드를 찾을 때는 글자 검색 대신 이것을 쓴다.",
    input: { symbol: "함수, 클래스, 타입의 이름" },
  },
  {
    id: "read", vague: "open", clear: "read_file", short: "파일을 연다.",
    detailed: "경로를 아는 텍스트 파일의 내용을 읽는다. 코드를 이해하거나 고치기 전에 쓴다.",
    input: { path: "파일 경로" },
  },
  {
    id: "edit", vague: "update", clear: "replace_text", short: "파일을 수정한다.",
    detailed: "이미 있는 파일에서 old를 찾아 new로 바꾼다. 파일의 일부를 고칠 때는 언제나 이것을 쓴다. old는 파일에 한 번만 나와야 한다.",
    input: { path: "파일 경로", old: "지금 있는 글", new: "바꿀 글" },
  },
  {
    id: "create", vague: "save", clear: "create_file", short: "파일을 저장한다.",
    detailed: "새 파일을 만든다. 이미 있는 파일의 전체 내용을 덮어쓰므로 일부만 고칠 때는 쓰지 않는다.",
    input: { path: "파일 경로", content: "파일의 전체 내용" },
  },
  {
    id: "test", vague: "check", clear: "run_tests", short: "코드를 확인한다.",
    detailed: "테스트를 실행해 통과와 실패를 알려 준다. 동작이 맞는지 확인할 때 쓴다. 타입 오류만 볼 때는 쓰지 않는다.",
    input: { path: "테스트 파일 경로. 전체를 실행하려면 빈 문자열" },
  },
  {
    id: "types", vague: "inspect", clear: "check_types", short: "코드를 검사한다.",
    detailed: "코드를 실행하지 않고 타입 오류를 찾는다. 타입을 고친 뒤나 컴파일되는지 확인할 때 쓴다. 테스트는 실행하지 않는다.",
    input: { path: "파일 경로. 전체를 검사하려면 빈 문자열" },
  },
  {
    id: "shell", vague: "run", clear: "run_command", short: "명령을 실행한다.",
    detailed: "셸 명령을 실행한다. 패키지 설치나 빌드처럼 다른 도구로 할 수 없는 일에만 쓴다. 파일 읽기, 검색, 테스트, 타입 검사, 커밋 기록에는 전용 도구를 쓴다.",
    input: { command: "실행할 명령" },
  },
  {
    id: "history", vague: "log", clear: "git_history", short: "기록을 본다.",
    detailed: "Git 커밋 기록에서 파일이 언제, 누가, 왜 바뀌었는지 보여 준다. 프로그램의 실행 로그를 보는 도구가 아니다.",
    input: { path: "파일 경로. 저장소 전체를 보려면 빈 문자열" },
  },
  {
    id: "docs", vague: "query", clear: "search_library_docs", short: "문서를 조회한다.",
    detailed: "외부 라이브러리의 공식 문서를 검색한다. 라이브러리의 사용법이나 버전별 변경 사항을 확인할 때 쓴다. 이 저장소 안의 문서는 찾지 않는다.",
    input: { library: "라이브러리 이름", question: "알고 싶은 내용" },
  },
];

export const CONDITIONS = {
  "모호한 이름 + 짧은 설명": { name: "vague", description: "short" },
  "모호한 이름 + 자세한 설명": { name: "vague", description: "detailed" },
  "분명한 이름 + 짧은 설명": { name: "clear", description: "short" },
  "분명한 이름 + 자세한 설명": { name: "clear", description: "detailed" },
} as const;
export type Condition = keyof typeof CONDITIONS;

export function toolsFor(condition: Condition): ToolSchema[] {
  const { name, description } = CONDITIONS[condition];
  return VARIANTS.map((tool) => ({
    name: tool[name],
    description: tool[description],
    parameters: {
      type: "object",
      properties: Object.fromEntries(Object.entries(tool.input).map(([key, text]) => [key, { type: "string", description: text }])),
      required: Object.keys(tool.input),
      additionalProperties: false,
    },
  }));
}

/** 모델이 부른 이름을 조건과 관계없는 id로 바꾼다. */
export const idOf = (condition: Condition, name: string) =>
  VARIANTS.find((tool) => tool[CONDITIONS[condition].name] === name)?.id ?? name;
