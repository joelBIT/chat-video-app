import type { KeyboardEvent } from "react";

/**
 * True while an input method editor (Chinese, Japanese, Korean, ...) is composing text. Enter then confirms a candidate; it does not mean
 * "send". Browsers report this in two ways: isComposing, and keyCode 229 (Safari ends the composition just before the key event, so
 * isComposing is already false there, but the key code is still 229).
 */
export function isComposing(event: KeyboardEvent): boolean {
    return event.nativeEvent.isComposing || event.keyCode === 229;
}
