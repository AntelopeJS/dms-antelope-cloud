const WEB_PROTOCOLS = new Set(["http:", "https:"]);

/**
 * An address AntelopeJS Cloud gave, when it is one a link may open: an
 * absolute http or https URL. Anything else, a `javascript:` address
 * included, is no link.
 *
 * @param address The address as AntelopeJS Cloud answered it
 * @returns The address unchanged, or `null`
 */
export function webUrl(address: string | null | undefined): string | null {
  if (!address) return null;
  const parsed = URL.parse(address);
  return parsed && WEB_PROTOCOLS.has(parsed.protocol) ? address : null;
}
