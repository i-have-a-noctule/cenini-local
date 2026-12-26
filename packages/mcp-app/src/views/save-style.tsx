import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import { Correction } from "../kit/marks";
import { Icon, Plate } from "../kit/plate";
import { AGENT_NOT_TOLD_TEXT } from "./add-to-box";
import type { GenerationEntry, GenerationImage } from "./types";
import { useCreateStyle } from "./use-create-style";

const NAME_MAX_CHARS = 60;
const SUGGESTED_NAME_WORDS = 2;
const SUGGESTED_NAME_MAX_CHARS = 24;
const DESCRIPTION_MAX_CHARS = 2000;
const NO_DESCRIPTION_REASON = "This image has no saved description.";
const NOT_FINISHED_REASON = "The image is not ready yet.";
const FOCUSABLE = "button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex='-1'])";

export type DescriptionSource = { entry: GenerationEntry; image: GenerationImage | null; imageName: string };

type Created = { name: string; isAgentTold: boolean };

export function SaveStyle({ source }: { source: DescriptionSource | null }) {
  const sheetId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [openSource, setOpenSource] = useState<DescriptionSource | null>(null);
  const isOpen = openSource !== null;
  const disabledReason = disabledReasonOf(source);

  function close() {
    setOpenSource(null);
    triggerRef.current?.focus();
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="plate outline gn-save-style"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={isOpen ? sheetId : undefined}
        aria-describedby={disabledReason ? `${sheetId}-reason` : undefined}
        title={disabledReason ?? undefined}
        disabled={disabledReason !== null}
        onClick={() => setOpenSource(source)}
      >
        Save style
        <Icon name="bookmark" />
      </button>
      {disabledReason && (
        <span id={`${sheetId}-reason`} className="sr">
          {disabledReason}
        </span>
      )}
      {openSource && <SaveStyleSheet id={sheetId} source={openSource} onClose={close} />}
    </>
  );
}

type SaveStyleSheetProps = { id: string; source: DescriptionSource; onClose: () => void };

