/**
 * System actions the Android app offers beside a vacancy: open the dialer
 * prefilled with a phone number, and open Android's share sheet with a text.
 * Other runtimes (desktop, plain browser) do not provide them, so the shared
 * screens draw no call or share buttons there.
 */
export interface AndroidActions {
  /** Opens the dialer with the number already typed in; the owner presses call. */
  dial(number: string): Promise<void>;
  /** Opens Android's share sheet; `subject` is the mail subject of the shared text. */
  share(text: string, subject: string): Promise<void>;
}
