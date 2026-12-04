import { reactive } from 'vue';

const KEY = 'overpitted.sound.v1';
const LEGACY_KEY = 'overpitted.page-turn-sound';
type SoundSettings = { interfaceEnabled: boolean; cardEnabled: boolean; volume: number };

function readSettings(): SoundSettings {
  let enabled = true;
  try { enabled = localStorage.getItem(LEGACY_KEY) !== 'false'; } catch { /* Storage may be unavailable. */ }
  const defaults = { interfaceEnabled: enabled, cardEnabled: enabled, volume: 100 };
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (!saved || typeof saved !== 'object') return defaults;
    const value = saved as Partial<SoundSettings>;
    return {
      interfaceEnabled: typeof value.interfaceEnabled === 'boolean' ? value.interfaceEnabled : enabled,
      cardEnabled: typeof value.cardEnabled === 'boolean' ? value.cardEnabled : enabled,
      volume: typeof value.volume === 'number' && Number.isFinite(value.volume) ? clampVolume(value.volume) : 100,
    };
  } catch { return defaults; }
}

function clampVolume(volume: number): number { return Math.round(Math.max(0, Math.min(100, volume))); }

/** Applies only to bundled interface/card effects; stream players own their volume. */
export const soundSettings = reactive<SoundSettings>(readSettings());

function save(): void {
  try { localStorage.setItem(KEY, JSON.stringify(soundSettings)); } catch { /* Settings still apply in this window. */ }
}

// Save both legacy values together before either independent switch can change.
save();

export function setInterfaceSound(enabled: boolean): void {
  soundSettings.interfaceEnabled = enabled;
  save();
  try { localStorage.setItem(LEGACY_KEY, String(enabled)); } catch { /* Compatibility with older installations is optional. */ }
}

export function setCardSound(enabled: boolean): void {
  soundSettings.cardEnabled = enabled;
  save();
}

export function setSoundVolume(volume: number): void {
  if (!Number.isFinite(volume)) return;
  soundSettings.volume = clampVolume(volume);
  save();
}
