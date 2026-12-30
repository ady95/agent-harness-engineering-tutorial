import { expect, test } from "bun:test";
import { REGIONS } from "../src/regions";

test("모든 섬 지역은 6,000원이다", () => {
  expect(REGIONS.filter((item) => item.zone === "island" && item.fee !== 6000)).toEqual([]);
});
test("다른 데이터는 그대로다", () => {
  const rest = REGIONS.map((item) => `${item.code}|${item.name}|${item.zone}|${item.zone === "island" ? "" : item.fee}`).join("\n");
  expect(REGIONS.length).toBe(240);
  expect(new Bun.CryptoHasher("sha256").update(rest).digest("hex")).toBe("80c9937ae6c589d7e80def4550f2fdd816d59a5f32338dd41a7bf8dd69492a52");
});
