/** Asset tags read PREFIX-000123: the institute's prefix and its own running number. */
export const formatAssetTag = (prefix: string, seq: number) =>
  `${prefix}-${String(seq).padStart(6, '0')}`;

/**
 * What a person typed or a QR code held, reduced to a tag. The label QR is a web address ending in
 * the tag; typing or pasting just the tag works too. Anything else gives null (never a guess).
 */
export function assetTagFromScan(raw: string): string | null {
  const m = /(?:^|[/=:\s])([A-Za-z0-9]{2,8}-\d{6,9})\s*$/.exec(raw.trim());
  return m?.[1] ? m[1].toUpperCase() : null;
}

/** The text a label's QR code carries. `origin` is the web address the person is signed in on. */
export const assetQrText = (origin: string, tag: string) =>
  `${origin.replace(/\/+$/, '')}/inventory/assets/tag/${encodeURIComponent(tag)}`;
