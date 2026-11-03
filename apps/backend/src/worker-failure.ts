/** Bounded best-effort cleanup for a Worker whose database may be unavailable.
 * Always attaches rejection handlers; never reports a failed incident as persisted.
 */
export async function settleWorkerOperation(operation: () => Promise<unknown>, timeoutMs = 1500): Promise<boolean> {
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const outcome = Promise.resolve().then(operation).then(value => value !== false, () => false);
  const timeout = new Promise<boolean>(resolve => {
    deadline = setTimeout(() => resolve(false), timeoutMs);
  });
  try { return await Promise.race([outcome, timeout]); }
  finally { if (deadline) clearTimeout(deadline); }
}
