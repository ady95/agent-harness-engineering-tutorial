export type Input = { params: Record<string, string>; query: URLSearchParams; body: any };
export type Route = { method: "GET" | "POST"; path: string; run: (input: Input) => unknown };
