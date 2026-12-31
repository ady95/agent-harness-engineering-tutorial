/**
 * 편집만 따로 재는 문제. 무엇을 고칠지는 분명하게 알려 주고, 파일에 정확히 옮기는지만 본다.
 * 기대 결과는 코드로 만들고, 모델의 결과와 글자 하나까지 비교한다.
 */
export type EditCase = { name: string; path: string; before: string; after: string; request: string };

const lines = (count: number, make: (index: number) => string) => Array.from({ length: count }, (_, index) => make(index)).join("\n");

/** 바꿀 곳이 정확히 count번 나오는지 확인하면서 기대 결과를 만든다. */
function change(text: string, ...edits: [from: string, to: string, count?: number][]): string {
  for (const [from, to, count = 1] of edits) {
    const parts = text.split(from);
    if (parts.length - 1 !== count) throw new Error(`문제가 잘못되었습니다: ${JSON.stringify(from)}가 ${parts.length - 1}번 나옵니다.`);
    text = parts.join(to);
  }
  return text;
}
const make = (name: string, path: string, before: string, request: string, ...edits: Parameters<typeof change>[1][]): EditCase =>
  ({ name, path, before, after: change(before, ...edits), request });

const order = `import { readFile } from "node:fs/promises";

export type Order = { id: string; amount: number; member: boolean };

const FREE_SHIPPING = 50000;
const SHIPPING_FEE = 3000;

/** 주문의 배송비를 구한다. */
export function shippingFee(order: Order): number {
  if (order.amount >= FREE_SHIPPING) return 0;
  return SHIPPING_FEE;
}

export function total(order: Order): number {
  const fee = shippingFee(order);
  return order.amount + fee;
}

export async function loadOrders(path: string): Promise<Order[]> {
  const text = await readFile(path, "utf8");
  return JSON.parse(text);
}
`;

const client = (name: string) => `export async function get${name}(id: string) {
  const response = await fetch(\`\${BASE_URL}/${name.toLowerCase()}/\${id}\`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    throw new Error("요청에 실패했습니다.");
  }
  return response.json();
}
`;
const clients = `const BASE_URL = "https://api.example.com";\n\n${["User", "Order", "Product", "Review"].map(client).join("\n")}`;

const menu = `\texport const menu = [
\t\t{
\t\t\tlabel: "홈",
\t\t\thref: "/",
\t\t},
\t\t{
\t\t\tlabel: "주문",
\t\t\thref: "/orders",
\t\t\tchildren: [
\t\t\t\t{ label: "진행 중", href: "/orders/open" },
\t\t\t\t{ label: "완료", href: "/orders/done" },
\t\t\t],
\t\t},
\t];
`.replace(/^\t/gm, "");

const cities = `export const CITIES = [
${lines(200, (index) => `  { code: "C${String(index + 1).padStart(3, "0")}", zone: "${["metro", "local", "island"][index % 3]}", fee: ${index % 3 === 2 ? 6000 : 3000}, active: true },`)}
];
`;

const service = `${lines(24, (index) => `/** ${index + 1}단계를 처리한다. */
export function step${index + 1}(value: number): number {
  const next = value + ${index + 1};
  if (next > 100) {
    return 100;
  }
  return next;
}
`)}`;

const escaped = `export const PATTERNS = {
  date: /^\\d{4}-\\d{2}-\\d{2}$/,
  windowsPath: /^[A-Z]:\\\\(?:[^\\\\]+\\\\)*$/,
  price: /^\\$\\d+(\\.\\d{2})?$/,
};
export const hello = (name: string) => \`안녕하세요, \${name}님.\\n좋은 하루 되세요.\`;
`;

const trailing = `# 설치 안내  
  
1. 저장소를 받습니다.  
2. \`bun install\`을 실행합니다.  
3. 포트 3000이 비어 있는지 확인합니다.  

## 실행  

\`bun start\`를 실행하고 http://localhost:3000 을 엽니다.
`;

const swapped = client("Order");

