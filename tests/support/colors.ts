// Reads CSS colors from computed styles, so a case can tell a light surface from a dark one.
import type { Locator } from '@playwright/test';

export function luminance(css: string): number {
  const [r = 0, g = 0, b = 0] = (css.match(/[\d.]+/g) ?? []).map(Number);
  const linear = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

export function isTransparent(css: string): boolean {
  return css === 'transparent' || /rgba\(.*,\s*0\)$/.test(css);
}

export async function style(locator: Locator, property: string): Promise<string> {
  return locator.evaluate((el, name) => getComputedStyle(el).getPropertyValue(name), property);
}
