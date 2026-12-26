import "./library.css";

import { useState } from "react";

import { failureText, useHost } from "../host";
import { Board, CrumbHead, Foot, Ground, Head, Thumb, type Crumb } from "../kit/canvas";
import { countText } from "../kit/count-text";
import { Chip, Correction, Meter, Wait } from "../kit/marks";
import { BoxDetail, BoxUsage } from "./box-detail";
import { formatMegabytes, imagesLeftIn, isBoxNearlyFull } from "./box-limits";
import { StyleDetail, styleDefaults } from "./style-detail";
import type {
  BoxCover,
  BoxesViewData,
  BoxSummary,
  BoxViewData,
  StylesViewData,
  StyleSummary,
  StyleViewData,
} from "./types";

const COVERS_PER_BOARD = 4;
const REFERENCE_THUMBS_PER_BOARD = 3;
const BOX_BOARD = { width: 118, height: 140 };
const NEW_BOX_BOARD_WIDTH = 80;
const STYLE_BOARD = { width: 132, height: 140 };

type ListPage<List> = { kind: "list"; list: List };

type DetailPage<List, Detail> = {
  kind: "detail";
  slug: string;
  behind: List | null;
  detail: Detail | null;
  failure: string | null;
  leaving: boolean;
};

type LibraryPage<List, Detail> = ListPage<List> | DetailPage<List, Detail>;

type LibrarySource<List, Detail> = {
  loadList: () => Promise<List>;
  loadDetail: (slug: string) => Promise<Detail>;
  listWithDetail?: (list: List, detail: Detail) => List;
};

function useLibraryNavigator<List, Detail>(firstPage: LibraryPage<List, Detail>, source: LibrarySource<List, Detail>) {
  const [page, setPage] = useState(firstPage);

  async function open(slug: string, behind: List) {
    setPage(detailPage(slug, behind, null));
    try {
      const detail = await source.loadDetail(slug);
      setPage((current) => (isDetailOf(current, slug) ? { ...current, detail } : current));
    } catch (error) {
      setPage((current) => (isDetailOf(current, slug) ? { ...current, failure: failureText(error) } : current));
    }
  }

  async function back() {
    if (page.kind !== "detail") return;
    if (page.behind) {
      setPage({ kind: "list", list: page.behind });
      return;
    }
    setPage({ ...page, leaving: true, failure: null });
    try {
      const list = await source.loadList();
      setPage((current) => (current.kind === "detail" ? { kind: "list", list } : current));
    } catch (error) {
      setPage((current) =>
        current.kind === "detail" ? { ...current, leaving: false, failure: failureText(error) } : current,
      );
    }
  }

  function changeDetail(slug: string, detail: Detail) {
    const { listWithDetail } = source;
    setPage((current) => {
      if (!isDetailOf(current, slug)) return current;
      const behind = current.behind && listWithDetail ? listWithDetail(current.behind, detail) : current.behind;
      return { ...current, detail, behind };
    });
  }

  return {
    page,
    open: (slug: string, behind: List) => void open(slug, behind),
    back: () => void back(),
    changeDetail,
  };
}

function detailPage<List, Detail>(slug: string, behind: List | null, detail: Detail | null): DetailPage<List, Detail> {
  return { kind: "detail", slug, behind, detail, failure: null, leaving: false };
}

function isDetailOf<List, Detail>(page: LibraryPage<List, Detail>, slug: string): page is DetailPage<List, Detail> {
  return page.kind === "detail" && page.slug === slug;
}

function crumbFor<List, Detail>(label: string, page: DetailPage<List, Detail>, onBack: () => void): Crumb {
  return { label, onBack, busy: page.leaving };
}

export function BoxesView({ initial }: { initial: BoxesViewData }) {
  return <BoxLibrary firstPage={{ kind: "list", list: initial }} firstSlug={slugToSelect(initial)} />;
}

export function BoxView({ initial }: { initial: BoxViewData }) {
  return <BoxLibrary firstPage={detailPage(initial.box.slug, null, initial)} firstSlug={initial.box.slug} />;
}

type BoxLibraryProps = { firstPage: LibraryPage<BoxesViewData, BoxViewData>; firstSlug: string | null };

