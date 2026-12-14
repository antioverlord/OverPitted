/// <reference types="vite/client" />

/** Vite sets this at build time; desktop releases omit browser administration code. */
declare const __OVP_DESKTOP__: boolean;
/** Application version shared by web and desktop builds. */
declare const __OVP_VERSION__: string;

declare module "*.vue" {
  import type { DefineComponent } from "vue";
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>;
  export default component;
}

declare module "*.mjs";

type LiveRoomSlot = 'a' | 'b' | 'chat';

/** 桌面版（Electron）preload 暴露的窗口控制。 */
interface Window {
  ovp?: {
    isDesktop: boolean;
    whenVisible: () => Promise<void>;
    minimize: () => void;
    toggleMaximize: () => void;
    isMaximized: () => Promise<boolean>;
    onMaximizedChange: (listener: (maximized: boolean) => void) => () => void;
    close: () => void;
    miniPlayer: { set: (enabled: boolean) => Promise<boolean> };
    rooms?: {
      open: (slot: LiveRoomSlot, id: string, url: string) => Promise<boolean>;
      bounds: (slot: LiveRoomSlot, id: string, rect: {x: number; y: number; width: number; height: number} | null) => void;
      close: (slot: LiveRoomSlot, id: string) => void;
      onError: (listener: (id: string) => void) => () => void;
    };
    liveTiming: {
      open: () => Promise<void>;
      close: () => void;
      setBounds: (bounds: { x: number; y: number; width: number; height: number; visible: boolean; expanded?: boolean }) => void;
      reload: () => void;
      onExitExpanded: (listener: () => void) => () => void;
      onState: (listener: (state: { status: 'loading' | 'ready' | 'error'; message?: string }) => void) => () => void;
    };
  };
}
