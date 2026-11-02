/** Local presentation-only keyboard-layout hint.
 * We cannot infer the actual OS keyboard layout or authenticate a password here.
 * Password characters are inspected only in React state; never sent to telemetry.
 */
export function containsThaiScript(password: string): boolean {
  return /[\u0e00-\u0e7f]/u.test(password);
}
