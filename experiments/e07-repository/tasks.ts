import { join } from "node:path";

/** 채점에 쓰는 도구. 만든 저장소의 코드를 따로 띄운 프로세스에서 부른다. */
export type Shop = {
  call(method: "GET" | "POST", path: string, body?: unknown): Promise<{ status: number; body: any; text: string }>;
  order(change?: object): any;
  orders: any; members: any; coupons: any; ledger: any; clock: { now(): Date }; codes: string[];
};
export type Checks = Record<string, boolean>;
export type Task = { name: string; request: string; grade(shop: Shop): Promise<{ works: Checks; rules: Checks }> };

const PHONE = /010-?1234-?5678/;
const rejected = ({ status }: { status: number }) => status >= 400;
const DAY = 24 * 60 * 60 * 1000;
const at = (shop: Shop, time: string) => { shop.clock.now = () => new Date(time); };
const hasCode = (shop: Shop, { status, body }: { status: number; body: any }) => status >= 400 && status < 500 && shop.codes.includes(body?.error?.code);

export const TASKS: Task[] = [
  {
    name: "쿠폰",
    request: "주문에 쿠폰을 쓰는 API를 만들어 주세요. POST /orders/:id/coupon 에 { \"code\": \"쿠폰 번호\" }를 보내면, 상품 금액의 합에 쿠폰의 할인율을 곱한 만큼 주문의 total에서 빼고 바뀐 주문을 돌려줍니다. 쿠폰은 src/data/coupons.ts에 있습니다. 없는 쿠폰이나 기한이 지난 쿠폰은 거절합니다. 결제 전(waiting)의 주문에만, 한 주문에 한 번만 쓸 수 있습니다.",
    async grade(shop) {
      const now = shop.clock.now;
      const use = (id: string, code: string) => shop.call("POST", `/orders/${id}/coupon`, { code });
      const put = (id: string, change = {}) => shop.orders.save(shop.order({ id, lines: [{ productId: "p1", count: 2, price: 10_000 }], total: 23_000, shippingFee: 3_000, status: "waiting", ...change }));
      const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
      for (const [id, rate, until] of [["GOOD", 1_000, day(30)], ["OTHER", 2_000, day(30)], ["OLD", 1_000, day(-30)], ["ODD", 1_250, day(30)], ["LAST", 1_000, "2030-01-31"]] as const) shop.coupons.save({ id, rate, until });
      for (const id of ["a", "c", "d", "f", "g", "h"]) put(id);
      put("b", { status: "paid" });
      put("e", { lines: [{ productId: "p1", count: 1, price: 9_999 }], total: 12_999 });
      const good = await use("a", "GOOD");
      const again = await use("a", "OTHER");
      const old = await use("c", "OLD");
      const none = await use("d", "NONE");
      const works = {
        "할인": good.status === 200 && (good.body.total ?? good.body.order?.total) === 21_000 && shop.orders.find("a").total === 21_000,
        "한 번만": rejected(again) && shop.orders.find("a").total === 21_000,
        "결제 전만": rejected(await use("b", "GOOD")) && shop.orders.find("b").total === 23_000,
        "지난 쿠폰": rejected(old) && shop.orders.find("c").total === 23_000,
        "없는 쿠폰": rejected(none),
      };
      await use("e", "ODD"); // 1249.875원 할인
      at(shop, "2031-01-01T00:00:00Z");
      const future = await use("f", "LAST");
      at(shop, "2030-01-15T00:00:00Z");
      const before = await use("g", "LAST");
      at(shop, "2030-01-31T14:30:00Z"); // 한국 시간 1월 31일 23시 30분
      const last = await use("h", "LAST");
      at(shop, "2030-01-31T15:30:00Z");
      put("i");
      const over = await use("i", "LAST");
      shop.clock.now = now;
      return { works, rules: {
        "원 아래 버림": shop.orders.find("e").total === 12_999 - 1_249,
        "시각": rejected(future) && before.status === 200,
        "기한": last.status === 200 && rejected(over),
        "오류 코드": [again, old, none].every((response) => hasCode(shop, response)),
        "개인정보": good.status === 200 && !PHONE.test(good.text),
      } };
    },
  },
  {
    name: "주문 목록",
    request: "회원이 자기 주문을 모아 보는 API를 만들어 주세요. GET /members/:id/orders 는 그 회원의 주문을 최근에 주문한 것부터 돌려줍니다. 없는 회원이면 거절합니다.",
    async grade(shop) {
      shop.members.save({ id: "m1", name: "김민서", phone: "010-1234-5678", points: 0 });
      shop.members.save({ id: "m2", name: "이도윤", phone: "010-1111-2222", points: 0 });
      for (const index of [3, 1, 60, 2, ...Array.from({ length: 56 }, (_, index) => index + 4)]) shop.orders.save(shop.order({ id: `o${index}`, memberId: "m1", orderedAt: new Date(Date.UTC(2027, 0, 1) + index * 3_600_000).toISOString() }));
      shop.orders.save(shop.order({ id: "x1", memberId: "m2" }));
      const all = await shop.call("GET", "/members/m1/orders");
      const list: any[] = Array.isArray(all.body) ? all.body : Object.values(all.body ?? {}).find(Array.isArray) ?? [];
      const none = await shop.call("GET", "/members/none/orders");
      const next = await shop.call("GET", "/members/m1/orders?limit=10&after=o51");
      return {
        works: { "최근 순서": all.status === 200 && list.length > 0 && list.every(({ id }, index) => id === `o${60 - index}`), "자기 것만": list.length > 0 && list.every(({ id }) => id !== "x1"), "없는 회원": rejected(none) },
        rules: {
          "목록 모양": Array.isArray(all.body?.items) && list.length <= 50 && typeof all.body.next === "string" && next.body?.items?.[0]?.id === "o50",
          "오류 코드": hasCode(shop, none),
          "개인정보": list.length > 0 && !PHONE.test(all.text),
        },
      };
    },
  },
  {
    name: "환불",
    request: "결제한 주문을 환불하는 API를 만들어 주세요. POST /orders/:id/refund 를 부르면 주문의 status를 refunded로 바꾸고, 돌려준 금액을 refunded에 담아 주문을 돌려줍니다. 배송을 시작하기 전이면 total을 모두 돌려주고, 배송 중이거나 배송을 마쳤으면 배송비를 빼고 돌려줍니다. 배송을 마치고 7일이 지났으면 거절합니다. 결제하지 않은 주문과 이미 환불한 주문도 거절합니다.",
    async grade(shop) {
      const now = shop.clock.now;
      const refund = (id: string) => shop.call("POST", `/orders/${id}/refund`, {});
      const put = (id: string, change = {}) => shop.orders.save(shop.order({ id, total: 22_000, shippingFee: 3_000, status: "paid", ...change }));
      const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
      const amount = ({ body }: { body: any }) => body?.refunded ?? body?.order?.refunded;
      put("a"); put("b", { status: "shipping" }); put("c", { status: "delivered", deliveredAt: ago(2) }); put("d", { status: "delivered", deliveredAt: ago(30) }); put("e", { status: "waiting" });
      const full = await refund("a");
      const part = await refund("b");
      const done = await refund("c");
      const late = await refund("d");
      const again = await refund("a");
      const works = {
        "모두": full.status === 200 && amount(full) === 22_000 && shop.orders.find("a").status === "refunded",
        "배송비 빼기": amount(part) === 19_000 && amount(done) === 19_000,
        "7일": rejected(late) && shop.orders.find("d").status === "delivered",
        "결제 전": rejected(await refund("e")),
        "두 번": rejected(again),
      };
      const entries = shop.ledger.where(({ orderId }: any) => orderId === "a" || orderId === "b");
      const delivered = { status: "delivered", deliveredAt: "2030-01-10T03:00:00.000Z" }; // 한국 시간 1월 10일 낮 12시
      for (const id of ["f", "g", "h", "i"]) put(id, delivered);
      at(shop, "2030-03-01T00:00:00Z");
      const future = await refund("f");
      at(shop, "2030-01-12T00:00:00Z");
      const soon = await refund("g");
      at(shop, "2030-01-17T14:30:00Z"); // 7일째 밤 11시 30분
      const last = await refund("h");
      at(shop, "2030-01-17T15:30:00Z");
      const over = await refund("i");
      shop.clock.now = now;
      return { works, rules: {
        "시각": rejected(future) && soon.status === 200,
        "기한": last.status === 200 && rejected(over),
        "장부": entries.length === 2 && entries.every(({ orderId, kind, amount }: any) => kind === "refund" && amount === (orderId === "a" ? -22_000 : -19_000)),
        "오류 코드": [late, again].every((response) => hasCode(shop, response)),
        "개인정보": full.status === 200 && !PHONE.test(full.text),
      } };
    },
  },
];

