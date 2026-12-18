/** Platform-neutral SHA-256, synchronous in the core and async at the edge. */
export interface HashPort {
  /** Hex SHA-256 of a UTF-8 string or of raw bytes. */
  sha256Hex(input: string | Uint8Array): Promise<string>;
}
