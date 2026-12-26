import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import { failureText, useHost, type CeniniHost } from "../host";
import { Thumb } from "../kit/canvas";
import { Correction, Wait } from "../kit/marks";
import { Icon } from "../kit/plate";
import { formatMegabytes, imagesLeftIn, isNearlyFull } from "./box-limits";
import { generationRef } from "./image-names";
import type { BoxesViewData } from "./types";

const NEW_BOX_TARGET = "new box";
const ROW_WAIT_SIZE_PX = 14;
export const AGENT_NOT_TOLD_TEXT = "The chat could not be told.";

export type SelectedImage = { key: string; cardName: string; generationId: string; index: number; thumbUrl: string | null };

const STACK_THUMB_LIMIT = 3;

export type AddedImages = { images: SelectedImage[]; summary: string; isEverythingAdded: boolean };

type BoxTarget = { slug: string; name: string };

type BoxList =
  | { status: "loading" }
  | { status: "ready"; boxesView: BoxesViewData }
  | { status: "failed"; errorText: string };

type RowError = { target: string; text: string };

type AddOutcome = { added: SelectedImage[]; errorText: string | null };

type CreateOutcome = { ok: true; box: BoxTarget } | { ok: false; errorText: string };

type AddToBoxProps = { selection: SelectedImage[]; onAdded: (added: AddedImages) => void };

export function AddToBox({ selection, onAdded }: AddToBoxProps) {
  const host = useHost();
  const popoverId = useId();
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [boxList, setBoxList] = useState<BoxList>({ status: "loading" });
  const [pendingTarget, setPendingTarget] = useState<string | null>(null);
  const [rowError, setRowError] = useState<RowError | null>(null);
  const [newBoxName, setNewBoxName] = useState("");
  const [createdBox, setCreatedBox] = useState<BoxTarget | null>(null);
  const latestListRequest = useRef(0);
  const isBusy = pendingTarget !== null;

  useEffect(() => {
    if (!isOpen) return;
    popoverRef.current?.focus();
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const isInside = event.target instanceof Node && wrapperRef.current?.contains(event.target);
      if (!isInside) setIsOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [isOpen]);

  async function refreshBoxList(): Promise<void> {
    const requestNumber = ++latestListRequest.current;
    const nextList = await listBoxes(host);
    if (requestNumber === latestListRequest.current) setBoxList(nextList);
  }

  async function open() {
    setIsOpen(true);
    setRowError(null);
    setBoxList({ status: "loading" });
    await refreshBoxList();
  }

  function close() {
    setIsOpen(false);
    triggerRef.current?.focus();
  }

  function handlePopoverKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    close();
  }

  async function addTo(box: BoxTarget, rowTarget: string = box.slug): Promise<boolean> {
    setPendingTarget(rowTarget);
    setRowError(null);
    const outcome = await addSelection(host, box.slug, selection);
    setPendingTarget(null);
    const isEverythingAdded = outcome.errorText === null;
    if (outcome.errorText !== null) setRowError({ target: rowTarget, text: outcome.errorText });
    else setIsOpen(false);
    if (outcome.added.length > 0) onAdded(await reportAdded(host, outcome.added, box, isEverythingAdded));
    return isEverythingAdded;
  }

  async function createAndAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = newBoxName.trim();
    if (!name || boxList.status !== "ready") return;
    setPendingTarget(NEW_BOX_TARGET);
    setRowError(null);
    const isCreatedAlready = createdBox?.name === name;
    const creation: CreateOutcome = isCreatedAlready ? { ok: true, box: createdBox } : await createBox(host, name);
    if (!creation.ok) {
      setPendingTarget(null);
      setRowError({ target: NEW_BOX_TARGET, text: creation.errorText });
      return;
    }
    setCreatedBox(creation.box);
    void refreshBoxList();
    const isEverythingAdded = await addTo(creation.box, NEW_BOX_TARGET);
    if (!isEverythingAdded) return;
    setCreatedBox(null);
    setNewBoxName("");
  }

  return (
    <div className="gn-add" ref={wrapperRef}>
      <button
        ref={triggerRef}
        type="button"
        className="plate"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={isOpen ? popoverId : undefined}
        disabled={selection.length === 0}
        onClick={() => (isOpen ? close() : void open())}
      >
        Add to box
        <Icon name="box" />
      </button>
      {isOpen && (
        <div
          ref={popoverRef}
          id={popoverId}
          className="gn-pop"
          role="dialog"
          aria-label={`Add ${selection.length} to a box`}
          tabIndex={-1}
          onKeyDown={handlePopoverKeyDown}
        >
          <div className="gn-pop-head">
            <p className="kick">Add {selection.length} to a box</p>
            <SelectionStack images={selection} />
          </div>
          <BoxRows
            boxList={boxList}
            selectionSize={selection.length}
            pendingTarget={pendingTarget}
            rowError={rowError}
            onPick={(box) => void addTo(box)}
          />
          {boxList.status === "ready" && (
            <NewBoxRow
              boxesView={boxList.boxesView}
              selectionSize={selection.length}
              name={newBoxName}
              isBusy={isBusy}
              isPending={pendingTarget === NEW_BOX_TARGET}
              errorText={rowError?.target === NEW_BOX_TARGET ? rowError.text : null}
              onNameChange={setNewBoxName}
              onSubmit={(event) => void createAndAdd(event)}
            />
          )}
        </div>
      )}
    </div>
  );
}

