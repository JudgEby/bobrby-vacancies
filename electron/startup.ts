/**
 * Whether a pending start step must stop instead of going on: the user closed
 * the splash window, the app is already quitting, or both. The start sequence
 * awaits port selection and the server's first answer, and the user can close
 * the splash during either wait; after that wait there may be no window left
 * to show the app in, and no new server process should be started.
 */
export function startupAborted(quitting: boolean, windowAlive: boolean): boolean {
  return quitting || !windowAlive;
}
