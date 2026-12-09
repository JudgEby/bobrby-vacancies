import { formatPublished } from "@/lib/format";
import type { VacancyContactRow, VacancySummary } from "@/lib/repository";

import { CopyButton } from "./copy-button";

/** Longer than this is clamped with a toggle; shorter text is always shown whole. */
const EXPAND_THRESHOLD = 220;

/**
 * The description preview, with no JavaScript: `<details>` and `<summary>` do
 * the toggling, and CSS lifts the four-line clamp while the details is open.
 * A text short enough to fit is never clamped — a clipped tail with no way to
 * read it would be worse than a few extra lines.
 */
function Description({ text }: { text: string }) {
  if (text.length <= EXPAND_THRESHOLD) {
    return <p className="card-text">{text}</p>;
  }

  return (
    <details className="card-more">
      <summary>
        <span className="card-text is-clamped">{text}</span>
        <span className="card-more-label card-more-open">показать полностью</span>
        <span className="card-more-label card-more-close">свернуть</span>
      </summary>
    </details>
  );
}

/** A phone is dialled, an e-mail is written: both become links the OS understands. */
function contactLink(contact: VacancyContactRow, text: string) {
  if (contact.kind === "phone") {
    const digits = text.replace(/[^\d+]/g, "");
    return (
      <a className="contact-value" href={`tel:${digits}`}>
        {text}
      </a>
    );
  }
  return (
    <a className="contact-value" href={`mailto:${text}`}>
      {text}
    </a>
  );
}

function Contact({ contact }: { contact: VacancyContactRow }) {
  const text = contact.value ?? contact.valueRaw;
  if (text === null || text === "") return null;
  const kindLabel = contact.kind === "phone" ? "телефон" : "почту";

  return (
    <li className="contact">
      <span className="contact-kind" aria-hidden="true">
        {contact.kind === "phone" ? "☎" : "✉"}
      </span>
      <span className="contact-body">
        {contactLink(contact, text)}
        {contact.valid ? null : (
          <span className="contact-note">распознано приблизительно</span>
        )}
      </span>
      <CopyButton value={text} what={kindLabel} />
    </li>
  );
}

/**
 * One vacancy as the list shows it: everything the site printed, plus the
 * owner's mark when there is one. No actions here — marks and notes arrive with
 * the `/api/state` route in the next phase, and a button that does nothing is
 * worse than no button.
 */
export function VacancyCard({ vacancy, now }: { vacancy: VacancySummary; now: Date }) {
  const meta = [vacancy.company, vacancy.city, formatPublished(vacancy.publishedAt, now)].filter(
    (part): part is string => part !== null && part !== "",
  );
  const hasBadges = vacancy.isVip || vacancy.isNew;

  return (
    <article className="card">
      {hasBadges ? (
        <p className="card-badges">
          {vacancy.isVip ? <span className="badge badge-vip">VIP</span> : null}
          {vacancy.isNew ? <span className="badge badge-new">новое</span> : null}
        </p>
      ) : null}

      <h2 className="card-title">
        <a href={vacancy.url} target="_blank" rel="noreferrer">
          {vacancy.title}
        </a>
      </h2>

      {meta.length > 0 ? <p className="card-meta">{meta.join(" · ")}</p> : null}
      {vacancy.salaryRaw !== null ? (
        <p className="card-salary">{vacancy.salaryRaw}</p>
      ) : null}
      {vacancy.contactName !== null ? (
        <p className="card-contact-name">{vacancy.contactName}</p>
      ) : null}

      {vacancy.contacts.length > 0 ? (
        <>
          <ul className="card-contacts">
            {vacancy.contacts.map((contact) => (
              <Contact key={contact.id} contact={contact} />
            ))}
          </ul>
          <p className="card-caption">распознано автоматически</p>
        </>
      ) : null}

      {vacancy.note !== null && vacancy.note !== "" ? (
        <p className="card-note">Заметка: {vacancy.note}</p>
      ) : null}

      {vacancy.descriptionText.trim() !== "" ? (
        <Description text={vacancy.descriptionText} />
      ) : null}
    </article>
  );
}
