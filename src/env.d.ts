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

type LiveRoomSlot = 'chat';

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
    platformChat?: {
      open: (id: string, url: string) => Promise<boolean>;
      login: (id: string) => Promise<boolean>;
      bounds: (id: string, rect: {x:number;y:number;width:number;height:number} | null) => void;
      close: (id: string) => void;
      onState: (listener: (id:string, state:'ready'|'error') => void) => () => void;
    };
    rooms?: {
      open: (slot: LiveRoomSlot, id: string, url: string) => Promise<boolean>;
      send: (id: string, url: string, text: string, emoteUnique?: string) => Promise<'submitted' | 'blocked' | 'login' | 'unavailable'>;
      emotes: (id: string, url: string) => Promise<{ status: 'ready' | 'login' | 'unavailable'; packages: { name: string; inline: boolean; emotes: { text: string; url: string; unique: string; unlocked: boolean; level: number }[] }[] }>;
      login: (id: string, url: string) => Promise<'opened' | 'ready' | 'unavailable' | `data:image/png;base64,${string}`>;
      state: (id: string) => Promise<'loading' | 'guest' | 'ready' | 'expired' | 'unavailable'>;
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