export const CASES: EditCase[] = [
  make("값 하나", "src/order.ts", order, "SHIPPING_FEE를 3000에서 3500으로 바꿔 주세요.", ["SHIPPING_FEE = 3000", "SHIPPING_FEE = 3500"]),
  make("떨어진 세 곳", "src/order.ts", order,
    "shippingFee 함수의 이름을 calculateShippingFee로 바꾸고(쓰는 곳도 함께), FREE_SHIPPING의 값을 40000으로 바꿔 주세요. 다른 것은 바꾸지 마세요.",
    ["shippingFee(", "calculateShippingFee(", 2], ["= 50000", "= 40000"]),
  make("닮은 함수 가운데 하나", "src/client.ts", clients, "getProduct 함수의 제한 시간만 5000에서 10000으로 바꿔 주세요.",
    [client("Product"), client("Product").replace("5000", "10000")]),
  make("닮은 함수 가운데 둘", "src/client.ts", clients,
    "getUser와 getReview의 오류 문구를 \"잠시 뒤에 다시 시도하세요.\"로 바꿔 주세요. 다른 함수의 문구는 그대로 두세요.",
    ...["User", "Review"].map((name): [string, string] => [client(name), client(name).replace("요청에 실패했습니다.", "잠시 뒤에 다시 시도하세요.")])),
  make("모두 바꾸기", "src/client.ts", clients, "이 파일의 제한 시간 5000을 모두 8000으로 바꿔 주세요.", ["timeout(5000)", "timeout(8000)", 4]),
  make("탭 들여쓰기", "src/menu.ts", menu, "주문 메뉴의 children 맨 끝에 라벨이 \"취소\"이고 주소가 \"/orders/canceled\"인 항목을 같은 형식으로 더해 주세요.",
    ["\t\t\t{ label: \"완료\", href: \"/orders/done\" },\n", "\t\t\t{ label: \"완료\", href: \"/orders/done\" },\n\t\t\t{ label: \"취소\", href: \"/orders/canceled\" },\n"]),
  make("윈도우 줄바꿈", "src/order.ts", order.replaceAll("\n", "\r\n"), "total 함수에서 변수 fee를 없애고 return order.amount + shippingFee(order); 한 줄로 바꿔 주세요.",
    ["  const fee = shippingFee(order);\r\n  return order.amount + fee;\r\n", "  return order.amount + shippingFee(order);\r\n"]),
  make("줄 끝 공백", "docs/install.md", trailing, "포트 번호를 3000에서 8080으로 모두 바꿔 주세요. 줄 끝의 공백은 마크다운의 줄바꿈이니 그대로 두세요.", ["3000", "8080", 2]),
  make("긴 데이터의 세 줄", "src/cities.ts", cities, "코드가 C017, C101, C188인 도시의 active를 false로 바꿔 주세요. 다른 줄은 그대로 두세요.",
    ...["C017", "C101", "C188"].map((code): [string, string] => {
      const line = cities.split("\n").find((line) => line.includes(code))!;
      return [line, line.replace("true", "false")];
    })),
  make("역슬래시와 백틱", "src/patterns.ts", escaped, "price 정규식의 \\d+를 \\d{1,6}으로 바꾸고, hello의 '좋은 하루 되세요.'를 '반갑습니다.'로 바꿔 주세요.",
    ["\\$\\d+(", "\\$\\d{1,6}("], ["좋은 하루 되세요.", "반갑습니다."]),
  make("닮은 블록 하나 지우기", "src/steps.ts", service, "step13 함수를 바로 위의 설명 주석과 함께 지워 주세요. 앞뒤 함수 사이의 빈 줄은 하나로 유지하세요.",
    [`/** 13단계를 처리한다. */
export function step13(value: number): number {
  const next = value + 13;
  if (next > 100) {
    return 100;
  }
  return next;
}

`, ""]),
  make("함수 옮기기", "src/client.ts", clients, "getOrder 함수를 파일의 맨 끝으로 옮겨 주세요. 함수 사이에는 빈 줄을 하나씩 두고, 파일은 줄바꿈 하나로 끝나야 합니다.",
    [`${swapped}\n`, ""], [client("Review"), `${client("Review")}\n${swapped}`]),
];
