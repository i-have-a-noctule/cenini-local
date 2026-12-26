import "./generations.css";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { useHost } from "../host";
import { Board, Foot, Ground, Thumb } from "../kit/canvas";
import { countText } from "../kit/count-text";
import { Chip, Correction, Live, Wait } from "../kit/marks";
import { Icon, Plate } from "../kit/plate";
import { AddToBox, type AddedImages, type SelectedImage } from "./add-to-box";
import { EmptyGenerationDetail, GenerationDetail, OPEN_FAILED_TEXT } from "./generation-detail";
import { SaveStyle } from "./save-style";
import type { CardCapabilities, GenerationEntry, GenerationImage, GenerationsViewData } from "./types";
import { useBatchHandoff } from "./use-batch-handoff";
import { imageLetter } from "./image-names";
import type { PlannedImage } from "./planned-images";
import { isRunning, useGenerationFeed } from "./use-generation-feed";

const BOARD_HEIGHT_PX = 124;
const SHORT_ID_LENGTH = 6;
const WAIT_SIZE_PX = 24;
const ASPECT_RATIO_PATTERN = /^(\d+):(\d+)$/;
const DISPLAY_FAILED_TEXT = "The chat could not change the view.";
const SELECT_HINT_TEXT = "Press + on images to select several";

type ImageKey = `${string}:${number}`;

type ImageBoard = {
  key: ImageKey;
  name: string;
  width: number;
  entry: GenerationEntry;
  image: GenerationImage | null;
};

type SelectableBoard = ImageBoard & { entry: { generation_id: string }; image: GenerationImage };

type Sections = { own: ImageBoard[]; ownEntries: GenerationEntry[]; earlier: ImageBoard[] };

export type PlaceholderSlot = { key: string; name: string; width: number };

const NO_JOB_IDS: readonly string[] = [];
/** Until a poll succeeds, the feed may hold an old local copy, which must not count as seeing the batch run. */
const NO_ENTRIES: readonly GenerationEntry[] = [];
/** A card replayed from before the server sent capabilities is a hosted card. */
const HOSTED_CAPABILITIES: CardCapabilities = { boxes: true, styles: true, save: true };

type GenerationsViewProps = { initial: GenerationsViewData; planned: readonly PlannedImage[] };

