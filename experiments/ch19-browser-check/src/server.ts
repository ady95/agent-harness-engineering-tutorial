import { add, label } from "./cart.ts";

/** --fixed를 붙이면 배너가 버튼을 가리지 않는다. */
const bannerHeight = process.argv.includes("--fixed") ? "40px" : "100%";

const page = `<!doctype html><html lang="ko"><meta charset="utf-8"><title>가게</title>
<style>#banner { position: fixed; top: 0; left: 0; width: 100%; height: ${bannerHeight}; } main { margin-top: 60px; }</style>
<div id="banner">오늘만 무료 배송</div>
<main><button id="add">담기</button> <output id="cart">${label(0)}</output></main>
<script>
const add = ${add}; const label = ${label}; let count = 0;
document.querySelector("#add").onclick = () => { count = add(count); document.querySelector("#cart").textContent = label(count); };
</script></html>`;

const server = Bun.serve({ port: Number(process.env.PORT ?? 3000), hostname: "127.0.0.1", fetch: () => new Response(page, { headers: { "content-type": "text/html" } }) });
console.log(`준비됨 ${server.url}`);
