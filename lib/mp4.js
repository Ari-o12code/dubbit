// Length in seconds of a streaming-ready MP4, read from its first bytes. Null for anything else.
export function mp4Seconds(buf) {
  const box = (at) => (at + 8 <= buf.length ? { size: buf.readUInt32BE(at), type: buf.toString("latin1", at + 4, at + 8) } : {});
  const first = box(0);
  if (first.type !== "ftyp" || first.size < 8) return null;
  let at = first.size;
  if (box(at).type === "free" && box(at).size >= 8) at += box(at).size;
  if (box(at).type !== "moov" || box(at + 8).type !== "mvhd") return null;
  const body = at + 16;
  const long = buf[body] === 1;
  if (body + (long ? 32 : 20) > buf.length) return null;
  const scale = buf.readUInt32BE(body + (long ? 20 : 12));
  const units = long ? Number(buf.readBigUInt64BE(body + 24)) : buf.readUInt32BE(body + 16);
  return scale && units ? units / scale : null;
}
