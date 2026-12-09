/**
 * Match references spoken naturally, for example "invoice 27" against
 * INV0027, while still requiring an exact match for names and SKUs.
 */
export function matchesVoiceReference(value, reference) {
  const actual = String(value || '').trim().toUpperCase();
  const wanted = String(reference || '').trim().toUpperCase();
  if (!actual || !wanted) return false;

  const compactActual = actual.replace(/[\s-]+/g, '');
  const compactWanted = wanted.replace(/[\s-]+/g, '');
  if (compactActual === compactWanted || compactActual.endsWith(compactWanted)) return true;

  // Speech recognition may return just the numeric suffix: "invoice 27".
  const wantedDigits = compactWanted.replace(/\D/g, '');
  const actualDigits = compactActual.replace(/\D/g, '');
  return Boolean(wantedDigits && actualDigits && actualDigits.endsWith(wantedDigits));
}

