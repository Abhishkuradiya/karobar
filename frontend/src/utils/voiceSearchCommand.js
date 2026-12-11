export function readVoiceSearchCommand(intent, allowedFilters = []) {
  if (intent?.intent !== 'search-current-page') return null;
  if (intent.clear) return { clear: true, search: '', filters: {} };

  const search = typeof intent.search === 'string' ? intent.search.trim() : '';
  const supportedFilters = new Set(allowedFilters);
  const filters = {};

  if (Array.isArray(intent.filters)) {
    intent.filters.forEach((filter) => {
      if (!supportedFilters.has(filter?.field)) return;
      if (typeof filter.value !== 'string' && !(typeof filter.value === 'number' && Number.isFinite(filter.value))) return;
      const value = String(filter.value).trim();
      if (value) filters[filter.field] = value;
    });
  }

  if (!search && Object.keys(filters).length === 0) return null;
  return { clear: false, search, filters };
}

/**
 * Resolve a voice filter string against dynamic dropdown items by exact or partial match.
 */
export function resolveVoiceFilterOption(rawValue, items = [], getOption) {
  const needle = String(rawValue || '').trim().toLowerCase();
  if (!needle || !Array.isArray(items) || !items.length) return '';

  const normalizedItems = items
    .map((item) => {
      const option = getOption(item);
      if (!option || option.value === undefined || option.value === null) return null;
      const value = String(option.value);
      const candidates = [value, ...(option.labels || [])]
        .map((candidate) => String(candidate || '').trim().toLowerCase())
        .filter(Boolean);
      return { value, candidates };
    })
    .filter(Boolean);

  const exact = normalizedItems.find((entry) => entry.candidates.includes(needle));
  if (exact) return exact.value;

  const partialMatches = normalizedItems.filter((entry) =>
    entry.candidates.some((candidate) => candidate.includes(needle) || needle.includes(candidate)),
  );
  if (partialMatches.length === 1) return partialMatches[0].value;

  return '';
}