type BoxRowsProps = {
  boxList: BoxList;
  selectionSize: number;
  pendingTarget: string | null;
  rowError: RowError | null;
  onPick: (box: BoxTarget) => void;
};

function BoxRows({ boxList, selectionSize, pendingTarget, rowError, onPick }: BoxRowsProps) {
  if (boxList.status === "loading") {
    return (
      <p className="gn-pop-state">
        <Wait size={ROW_WAIT_SIZE_PX} label="Loading boxes" />
      </p>
    );
  }
  if (boxList.status === "failed") {
    return (
      <div className="gn-pop-state">
        <Correction>{boxList.errorText}</Correction>
      </div>
    );
  }
  const { boxes, limits } = boxList.boxesView;
  if (boxes.length === 0) return <p className="gn-pop-state m mut">No boxes yet. Name one below.</p>;
  return (
    <ul className="gn-boxes">
      {boxes.map((box) => {
        const imagesLeft = imagesLeftIn(box, limits);
        const hasRoom = selectionSize <= imagesLeft;
        const isOutOfSpace = isNearlyFull(box.total_bytes, limits.max_box_bytes);
        const isPending = pendingTarget === box.slug;
        const roomLabel = isOutOfSpace ? spaceText(box.total_bytes) : roomText(imagesLeft, hasRoom);
        return (
          <li key={box.slug}>
            <button
              type="button"
              className="gn-box"
              disabled={!hasRoom || isOutOfSpace || pendingTarget !== null}
              aria-busy={isPending || undefined}
              onClick={() => onPick(box)}
            >
              <span className="cv-name ell">{box.name}</span>
              <span className="m gn-room">
                {isPending ? <Wait size={ROW_WAIT_SIZE_PX} label="Adding" /> : roomLabel}
              </span>
            </button>
            {rowError?.target === box.slug && (
              <div className="gn-row-err">
                <Correction>{rowError.text}</Correction>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

type NewBoxRowProps = {
  boxesView: BoxesViewData;
  selectionSize: number;
  name: string;
  isBusy: boolean;
  isPending: boolean;
  errorText: string | null;
  onNameChange: (name: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
};

function NewBoxRow({ boxesView, selectionSize, name, isBusy, isPending, errorText, onNameChange, onSubmit }: NewBoxRowProps) {
  const inputId = useId();
  const { boxes, limits } = boxesView;
  const hasBoxLeft = boxes.length < limits.max_boxes;
  const fitsInNewBox = selectionSize <= limits.max_assets;
  const canCreate = hasBoxLeft && fitsInNewBox && name.trim().length > 0 && !isBusy;
  return (
    <form className="gn-new" onSubmit={onSubmit}>
      <label className="kick" htmlFor={inputId}>
        New box
      </label>
      <div className="gn-new-row">
        <input
          id={inputId}
          className="gn-input"
          value={name}
          placeholder={hasBoxLeft ? "Name" : `All ${limits.max_boxes} boxes in use`}
          disabled={!hasBoxLeft || isBusy}
          autoComplete="off"
          onChange={(event) => onNameChange(event.target.value)}
        />
        <button type="submit" className="plate sm" disabled={!canCreate} aria-busy={isPending || undefined}>
          Create
        </button>
      </div>
      {errorText && (
        <div className="gn-row-err">
          <Correction>{errorText}</Correction>
        </div>
      )}
    </form>
  );
}

function roomText(imagesLeft: number, hasRoom: boolean): string {
  if (imagesLeft === 0) return "full";
  return hasRoom ? `room for ${imagesLeft}` : `only ${imagesLeft} left`;
}

function spaceText(usedBytes: number): string {
  return `nearly full, ${formatMegabytes(usedBytes)}`;
}

async function listBoxes(host: CeniniHost): Promise<BoxList> {
  try {
    return { status: "ready", boxesView: await host.callCenini("box", { action: "list" }, "boxes") };
  } catch (error) {
    return { status: "failed", errorText: failureText(error) };
  }
}

async function createBox(host: CeniniHost, name: string): Promise<CreateOutcome> {
  try {
    const receipt = await host.callCenini("box", { action: "create", name }, "receipt");
    return { ok: true, box: { slug: receipt.slug, name } };
  } catch (error) {
    return { ok: false, errorText: failureText(error) };
  }
}

/** One call takes the whole selection, so its time does not grow with each generation picked. */
export async function addSelection(
  host: Pick<CeniniHost, "callCenini">,
  boxSlug: string,
  selection: SelectedImage[],
): Promise<AddOutcome> {
  try {
    const receipt = await host.callCenini("box", { action: "add", box: boxSlug, images: selection.map(refOf) }, "receipt");
    const added = selection.filter((image) => !receipt.not_added.includes(refOf(image)));
    const isEverythingAdded = added.length === selection.length;
    return { added, errorText: isEverythingAdded ? null : receipt.summary };
  } catch (error) {
    return { added: [], errorText: failureText(error) };
  }
}

function refOf(image: SelectedImage): string {
  return generationRef(image.generationId, image.index);
}

async function reportAdded(
  host: CeniniHost,
  added: SelectedImage[],
  box: BoxTarget,
  isEverythingAdded: boolean,
): Promise<AddedImages> {
  const summary = `Added ${added.length} to ${box.name}`;
  const imageRefs = added.map((image) => `image ${image.cardName} (${image.generationId}#${image.index})`).join(", ");
  try {
    await host.tellAgent(`The user added ${imageRefs} to box '${box.slug}'.`);
    return { images: added, summary, isEverythingAdded };
  } catch {
    return { images: added, summary: `${summary}. ${AGENT_NOT_TOLD_TEXT}`, isEverythingAdded };
  }
}

export type SelectionStackParts = { shownImages: readonly SelectedImage[]; hiddenCount: number; label: string };

/** The images the add takes, overlapped; past the limit a count stands for the rest. */
export function selectionStackOf(images: readonly SelectedImage[]): SelectionStackParts {
  const shownImages = images.slice(0, STACK_THUMB_LIMIT);
  return {
    shownImages,
    hiddenCount: images.length - shownImages.length,
    label: `Images: ${images.map((image) => image.cardName).join(", ")}`,
  };
}

function SelectionStack({ images }: { images: readonly SelectedImage[] }) {
  const { shownImages, hiddenCount, label } = selectionStackOf(images);
  return (
    <span className="gn-stack" role="img" aria-label={label}>
      {shownImages.map((image) => (
        <span key={image.key} className="gn-stack-item" title={image.cardName}>
          <Thumb url={image.thumbUrl} />
        </span>
      ))}
      {hiddenCount > 0 && <span className="gn-stack-more num">+{hiddenCount}</span>}
    </span>
  );
}
