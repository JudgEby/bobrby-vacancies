/** One page download: succeeds only on a 2xx answer within the timeout. */
export interface HttpPort {
  getText(url: string, options: { timeoutMs: number }): Promise<string>;
}
