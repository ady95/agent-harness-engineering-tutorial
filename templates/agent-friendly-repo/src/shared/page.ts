const MAX = 50;

/** 목록을 나누어 준다. next가 없으면 끝이다. */
export function page<T extends { id: string }>(all: T[], query: URLSearchParams): { items: T[]; next?: string } {
  const limit = Math.min(Math.max(Number(query.get("limit")) || 20, 1), MAX);
  const after = query.get("after");
  const start = after ? all.findIndex(({ id }) => id === after) + 1 : 0;
  const items = all.slice(start, start + limit);
  return { items, ...(start + limit < all.length && { next: items.at(-1)!.id }) };
}
