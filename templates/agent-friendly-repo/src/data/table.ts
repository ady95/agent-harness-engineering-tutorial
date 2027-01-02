/** 데이터베이스를 대신하는 표. 꺼낸 것을 고쳐도 save하기 전에는 바뀌지 않는다. */
export function createTable<T extends { id: string }>() {
  const rows = new Map<string, T>();
  return {
    find: (id: string): T | undefined => structuredClone(rows.get(id)),
    where: (test: (row: T) => boolean): T[] => structuredClone([...rows.values()].filter(test)),
    save: (row: T): void => void rows.set(row.id, structuredClone(row)),
    clear: (): void => rows.clear(),
  };
}
