import { useState } from "react";

import { failureText, useHost } from "../host";
import { Board, CrumbHead, Foot, Ground, Thumb, type Crumb } from "../kit/canvas";
import { Chip, Correction, Meter, Tag } from "../kit/marks";
import { Plate } from "../kit/plate";
import { formatMegabytes, isNearlyFull } from "./box-limits";
import type { BoxAsset, BoxLimits, BoxSummary, BoxViewData } from "./types";

const ASSET_BOARD_SIDE = 96;
const EMPTY_BOARD_WIDTH = ASSET_BOARD_SIDE * 2;

export function BoxUsage({ box, limits }: { box: BoxSummary; limits: BoxLimits }) {
  const count = `${box.image_count} / ${limits.max_assets}`;
  const size = formatMegabytes(box.total_bytes);
  return (
    <>
      {isNearlyFull(box.image_count, limits.max_assets) ? <Tag>{count}</Tag> : <span>{count}</span>}
      {isNearlyFull(box.total_bytes, limits.max_box_bytes) ? <Tag>{size}</Tag> : <span className="mut">{size}</span>}
    </>
  );
}

type BoxDetailProps = {
  detail: BoxViewData;
  crumb: Crumb;
  onChange: (detail: BoxViewData) => void;
};

export function BoxDetail({ detail, crumb, onChange }: BoxDetailProps) {
  const host = useHost();
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [confirmingAssetId, setConfirmingAssetId] = useState<string | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { box, assets, limits } = detail;
  const selectedAsset = assets.find((asset) => asset.asset_id === selectedAssetId) ?? null;
  const isConfirming = selectedAsset !== null && selectedAsset.asset_id === confirmingAssetId;

  function select(assetId: string) {
    setSelectedAssetId(assetId);
    setConfirmingAssetId(null);
    setFailure(null);
  }

  async function remove(asset: BoxAsset) {
    setIsRemoving(true);
    setFailure(null);
    try {
      await host.callCenini("box", { action: "remove_asset", box: box.slug, asset_id: asset.asset_id }, "receipt");
      setSelectedAssetId(null);
      setConfirmingAssetId(null);
      onChange(withoutAsset(detail, asset));
    } catch (error) {
      setFailure(failureText(error));
    } finally {
      setIsRemoving(false);
    }
  }

  function pressRemove() {
    if (!selectedAsset) return;
    if (!isConfirming) {
      setConfirmingAssetId(selectedAsset.asset_id);
      return;
    }
    void remove(selectedAsset);
  }

  async function openInCenini(url: string) {
    setFailure(null);
    try {
      await host.openLink(url);
    } catch (error) {
      setFailure(failureText(error));
    }
  }

  const consoleUrl = box.console_url;
  return (
    <article className="lib" aria-label={`Box ${box.name}`}>
      <CrumbHead
        kick="box · get"
        crumb={crumb}
        title={box.name}
        right={
          <>
            <span className="lib-gauge">
              <Meter used={box.image_count} max={limits.max_assets} unit="images" />
            </span>
            <BoxUsage box={box} limits={limits} />
          </>
        }
      />
      <div className="lib-assets">
        <Ground label={`Images in ${box.name}`}>
          {assets.map((asset) => (
            <AssetBoard
              key={asset.asset_id}
              asset={asset}
              selected={asset.asset_id === selectedAssetId}
              onSelect={() => select(asset.asset_id)}
            />
          ))}
          {assets.length === 0 && (
            <Board name="empty" width={EMPTY_BOARD_WIDTH} height={ASSET_BOARD_SIDE} ground="slot" center>
              <span className="m mut">No images yet</span>
            </Board>
          )}
        </Ground>
      </div>
      {failure && (
        <div className="lib-note">
          <Correction>{failure}</Correction>
        </div>
      )}
      <Foot left={selectedAsset ? assetFacts(selectedAsset) : emptySelectionText(assets.length)}>
        <Plate
          variant={isConfirming ? "ink" : "outline"}
          size="sm"
          disabled={!selectedAsset}
          busy={isRemoving}
          onClick={pressRemove}
        >
          {isConfirming ? "Confirm remove" : "Remove"}
        </Plate>
        {consoleUrl && (
          <Plate variant="outline" size="sm" icon="open" onClick={() => void openInCenini(consoleUrl)}>
            Open in Cenini
          </Plate>
        )}
      </Foot>
    </article>
  );
}

type AssetBoardProps = { asset: BoxAsset; selected: boolean; onSelect: () => void };

function AssetBoard({ asset, selected, onSelect }: AssetBoardProps) {
  return (
    <Board
      name={asset.asset_id}
      width={ASSET_BOARD_SIDE}
      height={ASSET_BOARD_SIDE}
      label={`Image ${asset.asset_id}, ${asset.width} × ${asset.height}, ${asset.status}`}
      selected={selected}
      onSelect={onSelect}
      showDrawnSize={selected}
    >
      <Thumb url={asset.thumb_url} />
      {asset.status === "pending" && (
        <span className="cv-idx">
          <Chip variant="hatch">indexing</Chip>
        </span>
      )}
      {asset.status === "failed" && (
        <span className="cv-idx">
          <Chip variant="failed">failed</Chip>
        </span>
      )}
    </Board>
  );
}

function assetFacts(asset: BoxAsset): string {
  const facts = [asset.asset_id, `${asset.width} × ${asset.height}`];
  if (asset.status !== "ready") facts.push(asset.status);
  return facts.join(" · ");
}

function emptySelectionText(assetCount: number): string {
  return assetCount > 0 ? "Select an image to remove it" : "Ask your agent to add images";
}

function withoutAsset(detail: BoxViewData, removed: BoxAsset): BoxViewData {
  const { box } = detail;
  const readyCount = box.ready_count - (removed.status === "ready" ? 1 : 0);
  const remainingCovers = removed.thumb_url
    ? box.covers.filter((cover) => cover.thumb_url !== removed.thumb_url)
    : box.covers;
  return {
    ...detail,
    assets: detail.assets.filter((asset) => asset.asset_id !== removed.asset_id),
    box: {
      ...box,
      image_count: box.image_count - 1,
      total_bytes: Math.max(0, box.total_bytes - removed.bytes),
      ready_count: readyCount,
      pending_count: box.pending_count - (removed.status === "pending" ? 1 : 0),
      covers: remainingCovers.slice(0, readyCount),
    },
  };
}
