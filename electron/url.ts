/**
 * Whether a navigation target belongs to the app's own server.
 *
 * A plain prefix check is not enough: `http://127.0.0.1:3456.evil.example/`
 * starts with the app address, and the window must never navigate there.
 * Comparing origins also rejects another port and another protocol. An
 * unparsable address is foreign.
 */
export function isSameOrigin(target: string, base: string): boolean {
  try {
    return new URL(target).origin === new URL(base).origin;
  } catch {
    return false;
  }
}