function BoxLibrary({ firstPage, firstSlug }: BoxLibraryProps) {
  const host = useHost();
  const [selectedSlug, setSelectedSlug] = useState(firstSlug);
  const library = useLibraryNavigator(firstPage, {
    loadList: () => host.callCenini("box", { action: "list" }, "boxes"),
    loadDetail: (slug) => host.callCenini("box", { action: "get", box: slug }, "box"),
    listWithDetail: withBox,
  });
  const { page } = library;

  function openBox(slug: string, list: BoxesViewData) {
    setSelectedSlug(slug);
    library.open(slug, list);
  }

  if (page.kind === "list") {
    return <BoxList list={page.list} selectedSlug={selectedSlug} onOpen={openBox} />;
  }
  const crumb = crumbFor("All boxes", page, library.back);
  if (!page.detail) {
    const knownName = page.behind?.boxes.find((box) => box.slug === page.slug)?.name;
    return <PendingDetail kick="box · get" crumb={crumb} title={knownName ?? page.slug} failure={page.failure} />;
  }
  return (
    <>
      <BoxDetail detail={page.detail} crumb={crumb} onChange={(detail) => library.changeDetail(page.slug, detail)} />
      <BackFailure failure={page.failure} />
    </>
  );
}

function slugToSelect(list: BoxesViewData): string | null {
  const boxNeedingYou = list.boxes.find((box) => isBoxNearlyFull(box, list.limits));
  return (boxNeedingYou ?? list.boxes[0])?.slug ?? null;
}

function withBox(list: BoxesViewData, detail: BoxViewData): BoxesViewData {
  return { ...list, boxes: list.boxes.map((box) => (box.slug === detail.box.slug ? detail.box : box)) };
}

type BoxListProps = {
  list: BoxesViewData;
  selectedSlug: string | null;
  onOpen: (slug: string, list: BoxesViewData) => void;
};

function BoxList({ list, selectedSlug, onOpen }: BoxListProps) {
  const { boxes, limits } = list;
  const selectedBox = boxes.find((box) => box.slug === selectedSlug) ?? null;
  const boxesLeft = Math.max(0, limits.max_boxes - boxes.length);
  return (
    <article className="lib" aria-label="Boxes">
      <Head
        kick="box · list"
        title={`${boxes.length} of ${limits.max_boxes} boxes`}
        right={`${limits.max_assets} images · ${formatMegabytes(limits.max_box_bytes)} a box`}
      />
      <Ground label="Your boxes">
        {boxes.map((box) => {
          const isSelected = box.slug === selectedSlug;
          return (
            <Board
              key={box.slug}
              name={box.slug}
              width={BOX_BOARD.width}
              height={BOX_BOARD.height}
              label={box.name}
              pad
              selected={isSelected}
              needsYou={isBoxNearlyFull(box, limits) ? "Nearly full" : undefined}
              showDrawnSize={isSelected}
              onOpen={() => onOpen(box.slug, list)}
            >
              <BoxBoardContent box={box} list={list} />
            </Board>
          );
        })}
        {boxesLeft > 0 && (
          <Board name="new box" width={NEW_BOX_BOARD_WIDTH} height={BOX_BOARD.height} ground="slot" center>
            <span className="m mut">{boxesLeft} left</span>
          </Board>
        )}
      </Ground>
      <Foot left={boxListText(selectedBox, list)} />
    </article>
  );
}

function BoxBoardContent({ box, list }: { box: BoxSummary; list: BoxesViewData }) {
  return (
    <>
      <span className="cv-cov">
        <CoverGrid covers={box.covers} />
        {box.pending_count > 0 && (
          <span className="cv-idx">
            <Chip variant="hatch">{box.pending_count} indexing</Chip>
          </span>
        )}
      </span>
      <span className="cv-name ell">{box.name}</span>
      <Meter used={box.image_count} max={list.limits.max_assets} unit="images" />
      <span className="lib-count m">
        <BoxUsage box={box} limits={list.limits} />
      </span>
    </>
  );
}

function CoverGrid({ covers }: { covers: BoxCover[] }) {
  if (covers.length === 0) return <span className="pic slot lib-nocover" aria-hidden="true" />;
  return (
    <>
      {covers.slice(0, COVERS_PER_BOARD).map((cover, position) => (
        <Thumb key={position} url={cover.thumb_url} />
      ))}
    </>
  );
}

function boxListText(selectedBox: BoxSummary | null, list: BoxesViewData): string {
  if (list.boxes.length === 0) return "No boxes yet. Ask your agent to make one.";
  const room = selectedBox ? ` ${roomText(selectedBox, list)}.` : "";
  return `Click a box to see its images.${room}`;
}

function roomText(box: BoxSummary, list: BoxesViewData): string {
  const imagesLeft = imagesLeftIn(box, list.limits);
  return imagesLeft > 0 ? `${box.name} has room for ${imagesLeft} more` : `${box.name} is full`;
}

export function StylesView({ initial }: { initial: StylesViewData }) {
  return <StyleLibrary firstPage={{ kind: "list", list: initial }} firstSlug={initial.styles[0]?.slug ?? null} />;
}

