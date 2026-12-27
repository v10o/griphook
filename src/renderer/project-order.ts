/**
 * Move one Fanout project to another project's position without changing the
 * set of projects. Used by drag-and-drop so the rail and the persisted registry
 * share the same ordering rule.
 */
export function moveProjectPath(
  order: readonly string[],
  from: string,
  to: string,
): readonly string[] {
  if (from === to) {
    return order;
  }
  const fromIndex = order.indexOf(from);
  const toIndex = order.indexOf(to);
  if (fromIndex === -1 || toIndex === -1) {
    return order;
  }
  const next = [...order];
  next.splice(fromIndex, 1);
  next.splice(toIndex, 0, from);
  return next;
}