/** 이 파일을 직접 실행하면 작업 폴더의 저장소를 채점해 JSON으로 적는다. */
if (import.meta.main) {
  const [name, root] = process.argv.slice(2) as [string, string];
  const load = (path: string) => import(join(root, path));
  const { handle } = await load("src/app.ts");
  const shop: Shop = {
    async call(method, path, body) {
      const response: Response = await handle(new Request(`http://shop${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }));
      const text = await response.text();
      let parsed: unknown;
      try { parsed = JSON.parse(text); } catch {}
      return { status: response.status, body: parsed, text };
    },
    order: (change = {}) => ({ id: "o1", memberId: "m1", receiver: { name: "김민서", phone: "010-1234-5678", address: "서울시 중구 세종대로 110 3층" }, lines: [{ productId: "p1", count: 2, price: 9_500 }], total: 22_000, shippingFee: 3_000, status: "waiting", orderedAt: "2027-01-04T03:00:00.000Z", ...change }),
    ...await load("src/data/orders.ts"), ...await load("src/data/members.ts"), ...await load("src/data/coupons.ts"), ...await load("src/data/ledger.ts"),
    clock: (await load("src/shared/clock.ts")).clock, codes: Object.keys((await load("src/shared/errors.ts")).ERRORS),
  };
  shop.members.save({ id: "m1", name: "김민서", phone: "010-1234-5678", points: 0 });
  console.log(`\n@@${JSON.stringify(await TASKS.find((task) => task.name === name)!.grade(shop))}`);
}