export function GenerationsView({ initial, planned }: GenerationsViewProps) {
  const host = useHost();
  const capabilities = initial.capabilities ?? HOSTED_CAPABILITIES;
  const ownJobIds = useMemo(() => ownJobIdsOf(initial), [initial]);
  const firstSequence = firstSequenceOf(initial);
  const feed = useGenerationFeed(initial, ownJobIds);
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<ImageKey>>(new Set());
  const hasAutoSelected = useRef(false);
  const [focusKey, setFocusKey] = useState<ImageKey | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const footStatus = useRef<HTMLSpanElement | null>(null);
  const [arrivingJobIds, setArrivingJobIds] = useState<ReadonlySet<string>>(new Set());

  const sections = useMemo(() => sectionsOf(feed.entries, ownJobIds), [feed.entries, ownJobIds]);
  const polledOwnEntries = feed.hasPolled ? sections.ownEntries : NO_ENTRIES;
  useBatchHandoff("batch_id" in initial ? initial.batch_id : null, ownJobIds, firstSequence, polledOwnEntries, initial.tool_prefix, capabilities);
  const boards = [...sections.own, ...sections.earlier];
  const placeholderSlots = feed.hasPolled ? [] : placeholderSlotsOf(ownJobIds, sections.ownEntries, firstSequence, planned);
  const isGroundEmpty = boards.length === 0 && placeholderSlots.length === 0;
  const selectableBoards = boards.filter(isSelectable);
  const hasUnlistedOwnJobs = sections.ownEntries.length < ownJobIds.length;
  const soleKey = hasUnlistedOwnJobs ? null : soleSelectableKey(boards);
  const selectedBoards = selectableBoards.filter((board) => selectedKeys.has(board.key));
  const shown = selectableBoards.find((board) => board.key === focusKey) ?? null;
  const boxSelection = boxSelectionOf(selectedBoards, shown).map(selectedImageOf);
  const selectedNames = selectedBoards.map((board) => board.name);
  const focused = boards.find((board) => board.key === focusKey) ?? selectableBoards[0] ?? boards[0] ?? null;
  const runningCount = sections.ownEntries.filter(isRunning).length;
  const imageCount = sections.own.filter(isSelectable).length;
  const earlierImageCount = sections.earlier.filter(isSelectable).length;
  const isLive = runningCount > 0 && !feed.isStalled;
  const callInfo = (
    <CallInfo
      imageCount={imageCount}
      runningCount={runningCount}
      isLive={isLive}
      fullscreen={host.canFullscreen && <FullscreenToggle isFullscreen={host.isFullscreen} onToggle={() => void toggleFullscreen()} />}
    />
  );
  const boardState = {
    selectedKeys,
    focusedKey: focused?.key ?? null,
    shownKey: focusKey,
    arrivingJobIds,
    isLive,
    onShow: show,
    onToggle: toggle,
    onOpenOriginal: openOriginal,
  };

  // A card's only finished image is its only choice, so it starts selected once; Clear stays cleared.
  useEffect(() => {
    if (soleKey === null || hasAutoSelected.current) return;
    hasAutoSelected.current = true;
    setSelectedKeys(new Set([soleKey]));
  }, [soleKey]);

  // A picture plays its arrival only if this card saw it running, not when a finished card is replayed.
  useEffect(() => {
    if (!feed.hasPolled) return;
    setArrivingJobIds((current) => withRunningJobIds(current, feed.entries));
  }, [feed.entries, feed.hasPolled]);

  function show(key: ImageKey) {
    setFocusKey(key);
    setNotice(null);
  }

  function toggle(key: ImageKey) {
    setNotice(null);
    setSelectedKeys((current) => toggled(current, key));
  }

  function clearSelection() {
    setSelectedKeys(new Set());
  }

  async function openOriginal(url: string) {
    try {
      await host.openLink(url);
    } catch {
      setNotice(OPEN_FAILED_TEXT);
    }
  }

  async function toggleFullscreen() {
    try {
      await host.toggleFullscreen();
    } catch {
      setNotice(DISPLAY_FAILED_TEXT);
    }
  }

  function handleAdded(added: AddedImages) {
    const addedKeys = new Set(added.images.map((image) => image.key));
    setSelectedKeys((current) => new Set([...current].filter((key) => !addedKeys.has(key))));
    setNotice(added.summary);
    if (added.isEverythingAdded) footStatus.current?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape" || selectedKeys.size === 0) return;
    setSelectedKeys(new Set());
  }

  return (
    <article className={selectedKeys.size > 0 ? "gn gn-picking" : "gn"} aria-label="Images of this call" onKeyDown={handleKeyDown}>
      <p className="sr" aria-live="polite">
        {runningCount > 0 ? `${runningCount} running` : `${countText(imageCount, "image")} ready`}
      </p>
      <Ground label="Images of this call, then earlier images">
        {isGroundEmpty && <EmptyGround isLoading={feed.isLoading} />}
        <GenerationBoards boards={sections.own} {...boardState} />
        <PlaceholderBoards slots={placeholderSlots} />
        {sections.earlier.length > 0 && <EarlierSeparator imageCount={earlierImageCount} />}
        <GenerationBoards boards={sections.earlier} {...boardState} />
      </Ground>
      {feed.errorText && (
        <div className="gn-feed-err">
          <Correction>
            <span>{feed.errorText}</span>
            {feed.isStalled && (
              <Plate variant="quiet" onClick={feed.retry}>
                Retry
              </Plate>
            )}
          </Correction>
        </div>
      )}
      {focused ? (
        <GenerationDetail entry={focused.entry} image={focused.image} imageName={focused.name} aside={callInfo} />
      ) : (
        <EmptyGenerationDetail aside={callInfo} />
      )}
      <Foot
        left={notice ?? <SelectionSummary names={selectedNames} onClear={clearSelection} />}
        statusRef={footStatus}
      >
        {capabilities.styles && (
          <SaveStyle source={focused && { entry: focused.entry, image: focused.image, imageName: focused.name }} />
        )}
        {capabilities.boxes && <AddToBox selection={boxSelection} onAdded={handleAdded} />}
      </Foot>
    </article>
  );
}

