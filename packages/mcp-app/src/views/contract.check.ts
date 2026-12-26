// Compile-time contract between the Python tool results and the MCP App view types.
// contract.generated.ts comes from cenini_engine.mcp.views and cenini_core.tools.schemas
// (testing/contracts/mcp-app-views/schema.json).
// Each line asserts that a hand-written view type and its generated twin accept the same values,
// so a renamed, added or retyped field on either side fails `pnpm typecheck`.
import type * as Generated from "./contract.generated";
import type {
	BoxesViewData,
	BoxViewData,
	CutoutViewData,
	GenerationFeedViewData,
	GenerationStartedViewData,
	StylesViewData,
	StyleViewData,
	ReceiptViewData,
} from "./types";

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Expect<T extends true> = T;

export type ViewContract = [
	Expect<Same<GenerationStartedViewData, Generated.GenerationStartedAppView>>,
	Expect<Same<GenerationFeedViewData, Generated.GenerationsAppView>>,
	Expect<Same<BoxesViewData, Generated.BoxesAppView>>,
	Expect<Same<BoxViewData, Generated.BoxAppView>>,
	Expect<Same<StylesViewData, Generated.StylesAppView>>,
	Expect<Same<StyleViewData, Generated.StyleAppView>>,
	Expect<Same<ReceiptViewData, Generated.ReceiptAppView>>,
	Expect<Same<CutoutViewData, Generated.CutoutAppView>>,
];
