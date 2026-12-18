import type { ContactKind } from "../domain/ocr-validate";

/** What the OCR pass needs from the engine; a test or the desktop supplies its own. */
export interface OcrEngine {
  /** Raw recognised text of one contact image, or a rejection when the engine broke. */
  recognise(bytes: Uint8Array, kind: ContactKind): Promise<string>;
  close(): Promise<void>;
}
