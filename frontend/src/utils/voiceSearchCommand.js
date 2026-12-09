export function readVoiceSearchCommand(intent, allowedFilters = []) {
  if (intent?.intent !== 'search-current-page') return null;
  if (intent.clear) return { clear: true, search: '', filters: {} };

  const search = typeof intent.search === 'string' ? intent.search.trim() : '';
  const supportedFilters = new Set(allowedFilters);
  const filters = {};

  if (Array.isArray(intent.filters)) {
    intent.filters.forEach((filter) => {
      if (!supportedFilters.has(filter?.field) || typeof filter.value !== 'string') return;
      const value = filter.value.trim();
      if (value) filters[filter.field] = value;
    });
  }

  if (!search && Object.keys(filters).length === 0) return null;
  return { clear: false, search, filters };
}