type CallInfoProps = { imageCount: number; runningCount: number; isLive: boolean; fullscreen: ReactNode };

/** The count of the call and the running state, at the right end of the tab row. */
function CallInfo({ imageCount, runningCount, isLive, fullscreen }: CallInfoProps) {
  return (
    <>
      <Chip>{countText(imageCount, "image")}</Chip>
      {runningCount > 0 && (
        <span className={isLive ? "chip gn-running" : "chip"}>
          {isLive ? <Live label={`${runningCount} running`} /> : `${runningCount} running, not updating`}
        </span>
      )}
      {fullscreen}
    </>
  );
}

function FullscreenToggle({ isFullscreen, onToggle }: { isFullscreen: boolean; onToggle: () => void }) {
  if (isFullscreen) {
    return (
      <Plate variant="outline" size="sm" icon="reduce" onClick={onToggle}>
        Exit full view
      </Plate>
    );
  }
  return (
    <Plate variant="icon" icon="expand" onClick={onToggle}>
      Open in full view
    </Plate>
  );
}

type BoardState = {
  selectedKeys: ReadonlySet<ImageKey>;
  focusedKey: ImageKey | null;
  shownKey: ImageKey | null;
  arrivingJobIds: ReadonlySet<string>;
  isLive: boolean;
  onShow: (key: ImageKey) => void;
  onToggle: (key: ImageKey) => void;
  onOpenOriginal: (url: string) => Promise<void>;
};

function GenerationBoards({ boards, selectedKeys, focusedKey, shownKey, arrivingJobIds, isLive, onShow, onToggle, onOpenOriginal }: BoardState & { boards: ImageBoard[] }) {
  return boards.map((board) => (
    <GenerationBoard
      key={board.key}
      board={board}
      isSelected={selectedKeys.has(board.key)}
      isFocused={board.key === focusedKey}
      isShown={board.key === shownKey}
      isArriving={arrivingJobIds.has(board.entry.job_id)}
      isLive={isLive}
      onShow={onShow}
      onToggle={onToggle}
      onOpenOriginal={onOpenOriginal}
    />
  ));
}

function EarlierSeparator({ imageCount }: { imageCount: number }) {
  return (
    <div className="gn-sep" role="separator" aria-orientation="vertical" aria-label={`Earlier in this conversation: ${countText(imageCount, "image")}`}>
      <span className="gn-sep-label" aria-hidden="true">
        earlier · {imageCount}
      </span>
    </div>
  );
}

type GenerationBoardProps = {
  board: ImageBoard;
  isSelected: boolean;
  isFocused: boolean;
  isShown: boolean;
  isArriving: boolean;
  isLive: boolean;
  onShow: (key: ImageKey) => void;
  onToggle: (key: ImageKey) => void;
  onOpenOriginal: (url: string) => Promise<void>;
};

