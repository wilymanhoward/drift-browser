export type Color = { hue: number; saturation: number; brightness: number };

// Keep the hue while passing through a gray, so dragging back into color
// continues with the same hue instead of jumping to red.
export function parseColor(hex: string, hue = 0): Color | null {
  const digits = hex.trim().replace(/^#/, '');
  if (!/^(?:[\da-f]{3}|[\da-f]{6})$/i.test(digits)) return null;
  const full = digits.length === 3 ? digits.replace(/./g, '$&$&') : digits;
  const [r, g, b] = [0, 2, 4].map(
    (i) => parseInt(full.slice(i, i + 2), 16) / 255,
  );
  const brightness = Math.max(r, g, b);
  const delta = brightness - Math.min(r, g, b);
  if (delta) {
    const sector =
      brightness === r
        ? (g - b) / delta
        : brightness === g
          ? (b - r) / delta + 2
          : (r - g) / delta + 4;
    hue = (sector * 60 + 360) % 360;
  }
  return { hue, saturation: brightness ? delta / brightness : 0, brightness };
}

export function colorHex({ hue, saturation, brightness }: Color): string {
  const channel = (offset: number) => {
    const k = (offset + hue / 60) % 6;
    const value =
      brightness * (1 - saturation * Math.max(0, Math.min(k, 4 - k, 1)));
    return Math.round(value * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return '#' + channel(5) + channel(3) + channel(1);
}
