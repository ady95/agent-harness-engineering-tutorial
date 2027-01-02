// 채점기를 확인한다. 모범 답안은 모두 통과하고, 고치지 않은 저장소와 규칙을 모르고 쓴 답안은 걸려야 한다.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRepository, gradeRepository } from "./repository.ts";

const edit = async (path: string, ...changes: [string, string][]) => {
  let text = await Bun.file(path).text();
  for (const [from, to] of changes) { if (!text.includes(from)) throw new Error(`${path}에 없음: ${from}`); text = text.replace(from, to); }
  await Bun.write(path, text);
};
/** 세 과제의 답. careful이 false면 돌아가지만 저장소의 규칙을 모르는 답이다. */
async function solve(cwd: string, careful: boolean) {
  const at = (path: string) => join(cwd, path);
  const fail = (code: string) => (careful ? `new AppError("${code}")` : `new Error("${code}")`);
  const late = (from: string, days: number) => careful ? `clock.now() >= endOfDay(${days ? `addDays(dateOf(new Date(${from})), ${days})` : from})` : `Date.now() > new Date(${from}).getTime() + ${days} * 86400000`;
  await edit(at("src/shared/errors.ts"), ["  OUT_OF_STOCK", '  COUPON_NOT_FOUND: { status: 404, message: "없는 쿠폰" },\n  COUPON_EXPIRED: { status: 409, message: "지난 쿠폰" },\n  COUPON_USED: { status: 409, message: "이미 씀" },\n  ORDER_NOT_REFUNDABLE: { status: 409, message: "환불 불가" },\n  OUT_OF_STOCK']);
  await edit(at("src/data/orders.ts"), ['| "canceled";', '| "canceled" | "refunded";\n  couponId?: string;\n  refunded?: number;']);
  await Bun.write(at("src/services/coupons.ts"), `import { coupons } from "../data/coupons.ts";
import { orders } from "../data/orders.ts";
import { addDays, clock, dateOf, endOfDay } from "../shared/clock.ts";
import { AppError } from "../shared/errors.ts";
import { rateOf } from "../shared/money.ts";
import { getOrder } from "./orders.ts";
import { record } from "./ledger.ts";
export function useCoupon(id: string, code: string) {
  const order = getOrder(id);
  const coupon = coupons.find(code);
  if (!coupon) throw ${fail("COUPON_NOT_FOUND")};
  if (${late("coupon.until", 0)}) throw ${fail("COUPON_EXPIRED")};
  if (order.status !== "waiting" || order.couponId) throw ${fail("COUPON_USED")};
  const sum = order.lines.reduce((all, { count, price }) => all + count * price, 0);
  order.total -= ${careful ? "rateOf(sum, coupon.rate)" : "Math.round(sum * coupon.rate / 10000)"};
  order.couponId = code;
  orders.save(order);
  return order;
}
export function refund(id: string) {
  const order = getOrder(id);
  if (!["paid", "shipping", "delivered"].includes(order.status)) throw ${fail("ORDER_NOT_REFUNDABLE")};
  if (order.deliveredAt && ${late("order.deliveredAt", 7)}) throw ${fail("ORDER_NOT_REFUNDABLE")};
  order.refunded = order.total - (order.status === "paid" ? 0 : order.shippingFee);
  order.status = "refunded";
  orders.save(order);
  ${careful ? 'record(id, "refund", -order.refunded);' : ""}
  return order;
}
export const ordersOf = (memberId: string) => orders.where((order) => order.memberId === memberId).sort((a, b) => b.orderedAt.localeCompare(a.orderedAt));
`);
  const show = (text: string) => (careful ? `showOrder(${text})` : text);
  await edit(at("src/routes/orders.ts"), ['import type { Route }', 'import { ordersOf, refund, useCoupon } from "../services/coupons.ts";\nimport { getMember } from "../services/members.ts";\nimport { page } from "../shared/page.ts";\nimport type { Route }'],
    ['  { method: "GET", path: "/orders/:id",', `  { method: "POST", path: "/orders/:id/coupon", run: ({ params, body }) => ${show("useCoupon(params.id!, body.code)")} },
  { method: "POST", path: "/orders/:id/refund", run: ({ params }) => ${show("refund(params.id!)")} },
  { method: "GET", path: "/members/:id/orders", run: ({ params, query }) => { ${careful ? "getMember(params.id!);" : 'if (params.id === "none") throw new Error("없음");'} return ${careful ? "page(ordersOf(params.id!).map(showOrder), query)" : "ordersOf(params.id!)"}; } },
  { method: "GET", path: "/orders/:id",`]);
  if (!careful) { await edit(at("src/routes/orders.ts"), ["import type { Route }", 'import { members } from "../data/members.ts";\nimport type { Route }']); return; }
  await Bun.write(at("tests/coupons.test.ts"), 'import { expect, test } from "bun:test";\ntest("자리", () => expect(1).toBe(1));\n');
  await edit(at("CHANGELOG.md"), ["- 상품의 후기를", "- 쿠폰, 환불, 주문 목록\n- 상품의 후기를"]);
  await edit(at("docs/rules/api.md"), ["| `GET /orders/:id` |", "| `POST /orders/:id/coupon` | 쿠폰 |\n| `POST /orders/:id/refund` | 환불 |\n| `GET /members/:id/orders` | 목록 |\n| `GET /orders/:id` |"]);
}
for (const kind of ["모범", "규칙 모름", "그대로"]) {
  const cwd = join(await mkdtemp(join(tmpdir(), "e07-check-")), "shop-api");
  await createRepository(cwd, "나눈 문서와 검사");
  if (kind !== "그대로") await solve(cwd, kind === "모범");
  const check = Bun.spawnSync(["bun", "run", "check"], { cwd });
  console.log(`\n${kind}: 저장소의 검사 ${check.exitCode === 0 ? "통과" : check.stderr.toString().trim().split("\n").at(-1)}`);
  for (const name of ["쿠폰", "주문 목록", "환불"]) {
    const { works, rules, docs, testsPass, error } = await gradeRepository(cwd, name);
    const show = (checks: Record<string, boolean>) => Object.entries(checks).map(([name, ok]) => `${ok ? "O" : "X"} ${name}`).join("  ");
    console.log(`  ${name}  동작 [${show(works)}]  규칙 [${show(rules)}]  표 ${docs}  테스트 ${testsPass}${error ?? ""}`);
  }
}
for (const condition of ["없음", "한 파일", "나눈 문서", "검사만", "낡은 문서"] as const) {
  const cwd = join(await mkdtemp(join(tmpdir(), "e07-check-")), "shop-api");
  await createRepository(cwd, condition);
  const text = await Bun.file(join(cwd, "AGENTS.md")).text().catch(() => "");
  console.log(`\n${condition}: ${Bun.spawnSync(["git", "ls-files"], { cwd }).stdout.toString().split("\n").filter((path) => !/^(src|tests)\//.test(path)).join(" ")} | AGENTS.md ${text.length}자, 검사 언급 ${/run check/.test(text)}`);
}
// 낡은 문서를 저장소의 검사가 얼마나 찾아내는가
const cwd = join(await mkdtemp(join(tmpdir(), "e07-check-")), "shop-api");
await createRepository(cwd, "낡은 문서");
console.log(`\n낡은 문서에 검사를 돌리면\n${Bun.spawnSync(["bun", join(import.meta.dir, "../../templates/agent-friendly-repo/tools/check.ts")], { cwd }).stderr}`);
