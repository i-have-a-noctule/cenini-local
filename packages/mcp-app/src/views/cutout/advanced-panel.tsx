import { useState } from "react";

import { Plate } from "../../kit/plate";
import type { CutoutSettings } from "../types";
import { CheckField, RangeField } from "./tool-options";
import type { Room } from "./use-room";

const HALO_RANGE = { min: 0, max: 16 } as const;
const SOFTEN_RANGE = { min: 0, max: 8 } as const;
const SPECK_STEPS = [
  { size: 0, name: "off" },
  { size: 40, name: "tiny" },
  { size: 200, name: "small" },
  { size: 1200, name: "medium" },
] as const;
const LAST_SPECK_STEP = SPECK_STEPS.length - 1;

type AdvancedSettings = Pick<CutoutSettings, "decontaminate_px" | "islands_min_px" | "feather_px" | "fill_holes">;
type AdvancedName = keyof AdvancedSettings;

const ADVANCED_NAMES: readonly AdvancedName[] = ["decontaminate_px", "islands_min_px", "feather_px", "fill_holes"];

export function AdvancedPanel({ room }: { room: Room }) {
  const current = advancedOf(room.session.settings);
  const [staged, setStaged] = useState<AdvancedSettings>(current);
  const changedNames = ADVANCED_NAMES.filter((name) => staged[name] !== current[name]);
  const hasChanges = changedNames.length > 0;
  const recutsLeft = room.session.recuts_left;
  const canRecut = hasChanges && room.canEdit && recutsLeft > 0;

  function stage<Name extends AdvancedName>(name: Name, next: AdvancedSettings[Name]): void {
    setStaged({ ...staged, [name]: next });
  }

  function recut(): void {
    void room.recut(Object.fromEntries(changedNames.map((name) => [name, staged[name]])));
  }

  const speckStep = nearestSpeckStep(staged.islands_min_px);
  return (
    <>
      <div className="cut-adv">
        <RangeField
          label={<SettingLabel isChanged={changedNames.includes("decontaminate_px")} text="Clean edge halo" />}
          output={pixelsOrOff(staged.decontaminate_px)}
          min={HALO_RANGE.min}
          max={HALO_RANGE.max}
          current={staged.decontaminate_px}
          help="Shaves a thin ring off every edge. Fixes a light or dark outline of old background around the subject."
          onChange={(halo) => stage("decontaminate_px", halo)}
        />
        <RangeField
          label={<SettingLabel isChanged={changedNames.includes("islands_min_px")} text="Remove loose specks" />}
          output={SPECK_STEPS[speckStep].name}
          min={0}
          max={LAST_SPECK_STEP}
          current={speckStep}
          help="Deletes small floating bits that are not connected to the subject. Higher removes bigger bits."
          onChange={(step) => stage("islands_min_px", SPECK_STEPS[step].size)}
        />
        <RangeField
          label={<SettingLabel isChanged={changedNames.includes("feather_px")} text="Soften edges" />}
          output={pixelsOrOff(staged.feather_px)}
          min={SOFTEN_RANGE.min}
          max={SOFTEN_RANGE.max}
          current={staged.feather_px}
          help="Blurs the edge slightly so the cutout blends into a new background. Keep off for sharp product shots."
          onChange={(soften) => stage("feather_px", soften)}
        />
        <CheckField
          label={<SettingLabel isChanged={changedNames.includes("fill_holes")} text="Fill holes inside the subject" />}
          checked={staged.fill_holes}
          help="Makes closed gaps inside the subject solid. Leave off if the subject has real openings, like a cup handle."
          onChange={(fillHoles) => stage("fill_holes", fillHoles)}
        />
      </div>
      <div className="cut-advfoot">
        <p>
          A re-cut starts again from the original image and makes a new version.{" "}
          {room.dirty && "Your unsaved edits move to Undo. "}
          {recutsLeft} re-cuts left.
        </p>
        {hasChanges && (
          <Plate variant="quiet" onClick={() => setStaged(current)}>
            Reset
          </Plate>
        )}
        <Plate size="sm" busy={room.busy === "recut"} disabled={!canRecut} onClick={recut}>
          Re-cut as v{room.session.version + 1}
        </Plate>
      </div>
    </>
  );
}

function SettingLabel({ isChanged, text }: { isChanged: boolean; text: string }) {
  return <span className={isChanged ? "changed" : undefined}>{text}</span>;
}

function advancedOf(settings: CutoutSettings): AdvancedSettings {
  return {
    decontaminate_px: settings.decontaminate_px,
    islands_min_px: settings.islands_min_px,
    feather_px: settings.feather_px,
    fill_holes: settings.fill_holes,
  };
}

function nearestSpeckStep(islandsMinPx: number): number {
  return SPECK_STEPS.reduce(
    (nearest, step, index) =>
      Math.abs(step.size - islandsMinPx) < Math.abs(SPECK_STEPS[nearest].size - islandsMinPx) ? index : nearest,
    0,
  );
}

function pixelsOrOff(pixels: number): string {
  return pixels === 0 ? "off" : `${pixels} px`;
}
