import file from "./example.wav?inline";

/** Someone humming on an old iPod, with a knock on wood and finger snaps. */
export function recording(): { samples: Float32Array; rate: number } {
  const text = atob(file.slice(file.indexOf(",") + 1));
  const data = new DataView(Uint8Array.from(text, (c) => c.charCodeAt(0)).buffer, text.indexOf("data") + 8);
  return { samples: Float32Array.from({ length: data.byteLength >> 1 }, (_, i) => data.getInt16(i * 2, true) / 32768), rate: 22050 };
}
