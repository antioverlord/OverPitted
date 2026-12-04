/** The guarded constant also permits standalone rule/store tests without Vite or a browser. */
export const DESKTOP_BUILD = typeof __OVP_DESKTOP__ !== 'undefined' && __OVP_DESKTOP__;
/** Both protocol and preload identify the desktop client, including startup failures. */
export const isDesktop = DESKTOP_BUILD || typeof window !== 'undefined' && (!!window.ovp || window.location.protocol === 'ovp:');
export const hasF1Service = isDesktop || import.meta.env?.DEV === true;
