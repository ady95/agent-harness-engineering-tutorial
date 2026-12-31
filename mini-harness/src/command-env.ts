/** 사람의 입력을 기다리거나 화면을 꾸미지 않게 한다. */
const UNATTENDED = {
  CI: "true", TERM: "dumb", NO_COLOR: "1", PAGER: "cat", GIT_PAGER: "cat",
  GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true", EDITOR: "true", DEBIAN_FRONTEND: "noninteractive",
};
const SECRET = /KEY|TOKEN|SECRET|PASSW|CREDENTIAL|AUTH/i;

/** 명령에 넘길 환경 변수. 비밀로 보이는 것은 이름을 직접 허용했을 때만 넘긴다. */
export function commandEnv(env: NodeJS.ProcessEnv = process.env, allowed: string[] = []): NodeJS.ProcessEnv {
  const passed = Object.entries(env).filter(([name]) => !SECRET.test(name) || allowed.includes(name));
  return { ...Object.fromEntries(passed), ...UNATTENDED };
}