function GenerationBoard({ board, isSelected, isFocused, isShown, isArriving, isLive, onShow, onToggle, onOpenOriginal }: GenerationBoardProps) {
  const { entry, image } = board;
  if (entry.state === "running") {
    return (
      <Board width={board.width} height={BOARD_HEIGHT_PX} center label={`Image ${board.name}: generating`} className={isLive ? "gn-run" : "gn-run gn-stalled"}>
        <RunningMarks isLive={isLive} />
        <ImageLetter name={board.name} />
      </Board>
    );
  }
  if (entry.state === "failed" || !image) {
    return (
      <Board width={board.width} height={BOARD_HEIGHT_PX} ground="dither" center label={`Image ${board.name} failed${entry.error ? `: ${entry.error}` : ""}`}>
        <Chip variant="failed">failed</Chip>
        {entry.error && <span className="sr">{entry.error}</span>}
        <ImageLetter name={board.name} />
      </Board>
    );
  }
  return (
    <Board
      width={board.width}
      height={BOARD_HEIGHT_PX}
      label={`Image ${board.name}: ${entry.scene}`}
      selected={isShown}
      showDrawnSize={isFocused}
      sizeLabel={imageSizeText(image)}
      onSelect={() => onShow(board.key)}
      corner={<SelectMark imageName={board.name} isSelected={isSelected} onToggle={() => onToggle(board.key)} />}
      overlay={image.url && <OpenOriginal url={image.url} imageName={board.name} onOpen={onOpenOriginal} />}
      className={isArriving ? "gn-arrive" : undefined}
    >
      <Thumb url={image.thumb_url} />
      <ImageLetter name={board.name} />
      {image.saved && (
        <span className="gn-saved">
          <Chip variant="over">saved</Chip>
        </span>
      )}
    </Board>
  );
}

type SelectMarkProps = { imageName: string; isSelected: boolean; onToggle: () => void };

/** Selecting several images takes this mark; a click on the image only shows it. */
function SelectMark({ imageName, isSelected, onToggle }: SelectMarkProps) {
  return (
    <button type="button" className="gn-mark" aria-pressed={isSelected} title={isSelected ? "Selected" : "Select"} onClick={onToggle}>
      <span className="gn-mark-dot">
        <Icon name={isSelected ? "check" : "plus"} />
      </span>
      <span className="sr">Select image {imageName}</span>
    </button>
  );
}

type OpenOriginalProps = { url: string; imageName: string; onOpen: (url: string) => Promise<void> };

function OpenOriginal({ url, imageName, onOpen }: OpenOriginalProps) {
  return (
    <button type="button" className="gn-thumb-act" title="Open original" onClick={() => void onOpen(url)}>
      <Icon name="open" />
      <span className="sr">Open original of image {imageName}</span>
    </button>
  );
}

function ImageLetter({ name }: { name: string }) {
  return (
    <span className="gn-letter" aria-hidden="true">
      {name}
    </span>
  );
}

/** Dots ripple out from the Cenini loading mark while the image runs; both stand still once the feed stops updating. */
function RunningMarks({ isLive }: { isLive: boolean }) {
  return (
    <>
      <span className="gn-ripple" aria-hidden="true" />
      <Wait size={WAIT_SIZE_PX} label="Generating" />
      {!isLive && <span className="chip gn-stall">not updating</span>}
    </>
  );
}

/** The card at its final height before the generate_image result arrives; it renders outside the host, so it reads no host state. */
export function GenerationsSkeleton({ planned }: { planned: readonly PlannedImage[] }) {
  const slotCount = Math.max(planned.length, 1);
  const slots = Array.from({ length: slotCount }, (_, position) => placeholderSlotOf(`planned-${position}`, position, position, planned));
  return (
    <article className="gn" aria-label="Images of this call" aria-busy="true">
      <Ground label="Images of this call, then earlier images">
        <PlaceholderBoards slots={slots} />
      </Ground>
      <EmptyGenerationDetail aside={<Chip>{countText(0, "image")}</Chip>} />
      <Foot left={SELECT_HINT_TEXT} />
    </article>
  );
}

function PlaceholderBoards({ slots }: { slots: readonly PlaceholderSlot[] }) {
  return slots.map((slot) => (
    <Board key={slot.key} width={slot.width} height={BOARD_HEIGHT_PX} center label={`Image ${slot.name}: loading`}>
      <Wait size={WAIT_SIZE_PX} label="Loading" />
      <ImageLetter name={slot.name} />
    </Board>
  ));
}