export function StyleView({ initial }: { initial: StyleViewData }) {
  return (
    <StyleLibrary firstPage={detailPage(initial.style.slug, null, initial)} firstSlug={initial.style.slug} />
  );
}

type StyleLibraryProps = { firstPage: LibraryPage<StylesViewData, StyleViewData>; firstSlug: string | null };

function StyleLibrary({ firstPage, firstSlug }: StyleLibraryProps) {
  const host = useHost();
  const [selectedSlug, setSelectedSlug] = useState(firstSlug);
  const library = useLibraryNavigator(firstPage, {
    loadList: () => host.callCenini("style_card", { action: "list" }, "styles"),
    loadDetail: (slug) => host.callCenini("style_card", { action: "get", slug }, "style"),
    listWithDetail: withStyle,
  });
  const { page } = library;

  function openStyle(slug: string, list: StylesViewData) {
    setSelectedSlug(slug);
    library.open(slug, list);
  }

  if (page.kind === "list") {
    return (
      <StyleList list={page.list} selectedSlug={selectedSlug} onOpen={openStyle} />
    );
  }
  const crumb = crumbFor("All styles", page, library.back);
  if (!page.detail) {
    const knownName = page.behind?.styles.find((style) => style.slug === page.slug)?.name;
    return <PendingDetail kick="style" crumb={crumb} title={knownName ?? page.slug} failure={page.failure} />;
  }
  return (
    <>
      <StyleDetail detail={page.detail} crumb={crumb} onChange={(detail) => library.changeDetail(page.slug, detail)} />
      <BackFailure failure={page.failure} />
    </>
  );
}

function withStyle(list: StylesViewData, detail: StyleViewData): StylesViewData {
  return {
    ...list,
    styles: list.styles.map((style) => (style.slug === detail.style.slug ? detail.style : style)),
  };
}

type StyleListProps = {
  list: StylesViewData;
  selectedSlug: string | null;
  onOpen: (slug: string, list: StylesViewData) => void;
};

function StyleList({ list, selectedSlug, onOpen }: StyleListProps) {
  const { styles, max_references: maxReferences } = list;
  return (
    <article className="lib" aria-label="Styles">
      <Head
        kick="style · list"
        title={countText(styles.length, "style")}
        right={`up to ${maxReferences} references`}
      />
      <Ground label="Your styles">
        {styles.map((style) => {
          const isSelected = style.slug === selectedSlug;
          return (
            <Board
              key={style.slug}
              name={style.slug}
              width={STYLE_BOARD.width}
              height={STYLE_BOARD.height}
              label={style.name}
              pad
              selected={isSelected}
              showDrawnSize={isSelected}
              onOpen={() => onOpen(style.slug, list)}
            >
              <StyleBoardContent style={style} maxReferences={maxReferences} />
            </Board>
          );
        })}
        {styles.length === 0 && (
          <Board name="new style" width={STYLE_BOARD.width} height={STYLE_BOARD.height} ground="slot" center>
            <span className="m mut">No styles yet</span>
          </Board>
        )}
      </Ground>
      <Foot left={styles.length > 0 ? "Click a style to see its description and use it." : "Ask your agent to make a style"} />
    </article>
  );
}

function StyleBoardContent({ style, maxReferences }: { style: StyleSummary; maxReferences: number }) {
  const referenceCells = Array.from({ length: REFERENCE_THUMBS_PER_BOARD }, (_, position) => ({
    position,
    url: style.reference_thumbs[position] ?? null,
  }));
  return (
    <>
      <span className="cv-refs">
        {referenceCells.map(({ position, url }) => (
          <Thumb key={position} url={url} />
        ))}
      </span>
      <span className="cv-name ell">{style.name}</span>
      <span className="m mut ell">{styleDefaults(style)}</span>
      <span className="m">
        {style.reference_count} / {maxReferences} refs
      </span>
    </>
  );
}

type PendingDetailProps = { kick: string; crumb: Crumb; title: string; failure: string | null };

function PendingDetail({ kick, crumb, title, failure }: PendingDetailProps) {
  return (
    <article className="lib" aria-busy={failure === null}>
      <CrumbHead kick={kick} crumb={crumb} title={title} />
      <div className="cv-ground lib-pending">
        {failure ? <Correction>{failure}</Correction> : <Wait label={`Opening ${title}`} />}
      </div>
    </article>
  );
}

function BackFailure({ failure }: { failure: string | null }) {
  if (!failure) return null;
  return (
    <div className="lib-note">
      <Correction>{failure}</Correction>
    </div>
  );
}
