import { AppLink } from "@/app/_ui/app-link";
import { formatPublished } from "@/lib/format";
import type { DetailPageContact } from "@/lib/detail-page";
import type { VacancyDetail as VacancyDetailRow } from "@/lib/repository";

import { CallButton, ShareButton } from "./android-actions";
import { CopyButton } from "./copy-button";
import { UnpContact } from "./unp-contact";
import { VacancyActions } from "./vacancy-actions";
import { VacancyNote } from "./vacancy-note";
import { VacancyTags } from "./vacancy-tags";

/** A phone is dialled, an e-mail is written: both become links the OS understands. */
function contactHref(contact: DetailPageContact, text: string): string {
  if (contact.kind === "phone") return `tel:${text.replace(/[^\d+]/g, "")}`;
  return `mailto:${encodeURI(text)}`;
}

function DetailContact({ contact }: { contact: DetailPageContact }) {
  const text = contact.value ?? contact.valueRaw;
  if (text === null || text === "") return null;
  const kindLabel = contact.kind === "phone" ? "телефон" : "почту";

  return (
    <li className="contact">
      <span className="contact-kind" aria-hidden="true">
        {contact.kind === "phone" ? "☎" : "✉"}
      </span>
      <span className="contact-body">
        <a className="contact-value" href={contactHref(contact, text)}>
          {text}
        </a>
        {contact.valid ? null : <span className="contact-note">распознано приблизительно</span>}
        {contact.imageUrl === null ? null : (
          <img
            className="detail-image"
            src={contact.imageUrl}
            alt={contact.kind === "phone" ? "телефон" : "почта"}
          />
        )}
      </span>
      <CopyButton value={text} what={kindLabel} />
      {contact.kind === "phone" ? <CallButton number={text} /> : null}
    </li>
  );
}

/**
 * One vacancy in full. Everything here is server-rendered text except two
 * islands: the status buttons and the note. The description is shown whole, as
 * paragraphs, because the card in the list is where the short preview belongs.
 */
export function VacancyDetail({
  vacancy,
  contacts,
  now,
  backHref = "/",
}: {
  vacancy: VacancyDetailRow;
  contacts: DetailPageContact[];
  now: Date;
  /** The list tab the card was opened from, so «назад» lands where the owner was. */
  backHref?: string;
}) {
  const unp = vacancy.unp !== null && vacancy.unp !== "" ? vacancy.unp : null;
  const meta = [vacancy.company, vacancy.city].filter(
    (part): part is string => part !== null && part !== "",
  );
  const paragraphs = vacancy.descriptionText
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const hasPicture = contacts.some((contact) => contact.imageUrl !== null);
  const mark =
    vacancy.status === "favorite"
      ? "в избранном"
      : vacancy.status === "responded"
        ? "ответил"
        : null;

  return (
    <article className="detail">
      <p className="detail-back">
        <AppLink href={backHref}>← ко всем вакансиям</AppLink>
      </p>

      {vacancy.removedAt === null ? null : (
        <div className="notice notice-archived" role="status">
          <strong>снято с сайта</strong> — {formatPublished(vacancy.removedAt, now)}. Запись
          осталась в базе, но на bobr.by её уже нет.
        </div>
      )}

      <header className="detail-head">
        <p className="detail-badges">
          {vacancy.isVip ? <span className="badge badge-vip">VIP</span> : null}
          {vacancy.isNew ? <span className="badge badge-new">новое</span> : null}
          {mark !== null ? <span className="badge badge-mark">{mark}</span> : null}
        </p>
        <div className="detail-title-row">
          <h1 className="detail-title">
            <a href={vacancy.url} target="_blank" rel="noreferrer">
              {vacancy.title}
            </a>
          </h1>
          <ShareButton
            title={vacancy.title}
            descriptionText={vacancy.descriptionText}
            url={vacancy.url}
            contacts={contacts}
          />
        </div>

        {meta.length === 0 ? null : (
          <p className="detail-meta">
            {vacancy.companyUrl === null || vacancy.company === null ? (
              meta.join(" · ")
            ) : (
              <>
                <a href={vacancy.companyUrl} target="_blank" rel="noreferrer">
                  {vacancy.company}
                </a>
                {meta.length > 1 ? ` · ${meta.slice(1).join(" · ")}` : null}
              </>
            )}
          </p>
        )}

        <p className="detail-meta">
          {formatPublished(vacancy.publishedAt, now)}
          {vacancy.contactName === null ? null : ` · ${vacancy.contactName}`}
        </p>

        {vacancy.salaryRaw === null ? null : (
          <p className="detail-salary">{vacancy.salaryRaw}</p>
        )}
      </header>

      {contacts.length === 0 && unp === null ? null : (
        <section className="detail-contacts">
          <ul className="card-contacts">
            {contacts.map((contact) => (
              <DetailContact key={contact.id} contact={contact} />
            ))}
            {unp === null ? null : <UnpContact unp={unp} />}
          </ul>
          {contacts.length === 0 ? null : (
            <p className="card-caption">
              распознано автоматически
              {hasPicture ? " — рядом показана картинка с сайта, сверьте цифры." : "."}
            </p>
          )}
        </section>
      )}

      <VacancyNote vacancyId={vacancy.id} note={vacancy.note} variant="detail" />

      {paragraphs.length === 0 ? null : (
        <section className="detail-description">
          {paragraphs.map((line, index) => (
            <p key={index}>{line}</p>
          ))}
        </section>
      )}

      <VacancyTags vacancyId={vacancy.id} initialTags={vacancy.tags} />

      <VacancyActions
        vacancyId={vacancy.id}
        status={vacancy.status}
        unp={vacancy.unp}
        employerListings={vacancy.employerListings}
        hiddenByEmployer={vacancy.hiddenByEmployer}
      />
    </article>
  );
}