function SaveStyleSheet({ id, source, onClose }: SaveStyleSheetProps) {
  const { entry, image, imageName } = source;
  const nameId = useId();
  const referenceId = useId();
  const descriptionId = useId();
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const { create, isBusy } = useCreateStyle();
  const [name, setName] = useState(() => suggestedName(entry.description));
  const [description, setDescription] = useState(entry.description);
  const [withImage, setWithImage] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [created, setCreated] = useState<Created | null>(null);
  const canAddImage = image?.url != null;
  const isDescriptionEdited = description !== entry.description;

  useEffect(() => {
    sheetRef.current?.focus();
  }, []);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Tab") keepFocusInside(event);
    if (event.key !== "Escape") return;
    event.stopPropagation();
    if (!isBusy) onClose();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!entry.generation_id || !name.trim() || !description.trim()) return;
    setErrorText(null);
    const outcome = await create({
      generationId: entry.generation_id,
      index: image?.index ?? 0,
      imageName,
      name: name.trim(),
      withImage: withImage && canAddImage,
      editedDescription: description.trim() === entry.description.trim() ? null : description.trim(),
    });
    if (outcome.ok) setCreated({ name: name.trim(), isAgentTold: outcome.isAgentTold });
    else setErrorText(outcome.errorText);
  }

  return (
    <div className="gn-scrim" onPointerDown={(event) => event.target === event.currentTarget && !isBusy && onClose()}>
      <div
        ref={sheetRef}
        id={id}
        className="gn-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <header className="gn-sheet-head">
          <div className="cv-ht">
            <span className="kick">{created ? "Style created" : "Save description as style"}</span>
            <h3 id={`${id}-title`} className="ttl-sm">
              {created ? `${created.name} is ready` : `Description of image ${imageName}`}
            </h3>
          </div>
          <Plate variant="icon" icon="x" disabled={isBusy} onClick={onClose}>
            Close
          </Plate>
        </header>
        {created ? (
          <div className="gn-sheet-body">
            <p className="m12">
              Use it in any chat now:{" "}
              <span className="gn-style-text">“use the cenini style {created.name} to generate an image of…”</span>
            </p>
            {!created.isAgentTold && <p className="m mut">{AGENT_NOT_TOLD_TEXT}</p>}
            <div className="gn-sheet-acts">
              <Plate onClick={onClose}>Done</Plate>
            </div>
          </div>
        ) : (
          <form className="gn-sheet-body" onSubmit={(event) => void submit(event)}>
            <label className="kick" htmlFor={nameId}>
              Style name
            </label>
            <input
              id={nameId}
              className="gn-input"
              value={name}
              maxLength={NAME_MAX_CHARS}
              autoComplete="off"
              required
              disabled={isBusy}
              onChange={(event) => setName(event.target.value)}
            />
            <div className="gn-field-head">
              <label className="kick gn-description-label" htmlFor={descriptionId}>
                Description to save
              </label>
              {isDescriptionEdited && (
                <button type="button" className="gn-clear" disabled={isBusy} onClick={() => setDescription(entry.description)}>
                  Reset
                </button>
              )}
            </div>
            <textarea
              id={descriptionId}
              className="gn-input gn-textarea"
              value={description}
              maxLength={DESCRIPTION_MAX_CHARS}
              rows={3}
              required
              disabled={isBusy}
              aria-describedby={`${descriptionId}-help`}
              onChange={(event) => setDescription(event.target.value)}
            />
            <p id={`${descriptionId}-help`} className="m mut">
              The style stores this text and adds it to every image you make with it. Image {imageName}'s scene is not
              saved. Edit it if you like.
            </p>
            <div className={canAddImage ? "gn-ref" : "gn-ref off"}>
              <label className="gn-check" htmlFor={referenceId}>
                <input
                  id={referenceId}
                  type="checkbox"
                  checked={withImage && canAddImage}
                  disabled={!canAddImage || isBusy}
                  aria-describedby={`${referenceId}-help`}
                  onChange={(event) => setWithImage(event.target.checked)}
                />
                Also save image {imageName} as a reference
              </label>
              {image?.thumb_url && <ImagePeek url={image.thumb_url} imageName={imageName} />}
              <p id={`${referenceId}-help`} className="m mut gn-ref-help">
                {canAddImage
                  ? `Models that accept reference images get image ${imageName} with every request, to match its look. Other models use only the description.`
                  : `Image ${imageName} is no longer kept, so it cannot be a reference. The description is still saved.`}
              </p>
            </div>
            {errorText && <Correction>{errorText}</Correction>}
            <div className="gn-sheet-acts">
              <Plate variant="quiet" disabled={isBusy} onClick={onClose}>
                Cancel
              </Plate>
              <Plate type="submit" busy={isBusy} disabled={!name.trim() || !description.trim()}>
                {errorText ? "Try again" : "Create style"}
              </Plate>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function ImagePeek({ url, imageName }: { url: string; imageName: string }) {
  return (
    <span className="gn-peek" tabIndex={0} aria-label={`Image ${imageName}. Hover or focus to enlarge it.`}>
      <img src={url} alt="" />
      <span className="gn-peek-letter" aria-hidden="true">
        {imageName}
      </span>
      <span className="gn-peek-big" aria-hidden="true">
        <img src={url} alt="" />
      </span>
    </span>
  );
}

export function disabledReasonOf(source: DescriptionSource | null): string | null {
  if (!source || source.entry.state !== "completed" || !source.entry.generation_id) return NOT_FINISHED_REASON;
  return source.entry.description.trim() ? null : NO_DESCRIPTION_REASON;
}

export function suggestedName(description: string): string {
  const words = description.match(/[\p{L}\p{N}]+/gu) ?? [];
  const [first = "", ...rest] = words.slice(0, SUGGESTED_NAME_WORDS);
  const name = rest.reduce((kept, word) => {
    const longer = `${kept} ${word}`;
    return longer.length <= SUGGESTED_NAME_MAX_CHARS ? longer : kept;
  }, first);
  return name.slice(0, SUGGESTED_NAME_MAX_CHARS);
}

function keepFocusInside(event: KeyboardEvent<HTMLDivElement>) {
  const focusable = [...event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)];
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const isLeavingForward = !event.shiftKey && document.activeElement === last;
  const isLeavingBackward = event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget);
  if (isLeavingForward) first?.focus();
  if (isLeavingBackward) last?.focus();
  if (isLeavingForward || isLeavingBackward) event.preventDefault();
}
