import type { TagRef } from "@/lib/repository";

/**
 * One tag as a card shows it: the soft tint of its colour, the word, and — on a
 * card the owner may change — a small «×» that takes it off in one press.
 */
export function TagChip({ tag, onRemove }: { tag: TagRef; onRemove?: () => void }) {
  return (
    <span className="tag-chip" data-color={tag.color}>
      {tag.name}
      {onRemove === undefined ? null : (
        <button
          type="button"
          className="tag-chip-remove"
          aria-label={`Снять тэг «${tag.name}»`}
          onClick={onRemove}
        >
          ×
        </button>
      )}
    </span>
  );
}
