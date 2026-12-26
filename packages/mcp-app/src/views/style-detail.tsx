import { useEffect, useState } from "react";

import { failureText, useHost } from "../host";
import { Board, CrumbHead, Foot, Ground, Thumb, type Crumb } from "../kit/canvas";
import { Correction } from "../kit/marks";
import { useCopy } from "../kit/copy-plate";
import { Icon, Plate } from "../kit/plate";
import { VendorMark } from "../kit/vendor";
import { DescriptionSwatches, StyleDescription } from "./style-description";
import { MadeWithBoard, MadeWithTray, useMadeWith, type MadeWith } from "./style-made-with";
import type { StyleDetailData, StyleReference, StyleSummary, StyleViewData } from "./types";

const REFERENCE_BOARD_SIDE = 96;
const COPY_RECEIPT_VISIBLE_MS = 8000;
const SETTING_KEYS = [
  "provider",
  "model",
  "aspect_ratio",
  "resolution",
  "output_format",
  "quality",
  "transparency",
  "box",
] as const;

export function styleDefaults(style: StyleSummary): string {
  const defaults = [style.aspect_ratio, style.resolution, style.output_format].filter(Boolean);
  return defaults.length > 0 ? defaults.join(" · ") : "account defaults";
}

type StyleDetailProps = { detail: StyleViewData; crumb: Crumb; onChange: (detail: StyleViewData) => void };

export function StyleDetail({ detail, crumb, onChange }: StyleDetailProps) {
  const host = useHost();
  const [failure, setFailure] = useState<string | null>(null);
  const [litColor, setLitColor] = useState<string | null>(null);
  const { style, max_references: maxReferences } = detail;
  const prompt = styleRequestText(style.name);
  const copyReceipt = useCopyReceipt(prompt);
  const madeWith = useMadeWith(detail, onChange);
  const shownFailure = failure ?? madeWith.failure;

  async function openInCenini(url: string) {
    setFailure(null);
    try {
      await host.openLink(url);
    } catch (error) {
      setFailure(failureText(error));
    }
  }

  const consoleUrl = style.console_url;
  return (
    <article className="lib" aria-label={`Style ${style.name}`}>
      <CrumbHead
        kick="style"
        crumb={crumb}
        title={style.name}
        right={`${style.references.length} / ${maxReferences} refs`}
        below={<DescriptionSwatches description={style.description} litColor={litColor} onHover={setLitColor} />}
      />
      <Ground label={`References of ${style.name}`}>
        {style.references.map((reference, position) => (
          <ReferenceBoard
            key={reference.reference_id}
            reference={reference}
            position={position}
            isFresh={reference.reference_id === madeWith.added?.referenceId}
          />
        ))}
        <MadeWithBoard madeWith={madeWith} styleName={style.name} />
      </Ground>
      {madeWith.isOpen && <MadeWithTray madeWith={madeWith} styleName={style.name} />}
      <div className="lib-sheet">
        <StyleDescription description={style.description} litColor={litColor} onHover={setLitColor} />
        <StyleSettings style={style} />
      </div>
      {shownFailure && (
        <div className="lib-note">
          <Correction>{shownFailure}</Correction>
        </div>
      )}
      {copyReceipt.isBlocked && <BlockedCopy text={prompt} onClose={copyReceipt.dismiss} />}
      <Foot
        lead={
          copyReceipt.isReceiptShown ? (
            <CopyReceipt key={copyReceipt.receiptCount} prompt={prompt} />
          ) : (
            <CopyPromptPlate onCopy={() => void copyReceipt.copy()} />
          )
        }
        left={<AddedNote madeWith={madeWith} />}
      >
        {consoleUrl && (
          <Plate size="sm" icon="open" onClick={() => void openInCenini(consoleUrl)}>
            Open in Cenini
          </Plate>
        )}
      </Foot>
    </article>
  );
}

export function styleRequestText(styleName: string): string {
  return `Use the cenini style ${styleName} to generate `;
}

function useCopyReceipt(text: string) {
  const { copyState, copy: copyNow } = useCopy(text);
  const [receiptCount, setReceiptCount] = useState(0);
  const [isOutcomeShown, setIsOutcomeShown] = useState(false);
  const isCopied = copyState === "copied";

  useEffect(() => {
    if (!isOutcomeShown || !isCopied) return;
    const timer = window.setTimeout(() => setIsOutcomeShown(false), COPY_RECEIPT_VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [isOutcomeShown, isCopied, receiptCount]);

  async function copy() {
    await copyNow();
    setReceiptCount((current) => current + 1);
    setIsOutcomeShown(true);
  }

  return {
    copy,
    receiptCount,
    isReceiptShown: isOutcomeShown && isCopied,
    isBlocked: isOutcomeShown && copyState === "blocked",
    dismiss: () => setIsOutcomeShown(false),
  };
}

function CopyPromptPlate({ onCopy }: { onCopy: () => void }) {
  return (
    <Plate variant="quiet" size="sm" icon="copy" onClick={onCopy}>
      Copy prompt
    </Plate>
  );
}

function CopyReceipt({ prompt }: { prompt: string }) {
  return (
    <span className="lib-receipt">
      <span className="lib-receipt-tag">
        <Icon name="check" /> copied
      </span>
      <code className="m ell">{prompt}…</code>
      <span className="lib-receipt-hint">
        <Icon name="down" /> paste it in your chat
      </span>
    </span>
  );
}

function BlockedCopy({ text, onClose }: { text: string; onClose: () => void }) {
  return (
    <div className="lib-blocked" role="alert">
      <span className="err">
        Copy is blocked in this chat. Select the text and copy it yourself:
        <input
          className="gn-input lib-blocked-field"
          aria-label="Prompt to copy"
          readOnly
          value={text}
          onFocus={(event) => event.currentTarget.select()}
        />
      </span>
      <Plate variant="icon" icon="x" onClick={onClose}>
        Close
      </Plate>
    </div>
  );
}

function AddedNote({ madeWith }: { madeWith: MadeWith }) {
  const { added } = madeWith;
  if (!added) return null;
  if (added.referenceId === null) return <span className="lib-typed">“{added.scene}” is already a reference.</span>;
  return (
    <span className="lib-typed">
      Added “{added.scene}”.{" "}
      <button type="button" className="lib-more" disabled={madeWith.isBusy} onClick={() => void madeWith.undo()}>
        Undo
      </button>
    </span>
  );
}

type ReferenceBoardProps = { reference: StyleReference; position: number; isFresh: boolean };

function ReferenceBoard({ reference, position, isFresh }: ReferenceBoardProps) {
  return (
    <Board
      name={`ref ${position + 1}`}
      width={REFERENCE_BOARD_SIDE}
      height={REFERENCE_BOARD_SIDE}
      label={`Reference ${position + 1}`}
      className={isFresh ? "lib-fresh" : undefined}
    >
      <Thumb url={reference.thumb_url} />
    </Board>
  );
}

function StyleSettings({ style }: { style: StyleDetailData }) {
  const settings = SETTING_KEYS.flatMap((key) => {
    const setting = style[key];
    if (setting === null) return [];
    return [{ key, shown: key === "provider" ? <VendorMark vendor={String(setting)} /> : String(setting) }];
  });
  return (
    <section className="lib-field" aria-label="Settings">
      <h4 className="kick">Settings</h4>
      {settings.length > 0 ? (
        <dl className="lib-settings">
          {settings.map(({ key, shown }) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{shown}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="m mut">Account defaults</p>
      )}
      {style.example_subject && (
        <p className="lib-example">
          <span className="m mut">example_subject</span> {style.example_subject}
        </p>
      )}
    </section>
  );
}
