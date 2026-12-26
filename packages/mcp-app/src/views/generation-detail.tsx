import { useState, type ReactNode } from "react";

import { useHost } from "../host";
import { copyNoteOf, CopyIcon, useCopy } from "../kit/copy-plate";
import { Chip } from "../kit/marks";
import { Plate } from "../kit/plate";
import { Tabs } from "../kit/tabs";
import { VendorMark } from "../kit/vendor";
import type { GenerationEntry, GenerationImage } from "./types";

export const OPEN_FAILED_TEXT = "The chat could not open the original image.";

const SECONDS_DECIMALS = 1;
const TIME_FORMAT: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", second: "2-digit" };

type DetailTab = "scene" | "description" | "advanced";

type GenerationDetailProps = { entry: GenerationEntry; image: GenerationImage | null; imageName: string };

/** `aside` sits at the right end of the tab row; the generations card puts its count and full view there. */
export function GenerationDetail({ entry, image, imageName, aside }: GenerationDetailProps & { aside?: ReactNode }) {
  const [tab, setTab] = useState<DetailTab>("scene");
  return (
    <section className="gn-detail" aria-label="Image details">
      <Tabs
        label="Image details"
        selected={tab}
        onChange={setTab}
        aside={aside}
        tabs={[
          { id: "scene", label: <DotLabel kind="scene">Scene</DotLabel>, panel: <ScenePanel entry={entry} imageName={imageName} /> },
          { id: "description", label: <DotLabel kind="description">Description</DotLabel>, panel: <DescriptionPanel entry={entry} /> },
          { id: "advanced", label: "Advanced", panel: <AdvancedPanel entry={entry} image={image} imageName={imageName} /> },
        ]}
      />
    </section>
  );
}

/** The same tab row and panel height as GenerationDetail, for a card with no image to show yet. */
export function EmptyGenerationDetail({ aside }: { aside?: ReactNode }) {
  const [tab, setTab] = useState<DetailTab>("scene");
  return (
    <section className="gn-detail" aria-label="Image details">
      <Tabs
        label="Image details"
        selected={tab}
        onChange={setTab}
        aside={aside}
        tabs={[
          { id: "scene", label: <DotLabel kind="scene">Scene</DotLabel>, panel: <EmptyPanel label="Scene" /> },
          { id: "description", label: <DotLabel kind="description">Description</DotLabel>, panel: <EmptyPanel label="Description" /> },
          { id: "advanced", label: "Advanced", panel: <EmptyPanel label="Advanced details" /> },
        ]}
      />
    </section>
  );
}

function EmptyPanel({ label }: { label: string }) {
  return <div className="gn-panel" role="region" aria-label={label} />;
}

function DotLabel({ kind, children }: { kind: "scene" | "description"; children: string }) {
  return (
    <span className="gn-tab-label">
      <span className={`gn-dot ${kind}`} aria-hidden="true" />
      {children}
    </span>
  );
}

function ScenePanel({ entry, imageName }: { entry: GenerationEntry; imageName: string }) {
  return (
    <div className="gn-panel" tabIndex={0} role="region" aria-label="Scene">
      <p className="said-sm">
        “{entry.scene}” <CopyIcon text={entry.scene} label="Copy scene" />
      </p>
      <p className="m mut">Scene of image {imageName}. Styles do not keep the scene.</p>
      {entry.error && <p className="err">{entry.error}</p>}
    </div>
  );
}

function DescriptionPanel({ entry }: { entry: GenerationEntry }) {
  if (!entry.description) {
    const reason = entry.style
      ? `The description of style ${entry.style.name} shows here once the image is ready.`
      : "This image was made without a description. Pass description or style to keep one.";
    return (
      <div className="gn-panel" tabIndex={0} role="region" aria-label="Description">
        <p className="m mut">{reason}</p>
      </div>
    );
  }
  const source = entry.style ? `Description of style ${entry.style.name}.` : "Description written for this image.";
  return (
    <div className="gn-panel" tabIndex={0} role="region" aria-label="Description">
      <p className="said-sm">
        “{entry.description}” <CopyIcon text={entry.description} label="Copy description" />
      </p>
      <p className="m mut">{source} Save style keeps it as a new style.</p>
    </div>
  );
}

