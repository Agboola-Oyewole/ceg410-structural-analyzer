// Keyboard modifier label: ⌘ on Apple devices, Ctrl+ elsewhere.
const platform = globalThis.navigator?.userAgentData?.platform ?? globalThis.navigator?.platform ?? '';
export const IS_MAC = /mac|iphone|ipad/i.test(platform);
export const MOD = IS_MAC ? '⌘' : 'Ctrl+';
export const SHIFT_MOD = IS_MAC ? '⇧⌘' : 'Ctrl+Shift+';

/** Replace the ⌘ glyphs written in markup with the local modifier name. */
export const localizeShortcut = (text) => (IS_MAC ? text : text.replaceAll('⇧⌘', SHIFT_MOD).replaceAll('⌘', MOD));
