// 진짜 브라우저로 화면을 열어 사용자가 하는 일을 그대로 해 본다. 실패하면 까닭을 적고 종료 코드 1로 끝난다.
// 브라우저는 한 번만 받아 둔다: bunx playwright-core install chromium-headless-shell
import { chromium } from "playwright-core";

const server = Bun.spawn([process.execPath, "src/server.ts", ...process.argv.slice(2)], { env: { ...process.env, PORT: "0" }, stdout: "pipe", stderr: "inherit" });
const problems: string[] = [];
const browser = await chromium.launch();
try {
  const first = (await server.stdout.getReader().read()).value;
  const url = /http\S+/.exec(new TextDecoder().decode(first))![0];
  const page = await browser.newPage();
  page.on("pageerror", (error) => problems.push(`화면에서 오류가 났습니다: ${error.message}`));
  page.on("console", (message) => { if (message.type() === "error") problems.push(`콘솔 오류: ${message.text()}`); });
  await page.goto(url);
  try {
    await page.getByRole("button", { name: "담기" }).click({ timeout: 3000 });
    const text = await page.locator("#cart").textContent();
    if (text !== "장바구니 1개") problems.push(`담기를 눌렀는데 "${text}"입니다. "장바구니 1개"여야 합니다.`);
  } catch (error) {
    const reason = Bun.stripANSI(String(error)).split("\n").find((line) => line.includes("intercepts pointer events"))?.trim().replace(/^- /, "");
    problems.push(`담기 버튼을 누를 수 없습니다. ${reason ?? String(error).split("\n")[0]}`);
  }
  if (problems.length > 0) await page.screenshot({ path: "browser-check.png" });
} finally {
  await browser.close();
  server.kill();
}
console.log(problems.length > 0 ? `브라우저 확인 실패\n${problems.map((problem) => `- ${problem}`).join("\n")}\n화면을 browser-check.png에 남겼습니다.` : "브라우저 확인 통과");
process.exit(problems.length > 0 ? 1 : 0);
