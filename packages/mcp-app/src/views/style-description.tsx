import { useEffect, useRef, useState, type RefObject } from "react";

import { descriptionSegments, uniqueColors, type ColorCode } from "../kit/colors";

type ColorHover = { litColor: string | null; onHover: (key: string | null) => void };

export function StyleDescription({ description, litColor, onHover }: { description: string } & ColorHover) {
  const descriptionRef = useRef<HTMLParagraphElement | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const isClamped = useIsClamped(descriptionRef, isExpanded);
  const hasMore = isExpanded || isClamped;
  return (
    <section className="lib-field" aria-label="Description">
      <h4 className="kick">Description</h4>
      {description ? (
        <p ref={descriptionRef} className={isExpanded ? "lib-description" : "lib-description clamped"}>
          {descriptionSegments(description).map((segment) =>
            segment.code ? (
              <ColorPill key={segment.code.start} code={segment.code} isLit={segment.code.key === litColor} onHover={onHover} />
            ) : (
              segment.text
            ),
          )}
        </p>
      ) : (
        <p className="lib-description mut">No description</p>
      )}
      {hasMore && (
        <button type="button" className="lib-more" aria-expanded={isExpanded} onClick={() => setIsExpanded(!isExpanded)}>
          {isExpanded ? "Show less" : "Show all"}
        </button>
      )}
    </section>
  );
}

type ColorPillProps = { code: ColorCode; isLit: boolean; onHover: ColorHover["onHover"] };

function ColorPill({ code, isLit, onHover }: ColorPillProps) {
  const className = ["lib-pill", code.isDark && "dark", isLit && "lit"].filter(Boolean).join(" ");
  return (
    <span
      className={className}
      style={{ background: code.color }}
      onMouseEnter={() => onHover(code.key)}
      onMouseLeave={() => onHover(null)}
    >
      {code.text}
    </span>
  );
}

export function DescriptionSwatches({ description, litColor, onHover }: { description: string } & ColorHover) {
  const colors = uniqueColors(description);
  if (colors.length === 0) return null;
  return (
    <div className="lib-swatches">
      <ul aria-label={`Colors in the description: ${colors.map((code) => code.color).join(", ")}`}>
        {colors.map((code) => (
          <li
            key={code.key}
            className={code.key === litColor ? "lit" : undefined}
            title={code.color}
            onMouseEnter={() => onHover(code.key)}
            onMouseLeave={() => onHover(null)}
          >
            <i style={{ background: code.color }} aria-hidden="true" />
          </li>
        ))}
      </ul>
    </div>
  );
}

function useIsClamped(target: RefObject<HTMLElement | null>, isExpanded: boolean): boolean {
  const [isClamped, setIsClamped] = useState(false);
  useEffect(() => {
    const element = target.current;
    if (!element || isExpanded) return;
    const observer = new ResizeObserver(() => setIsClamped(element.scrollHeight > element.clientHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, [target, isExpanded]);
  return isClamped;
}
