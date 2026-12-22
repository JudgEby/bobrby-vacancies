import { CopyButton } from "./copy-button";

/**
 * The employer's UNP as a contact row. The site prints it as plain text, not
 * a picture, so it needs no recognition and has no image — only the same copy
 * button the phones and e-mails carry.
 */
export function UnpContact({ unp }: { unp: string }) {
  return (
    <li className="contact contact-unp">
      <span className="contact-kind contact-kind-unp">УНП</span>
      <span className="contact-body">
        <span className="contact-value">{unp}</span>
      </span>
      <CopyButton value={unp} what="УНП" />
    </li>
  );
}
