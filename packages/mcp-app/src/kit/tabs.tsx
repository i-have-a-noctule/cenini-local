import { useId, type KeyboardEvent, type ReactNode } from "react";

export type TabSpec<Id extends string> = { id: Id; label: ReactNode; panel: ReactNode };

type TabsProps<Id extends string> = {
  tabs: TabSpec<Id>[];
  selected: Id;
  onChange: (id: Id) => void;
  label?: string;
  /** Shown at the right end of the tab row, outside the tab list. */
  aside?: ReactNode;
};

export function Tabs<Id extends string>({ tabs, selected, onChange, label, aside }: TabsProps<Id>) {
  const baseId = useId();

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const currentIndex = tabs.findIndex((tab) => tab.id === selected);
    const nextIndex = nextTabIndex(event.key, currentIndex, tabs.length);
    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = tabs[nextIndex];
    onChange(nextTab.id);
    event.currentTarget.querySelector<HTMLButtonElement>(`#${CSS.escape(tabId(baseId, nextTab.id))}`)?.focus();
  }

  const tabList = (
    <div className="tabs" role="tablist" aria-label={label} onKeyDown={handleKeyDown}>
      {tabs.map((tab) => {
        const isSelected = tab.id === selected;
        return (
          <button
            key={tab.id}
            id={tabId(baseId, tab.id)}
            type="button"
            role="tab"
            aria-selected={isSelected}
            aria-controls={panelId(baseId, tab.id)}
            tabIndex={isSelected ? 0 : -1}
            onClick={() => onChange(tab.id)}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="tabs-block">
      {aside === undefined ? (
        tabList
      ) : (
        <div className="tabs-row">
          {tabList}
          <div className="tabs-aside">{aside}</div>
        </div>
      )}
      {tabs.map((tab) => (
        <div
          key={tab.id}
          id={panelId(baseId, tab.id)}
          role="tabpanel"
          aria-labelledby={tabId(baseId, tab.id)}
          hidden={tab.id !== selected}
        >
          {tab.panel}
        </div>
      ))}
    </div>
  );
}

function tabId(baseId: string, id: string): string {
  return `${baseId}-tab-${id}`;
}

function panelId(baseId: string, id: string): string {
  return `${baseId}-panel-${id}`;
}

function nextTabIndex(key: string, currentIndex: number, tabCount: number): number | null {
  switch (key) {
    case "ArrowRight":
      return (currentIndex + 1) % tabCount;
    case "ArrowLeft":
      return (currentIndex - 1 + tabCount) % tabCount;
    case "Home":
      return 0;
    case "End":
      return tabCount - 1;
    default:
      return null;
  }
}