/** One slot per job of the call that the feed has not listed yet, sized from the planned image at the same position. */
export function placeholderSlotsOf(
  ownJobIds: readonly string[],
  ownEntries: readonly GenerationEntry[],
  firstSequence: number,
  planned: readonly PlannedImage[],
): PlaceholderSlot[] {
  const listedJobIds = new Set(ownEntries.map((entry) => entry.job_id));
  return ownJobIds.flatMap((jobId, position) =>
    listedJobIds.has(jobId) ? [] : [placeholderSlotOf(jobId, position, firstSequence + position, planned)],
  );
}

function placeholderSlotOf(key: string, position: number, sequence: number, planned: readonly PlannedImage[]): PlaceholderSlot {
  return { key, name: imageLetter(sequence), width: widthForAspectRatio(planned[position]?.aspectRatio) };
}

function EmptyGround({ isLoading }: { isLoading: boolean }) {
  if (isLoading) {
    return (
      <div className="gn-empty">
        <Wait label="Loading images" />
      </div>
    );
  }
  return <p className="gn-empty fallback">No images in this conversation yet.</p>;
}

function ownJobIdsOf(initial: GenerationsViewData): readonly string[] {
  return "job_ids" in initial ? initial.job_ids : NO_JOB_IDS;
}

/** A card replayed from before the server numbered jobs has no first_sequence, so its call starts at A. */
function firstSequenceOf(initial: GenerationsViewData): number {
  return "first_sequence" in initial ? initial.first_sequence : 0;
}

export function sectionsOf(entries: readonly GenerationEntry[], ownJobIds: readonly string[]): Sections {
  const sections = unnamedSectionsOf(entries, ownJobIds);
  const ownItemCount = ownJobIds.length > 0 ? ownJobIds.length : sections.ownEntries.length;
  const own = sections.own.map((board) => {
    const position = ownJobIds.length > 0 ? ownJobIds.indexOf(board.entry.job_id) : sections.ownEntries.indexOf(board.entry);
    return named(board, board.entry.sequence ?? position);
  });
  const earlierEntries = [...new Set(sections.earlier.map((board) => board.entry))];
  const earlier = sections.earlier.map((board) => named(board, board.entry.sequence ?? ownItemCount + earlierEntries.indexOf(board.entry)));
  return { ...sections, own, earlier };
}

/**
 * The letter follows the job's number in its session, so one image has one letter in every card.
 * An entry stored before sessions numbered jobs falls back to its position in the card.
 */
function named(board: ImageBoard, sequence: number): ImageBoard {
  const letter = imageLetter(sequence);
  const imageIndexInJob = board.entry.images.length > 1 ? board.image?.index : undefined;
  return { ...board, name: imageIndexInJob === undefined ? letter : `${letter}${imageIndexInJob + 1}` };
}

function unnamedSectionsOf(entries: readonly GenerationEntry[], ownJobIds: readonly string[]): Sections {
  const newestFirst = [...entries].sort((left, right) => right.created_at_ms - left.created_at_ms);
  if (ownJobIds.length === 0) return { own: newestFirst.flatMap(boardsOfEntry), ownEntries: newestFirst, earlier: [] };
  const ownEntries = ownJobIds.flatMap((jobId) => entries.filter((entry) => entry.job_id === jobId));
  if (ownEntries.length === 0) return { own: [], ownEntries, earlier: newestFirst.flatMap(boardsOfEntry) };
  const callStartedAtMs = Math.min(...ownEntries.map((entry) => entry.created_at_ms));
  const earlierEntries = newestFirst.filter((entry) => entry.created_at_ms < callStartedAtMs && !ownJobIds.includes(entry.job_id));
  return {
    own: ownEntries.flatMap(boardsOfEntry),
    ownEntries,
    earlier: earlierEntries.flatMap(boardsOfEntry),
  };
}

