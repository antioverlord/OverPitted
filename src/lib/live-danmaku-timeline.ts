export type DanmakuMessage = { id: string; text: string; user: string; color: string; timestamp: number; emotes?: { text: string; url: string }[]; emoteKind?: 'inline' | 'image' };

/** A bounded wall-clock timeline: pausing stops delivery, seeks never flood the screen. */
export class DanmakuTimeline {
  private messages: DanmakuMessage[] = [];
  private ids = new Set<string>();
  private delivered = new Set<string>();
  private cursor: number | undefined;
  push(input: unknown, now = Date.now()) {
    const m = input as Partial<DanmakuMessage> | null;
    if (!m || typeof m.text !== 'string' || !m.text.trim()) return;
    const timestamp = typeof m.timestamp === 'number' && Number.isFinite(m.timestamp) ? m.timestamp : now;
    if (timestamp < now - 180_000 || timestamp > now + 30_000) return;
    const id = typeof m.id === 'string' ? m.id : `${timestamp}:${m.text}`;
    if (this.ids.has(id)) return;
    this.messages.push({ id, text: m.text.slice(0, 180), user: String(m.user || '').slice(0, 60),
      color: /^#[\da-f]{6}$/i.test(m.color || '') ? m.color! : '#ffffff', timestamp,
      ...(Array.isArray(m.emotes) ? { emotes: m.emotes.slice(0, 32), emoteKind: m.emoteKind === 'image' ? 'image' as const : 'inline' as const } : {}) });
    this.messages.sort((a, b) => a.timestamp - b.timestamp);
    this.messages = this.messages.filter(item => item.timestamp >= now - 180_000).slice(-500);
    this.ids = new Set(this.messages.map(item => item.id));
    this.delivered = new Set([...this.delivered].filter(id => this.ids.has(id)));
  }
  advance(time: number, paused = false): DanmakuMessage[] {
    if (!Number.isFinite(time) || paused) return [];
    const backwardsSeek = this.cursor !== undefined && time < this.cursor - 1000;
    if (backwardsSeek) this.delivered.clear();
    // Server timestamps can precede arrival by a second or more. Restricting
    // delivery to (previous cursor, time] permanently loses those live comments.
    const from = this.cursor === undefined || backwardsSeek ? time - 1000 : time - 8000;
    this.cursor = time;
    const due = this.messages.filter(m => !this.delivered.has(m.id) && m.timestamp > from && m.timestamp <= time);
    // Dropping excess comments is intentional; never replay a burst next tick.
    for (const message of this.messages) if (message.timestamp <= time) this.delivered.add(message.id);
    return due.slice(-8);
  }
  clear() { this.messages = []; this.ids.clear(); this.delivered.clear(); this.cursor = undefined; }
}
