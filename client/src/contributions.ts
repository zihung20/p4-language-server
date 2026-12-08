// The ids `contributes` in package.json declares; VS Code matches them by string.

/** The language of `.p4` files. */
export const P4_LANGUAGE = 'p4';

/** The command ids, as `contributes.commands` lists them. */
export const COMMANDS = {
	selectTarget: 'p4.selectTarget',
	showIncludeChain: 'p4.showIncludeChain',
	showFlattenedUnit: 'p4.showFlattenedUnit',
	showSymbolAtCursor: 'p4.showSymbolAtCursor',
	showServerLog: 'p4.showServerLog'
} as const;
