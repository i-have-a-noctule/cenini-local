import type { ReceiptViewData } from "./types";

export function Receipt({ receiptView }: { receiptView: ReceiptViewData }) {
  return (
    <article className="rc">
      <div className="cv-ht">
        <span className="kick">{receiptView.action}</span>
        <p className="rc-text">{receiptView.summary}</p>
      </div>
    </article>
  );
}