function boardsOfEntry(entry: GenerationEntry): ImageBoard[] {
  const isFinishedWithImages = entry.state === "completed" && entry.images.length > 0;
  if (!isFinishedWithImages) {
    return [
      {
        key: imageKey(entry.job_id, 0),
        name: shortId(entry.job_id),
        width: widthForAspectRatio(entry.params.aspect_ratio),
        entry,
        image: null,
      },
    ];
  }
  return entry.images.map((image) => ({
    key: imageKey(entry.job_id, image.index),
    name: shortId(entry.generation_id ?? entry.job_id),
    width: boardWidth(image.width, image.height),
    entry,
    image,
  }));
}

function isSelectable(board: ImageBoard): board is SelectableBoard {
  return board.entry.state === "completed" && board.image !== null && board.entry.generation_id !== null;
}

function selectedImageOf(board: SelectableBoard): SelectedImage {
  return {
    key: board.key,
    cardName: board.name,
    generationId: board.entry.generation_id,
    index: board.image.index,
    thumbUrl: board.image.thumb_url,
  };
}

/** The key of a card's only image once it is finished; null while it runs or while the card offers a choice. */
export function soleSelectableKey(boards: readonly ImageBoard[]): ImageKey | null {
  const [onlyBoard, ...otherBoards] = boards;
  const isOnlyFinishedImage = onlyBoard !== undefined && otherBoards.length === 0 && isSelectable(onlyBoard);
  return isOnlyFinishedImage ? onlyBoard.key : null;
}

/** The job ids seen running so far; the same set when nothing new runs, so the card does not render again. */
export function withRunningJobIds(seen: ReadonlySet<string>, entries: readonly GenerationEntry[]): ReadonlySet<string> {
  const runningJobIds = entries.filter(isRunning).map((entry) => entry.job_id);
  if (runningJobIds.every((jobId) => seen.has(jobId))) return seen;
  return new Set([...seen, ...runningJobIds]);
}

/** Add to box takes the selected images, or the image on show when none is selected. */
export function boxSelectionOf<Item>(selected: readonly Item[], shown: Item | null): Item[] {
  if (selected.length > 0) return [...selected];
  return shown ? [shown] : [];
}

function toggled(keys: ReadonlySet<ImageKey>, key: ImageKey): ReadonlySet<ImageKey> {
  const nextKeys = new Set(keys);
  if (nextKeys.has(key)) nextKeys.delete(key);
  else nextKeys.add(key);
  return nextKeys;
}

function imageKey(jobId: string, index: number): ImageKey {
  return `${jobId}:${index}`;
}

function shortId(id: string): string {
  return id.slice(-SHORT_ID_LENGTH);
}

function boardWidth(width: number | null, height: number | null): number {
  if (!width || !height) return BOARD_HEIGHT_PX;
  return Math.round((BOARD_HEIGHT_PX * width) / height);
}

function widthForAspectRatio(aspectRatio: GenerationEntry["params"][string] | undefined): number {
  const ratioMatch = typeof aspectRatio === "string" ? ASPECT_RATIO_PATTERN.exec(aspectRatio) : null;
  if (!ratioMatch) return BOARD_HEIGHT_PX;
  const [, ratioWidth, ratioHeight] = ratioMatch;
  return boardWidth(Number(ratioWidth), Number(ratioHeight));
}

function SelectionSummary({ names, onClear }: { names: string[]; onClear: () => void }) {
  if (names.length === 0) return SELECT_HINT_TEXT;
  return (
    <span className="gn-selected">
      <span className="gn-count num">{names.length}</span>
      <span className="gn-selected-text">
        {countText(names.length, "image")} selected: <strong>{names.join(", ")}</strong>
      </span>
      <button type="button" className="gn-clear" onClick={onClear}>
        Clear
      </button>
    </span>
  );
}

function imageSizeText(image: GenerationImage): string | undefined {
  if (!image.width || !image.height) return undefined;
  return `${image.width} × ${image.height}`;
}
