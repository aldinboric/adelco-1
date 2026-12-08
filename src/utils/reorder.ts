/**
 * Puts a catalog list in the order the server has just saved, so a drop shows its result
 * without re-reading the list. Ids the server did not name keep their relative order at the
 * end, which is how a list written while another change is in flight stays intact.
 */
export function reorderByIds<T extends { id: number }>(items: T[], ids: number[]): T[] {
  const rank = new Map(ids.map((id, index) => [id, index]));
  return [...items].sort((a, b) => {
    const rankA = rank.get(a.id);
    const rankB = rank.get(b.id);
    if (rankA === undefined) return rankB === undefined ? 0 : 1;
    if (rankB === undefined) return -1;
    return rankA - rankB;
  });
}
