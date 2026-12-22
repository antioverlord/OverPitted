// Douyu's public STT protocol: two little-endian lengths, type and NUL payload.
export function encodeDouyu(fields, type = 689) {
  const escape = value => String(value).replace(/@/g,'@A').replace(/\//g,'@S');
  const body = Buffer.from(Object.entries(fields).map(([key,value])=>`${escape(key)}@=${escape(value)}/`).join(''));
  const frame = Buffer.alloc(body.length+13);
  frame.writeUInt32LE(body.length+9,0); frame.writeUInt32LE(body.length+9,4); frame.writeUInt16LE(type,8);
  body.copy(frame,12); return frame;
}
export function decodeDouyu(input) {
  const buffer = Buffer.from(input), messages = [];
  if (buffer.length > 2*1024*1024) throw new Error('斗鱼弹幕数据过大');
  let offset = 0;
  while (offset+12 <= buffer.length) {
    const length = buffer.readUInt32LE(offset);
    if (length < 9 || length > 1024*1024 || buffer.readUInt32LE(offset+4) !== length || buffer.readUInt16LE(offset+8) !== 690 || buffer[offset+10] !== 0 || buffer[offset+11] !== 0) throw new Error('斗鱼弹幕帧无效');
    const end = offset+length+4;
    if (end > buffer.length) break;
    if (buffer[end-1] !== 0) throw new Error('斗鱼弹幕缺少结束标记');
    const message = Object.create(null);
    const unescape = s => s.replace(/@S/g,'/').replace(/@A/g,'@');
    for (const part of buffer.subarray(offset+12,end-1).toString('utf8').split('/')) {
      const at = part.indexOf('@=');
      if (at > 0) message[unescape(part.slice(0,at))] = unescape(part.slice(at+2));
    }
    messages.push(message); offset=end;
  }
  return {messages,rest:buffer.subarray(offset)};
}
