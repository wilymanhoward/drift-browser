import { describe, it, expect } from 'vitest';
import { colorHex, parseColor } from '../src/renderer/color';

describe('accent colors', () => {
  it('round trips colors on every hue segment and brightness boundary', () => {
    for (const hex of [
      '#000000',
      '#ffffff',
      '#888888',
      '#b65229',
      '#00ff00',
      '#ff0000',
      '#ff8800',
      '#00ffdd',
      '#118844',
      '#123456',
      '#8248fc',
      '#ff88bb',
      '#000001',
    ]) {
      expect(colorHex(parseColor(hex)!)).toBe(hex);
    }
  });
  it('accepts common hex formats and rejects incomplete or malformed colors', () => {
    for (const input of ['#aBc', 'abc', 'AABBCC', ' #AABBCC ']) {
      expect(colorHex(parseColor(input)!)).toBe('#aabbcc');
    }
    for (const input of [
      '#',
      '#abcd',
      'ffg',
      '#11223',
      '12 3456',
      '12345678',
    ]) {
      expect(parseColor(input)).toBeNull();
    }
  });
  it('keeps hue for grays, and wraps the right end of the hue slider', () => {
    expect(parseColor('#777', 210)?.hue).toBe(210);
    expect(colorHex({ hue: 360, saturation: 1, brightness: 1 })).toBe(
      '#ff0000',
    );
  });
});
