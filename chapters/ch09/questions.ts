/** Oh My Pi v19.9.0 소스에서 답을 찾는 질문. 정답은 실행 전에 소스를 보고 정했다. */
export const QUESTIONS = [
  { question: "read 도구로 줄 범위를 정하지 않고 텍스트 파일을 읽으면 기본으로 몇 줄까지 읽나요?", file: "packages/coding-agent/src/tools/settings.ts", value: /300/ },
  { question: "grep 도구는 한 번의 결과에 서로 다른 파일을 몇 개까지 보여 주나요?", file: "packages/coding-agent/src/tools/grep.ts", value: /20/ },
  { question: "언어 서버(LSP)를 한동안 쓰지 않으면 자동으로 끕니다. 기본으로 몇 분을 기다리나요?", file: "packages/coding-agent/src/lsp/config.ts", value: /15/ },
  { question: "모델 제공자가 용량이 부족하다고 거절하면 다시 시도하기 전에 기다립니다. 임의로 더하는 시간을 빼면 몇 초인가요?", file: "packages/ai/src/error/rate-limit.ts", value: /45/ },
  { question: "모델에게 보낼 이미지를 압축할 때 목표로 하는 최대 용량은 기본으로 몇 KB인가요?", file: "packages/coding-agent/src/utils/image-resize.ts", value: /500/ },
  { question: "Rust로 만든 파일 검색은 큰 파일의 앞부분만 찾습니다. 앞의 몇 MB까지 찾나요?", file: "crates/xfs/src/grep/mod.rs", value: /4/ },
];
