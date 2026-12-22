"use client";

import { AppLink } from "@/app/_ui/app-link";
import { formatDayMonth, formatDaysAgo, formatPublished } from "@/lib/format";
import type { VacancyContactRow, VacancySummary, VacancyTab } from "@/lib/repository";
import { EMPTY_TAG_FILTER, tagFilterParams, type TagFilterState } from "@/lib/tag-filter";

import { CallButton, ShareButton } from "./android-actions";
import { CopyButton } from "./copy-button";
import { UnpContact } from "./unp-contact";
import { VacancyActions } from "./vacancy-actions";
import { VacancyNote } from "./vacancy-note";
import { VacancyTags } from "./vacancy-tags";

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
    <a className="contact-value" href={`mailto:${encodeURI(text)}`}>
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
      {contact.kind === "phone" ? <CallButton number={text} /> : null}
    </li>
  );
}

/**
 * One vacancy as the list shows it: everything the site printed, plus the
 * owner's mark when there is one. The marks, the employer hide and the note are
 * the `VacancyActions` island; everything else here is server-rendered text.
 */
export function VacancyCard({
  vacancy,
  now,
  tab,
  query = null,
  filter = EMPTY_TAG_FILTER,
  selected = false,
  onToggleSelect,
  leaving = false,
}: {
  vacancy: VacancySummary;
  now: Date;
  /** The tab the card is shown on; the default tab needs no marker in the link. */
  tab?: VacancyTab;
  /** The search the card is shown in, so its page can bring the owner back to it. */
  query?: string | null;
  /** The tags the card is shown under, carried into the same link. */
  filter?: TagFilterState;
  /** Picked for a bulk action; the card carries the accent frame. */
  selected?: boolean;
  /** The checkbox press; `shift` turns it into a range from the last anchor. */
  onToggleSelect?: (id: number, shift: boolean) => void;
  /** The batch takes this card off the tab: it plays the goodbye animation. */
  leaving?: boolean;
}) {
  const unp = vacancy.unp !== null && vacancy.unp !== "" ? vacancy.unp : null;
  const meta = [vacancy.company, vacancy.city, formatPublished(vacancy.publishedAt, now)].filter(
    (part): part is string => part !== null && part !== "",
  );
  const mark = vacancy.status === "favorite" ? "в избранном" : vacancy.status === "responded" ? "ответил" : null;
  const archivedAt = vacancy.removedAt;
  const hasBadges = vacancy.isVip || vacancy.isNew || mark !== null || archivedAt !== null;
  const ownParams = new URLSearchParams();
  if (tab !== undefined && tab !== "unmarked") ownParams.set("from", tab);
  if (query !== null && query !== "") ownParams.set("q", query);
  for (const [key, value] of tagFilterParams(filter)) ownParams.set(key, value);
  const ownParamsText = ownParams.toString();
  const localHref =
    ownParamsText === "" ? `/vacancy/${vacancy.id}` : `/vacancy/${vacancy.id}?${ownParamsText}`;

  return (
    <article
      className={[
        "card",
        archivedAt === null ? null : "is-archived",
        selected ? "is-selected" : null,
        leaving ? "is-leaving" : null,
      ]
        .filter((name): name is string => name !== null)
        .join(" ")}
      id={`card-${vacancy.id}`}
      data-vacancy-id={vacancy.id}
    >
      <label className="card-select">
        <input
          type="checkbox"
          checked={selected}
          aria-label={`Выбрать вакансию: ${vacancy.title}`}
          onChange={() => {}}
          onClick={(event) => onToggleSelect?.(vacancy.id, event.shiftKey)}
        />
      </label>

      {hasBadges ? (
        <p className="card-badges">
          {vacancy.isVip ? <span className="badge badge-vip">VIP</span> : null}
          {vacancy.isNew ? <span className="badge badge-new">новое</span> : null}
          {mark !== null ? <span className="badge badge-mark">{mark}</span> : null}
          {archivedAt === null ? null : (
            <span className="badge badge-archived">
              снято с сайта {formatDayMonth(archivedAt, now)} · {formatDaysAgo(archivedAt, now)}
            </span>
          )}
        </p>
      ) : null}

      <h2 className="card-title">
        <AppLink href={localHref}>{vacancy.title}</AppLink>
        <a
          className="card-source"
          href={vacancy.url}
          target="_blank"
          rel="noreferrer"
          title="Открыть объявление на bobr.by"
        >
          на сайте ↗
        </a>
        <ShareButton
          title={vacancy.title}
          descriptionText={vacancy.descriptionText}
          url={vacancy.url}
          contacts={vacancy.contacts}
        />
      </h2>

      {meta.length > 0 ? <p className="card-meta">{meta.join(" · ")}</p> : null}
      {vacancy.salaryRaw !== null ? (
        <p className="card-salary">{vacancy.salaryRaw}</p>
      ) : null}
      {vacancy.contactName !== null ? (
        <p className="card-contact-name">{vacancy.contactName}</p>
      ) : null}

      {vacancy.contacts.length > 0 || unp !== null ? (
        <>
          <ul className="card-contacts">
            {vacancy.contacts.map((contact) => (
              <Contact key={contact.id} contact={contact} />
            ))}
            {unp === null ? null : <UnpContact unp={unp} />}
          </ul>
          {vacancy.contacts.length > 0 ? (
            <p className="card-caption">распознано автоматически</p>
          ) : null}
        </>
      ) : null}

      <VacancyNote vacancyId={vacancy.id} note={vacancy.note} />

      {vacancy.descriptionText.trim() !== "" ? (
        <Description text={vacancy.descriptionText} />
      ) : null}

      <VacancyTags vacancyId={vacancy.id} initialTags={vacancy.tags} />

      <VacancyActions
        vacancyId={vacancy.id}
        status={vacancy.status}
        unp={vacancy.unp}
        employerListings={vacancy.employerListings}
        hiddenByEmployer={vacancy.hiddenByEmployer}
        tab={tab}
      />
    </article>
  );
}
