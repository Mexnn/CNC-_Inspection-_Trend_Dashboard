import { describe, expect, it } from 'vitest';
import { containsThaiScript } from '../../src/features/auth/password-language';

describe('local password keyboard-language hint', () => {
  it('detects Thai letters immediately without knowing the real password', () => {
    expect(containsThaiScript('ก')).toBe(true);
    expect(containsThaiScript('Passwordก123')).toBe(true);
    expect(containsThaiScript('๑๒๓')).toBe(true);
  });
  it('does not warn for English letters, symbols, ASCII digits, or empty input', () => {
    expect(containsThaiScript('')).toBe(false);
    expect(containsThaiScript('P@ssw0rd!')).toBe(false);
    expect(containsThaiScript('123456')).toBe(false);
  });
  it('does not classify other non-Thai Unicode as Thai', () => {
    expect(containsThaiScript('é漢字')).toBe(false);
  });
});
