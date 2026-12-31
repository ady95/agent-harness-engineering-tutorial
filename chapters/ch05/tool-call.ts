// 도구 호출 한 번을 단계별로 보여 준다.
// 사용법: bun chapters/ch05/tool-call.ts
const post = async (input: unknown[]) => {
  const response = await fetch(`${process.env.OPENAI_BASE_URL}/responses`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL,
      reasoning: { effort: "low" },
      input,
      tools: [{
        type: "function",
        name: "read_file",
        description: "파일의 전체 내용을 읽는다.",
        strict: true,
        parameters: {
          type: "object",
          properties: { path: { type: "string", description: "작업 폴더 기준 파일 경로" } },
          required: ["path"],
          additionalProperties: false,
        },
      }],
      store: false,
      include: ["reasoning.encrypted_content"],
    }),
  });
  if (!response.ok) throw new Error(`API 오류 ${response.status}: ${await response.text()}`);
  return ((await response.json()) as { output: any[] }).output;
};

const input: any[] = [{ role: "user", content: "package.json에 적힌 프로젝트 이름은 무엇인가요?" }];

const first = await post(input);
const call = first.find((item) => item.type === "function_call");
if (!call) throw new Error("모델이 도구를 요청하지 않았습니다.");
console.log("1. 모델의 요청\n", { type: call.type, call_id: call.call_id, name: call.name, arguments: call.arguments });

// 파일을 읽는 것은 모델이 아니라 이 프로그램이다. 여기서는 실제 파일 대신 준비한 내용을 돌려준다.
const output = '{ "name": "library-loans", "private": true }';
const result = { type: "function_call_output", call_id: call.call_id, output };
console.log("\n2. 하네스가 돌려준 결과\n", result);

input.push(...first, result);
const second = await post(input);
const message = second.find((item) => item.type === "message");
console.log("\n3. 모델의 답변\n", message?.content[0].text);
