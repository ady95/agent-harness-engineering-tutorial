import { memberRoutes } from "./routes/members.ts";
import { orderRoutes } from "./routes/orders.ts";
import { pointRoutes } from "./routes/points.ts";
import { productRoutes } from "./routes/products.ts";
import { reviewRoutes } from "./routes/reviews.ts";
import { shippingRoutes } from "./routes/shipping.ts";
import { AppError, ERRORS } from "./shared/errors.ts";
import type { Route } from "./shared/http.ts";

export const routes: Route[] = [...orderRoutes, ...shippingRoutes, ...memberRoutes, ...pointRoutes, ...productRoutes, ...reviewRoutes];

/** 요청 하나를 처리한다. 서버 없이 테스트에서도 부른다. */
export async function handle(request: Request): Promise<Response> {
  const url = new URL(request.url);
  for (const { method, path, run } of routes) {
    const params = request.method === method ? match(path, url.pathname) : undefined;
    if (!params) continue;
    try {
      const body = method === "POST" ? await request.json().catch(() => ({})) : undefined;
      const result = await run({ params, query: url.searchParams, body });
      return result instanceof Response ? result : Response.json(result);
    } catch (error) {
      if (error instanceof AppError) return Response.json({ error: { code: error.code, message: error.message } }, { status: ERRORS[error.code].status });
      return Response.json({ error: { code: "INTERNAL", message: "잠시 뒤에 다시 시도해 주세요." } }, { status: 500 });
    }
  }
  return Response.json({ error: { code: "NO_ROUTE", message: "없는 주소입니다." } }, { status: 404 });
}

function match(path: string, actual: string): Record<string, string> | undefined {
  const [wanted, given] = [path.split("/"), actual.split("/")];
  if (wanted.length !== given.length) return undefined;
  const params: Record<string, string> = {};
  for (const [index, part] of wanted.entries()) {
    if (part.startsWith(":")) params[part.slice(1)] = decodeURIComponent(given[index]!);
    else if (part !== given[index]) return undefined;
  }
  return params;
}