function AdvancedPanel({ entry, image, imageName }: GenerationDetailProps) {
  const hasImageSize = image?.width != null && image.height != null;
  return (
    <div className="gn-panel" tabIndex={0} role="region" aria-label="Advanced details">
      {image?.url && <ImageUrlRow url={image.url} imageName={imageName} />}
      <dl className="gn-facts m">
        <Fact term="file" detail={image?.path} />
        <Fact term="provider" detail={entry.provider && <VendorMark vendor={entry.provider} />} />
        <Fact term="model" detail={entry.model} />
        <Fact term="generation" detail={entry.generation_id} />
        <Fact term="job" detail={entry.job_id} />
        {image && <Fact term="index" detail={String(image.index)} />}
        <Fact term="size" detail={hasImageSize ? `${image.width} × ${image.height}` : null} />
        <Fact term="format" detail={image?.media_type ?? null} />
        <Fact term="duration" detail={formatSeconds(entry.duration_seconds)} />
        <Fact term="time" detail={new Date(entry.created_at_ms).toLocaleTimeString([], TIME_FORMAT)} />
        {Object.entries(entry.params).map(([param, paramValue]) => (
          <Fact key={param} term={param} detail={paramValue === null ? null : String(paramValue)} />
        ))}
        {entry.downgrades.length > 0 && (
          <>
            <dt>downgrades</dt>
            <dd className="gn-chips">
              {entry.downgrades.map((downgrade) => (
                <Chip key={downgrade} variant="degraded">
                  {downgrade}
                </Chip>
              ))}
            </dd>
          </>
        )}
      </dl>
    </div>
  );
}

function ImageUrlRow({ url, imageName }: { url: string; imageName: string }) {
  const host = useHost();
  const [isRefused, setIsRefused] = useState(false);
  const { copyState, copy } = useCopy(url);
  const copyNote = copyNoteOf(copyState);

  async function openOriginal() {
    setIsRefused(false);
    await host.openLink(url).catch(() => setIsRefused(true));
  }

  return (
    <div className="gn-url">
      <p className="kick">Image URL</p>
      <div className="gn-url-row">
        <button type="button" className="gn-url-field m12" title={url} onClick={() => void openOriginal()}>
          <span className="ell">{shortUrl(url)}</span>
          <span className="sr">Open original of image {imageName}</span>
        </button>
        <Plate variant="icon" icon={copyState === "copied" ? "check" : "copy"} onClick={() => void copy()}>
          Copy full URL
        </Plate>
        <Plate variant="icon" icon="open" onClick={() => void openOriginal()}>
          Open original
        </Plate>
      </div>
      <div className="gn-url-note">
        {copyNote && (
          <span className="m mut" role="status">
            {copyState === "copied" ? "Full URL copied" : copyNote}
          </span>
        )}
        {isRefused && <p className="err m">{OPEN_FAILED_TEXT}</p>}
      </div>
    </div>
  );
}

/** Signed URLs run to hundreds of characters; the field shows host and file name, and copy keeps all of it. */
export function shortUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split("/").filter(Boolean);
    const fileName = segments.at(-1) ?? "";
    const middle = segments.length > 1 ? "/…/" : "/";
    return `${parsed.host}${middle}${fileName}`;
  } catch {
    return url;
  }
}

function Fact({ term, detail }: { term: string; detail: ReactNode }) {
  if (detail == null) return null;
  return (
    <>
      <dt>{term}</dt>
      <dd>{detail}</dd>
    </>
  );
}

function formatSeconds(seconds: number | null): string | null {
  return seconds === null ? null : `${seconds.toFixed(SECONDS_DECIMALS)} s`;
}
