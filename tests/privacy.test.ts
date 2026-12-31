import { expect, it } from 'vitest';
import {
  cleanTracking,
  localHost,
  permissionOriginsAllowed,
} from '../src/main/privacy';
it('limits camera, microphone, notification and location grants to secure pages', () => {
  expect(
    permissionOriginsAllowed('https://media.test', 'https://site.test'),
  ).toBe(true);
  expect(
    permissionOriginsAllowed('http://localhost:8000', 'http://127.0.0.1'),
  ).toBe(true);
  expect(
    permissionOriginsAllowed('https://media.test', 'http://site.test'),
  ).toBe(false);
  expect(
    permissionOriginsAllowed('http://media.test', 'https://site.test'),
  ).toBe(false);
  expect(permissionOriginsAllowed('null', 'https://site.test')).toBe(false);
});
it('strips only tracking parameters and recognises local hosts', () => {
  expect(
    cleanTracking('https://example.com/?q=hello&utm_source=mail&fbclid=123'),
  ).toBe('https://example.com/?q=hello');
  expect(localHost('localhost')).toBe(true);
  expect(localHost('localhost.evil.com')).toBe(false);
});
