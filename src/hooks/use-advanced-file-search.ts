import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type Fuse from 'fuse.js';
import {
  computeAvailableFacets,
  createSearchFuseIndex,
  enrichSearchableFiles,
  executeAdvancedSearch,
  hasActiveSearchOrFilters,
  type AdvancedSearchFilters,
  type EnrichedSearchableFile,
  type RawSearchableFile,
  type SearchFacets,
  type SearchScope,
} from '@/lib/advanced-search';

function useDebouncedString(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    if (delayMs <= 0 || value.trim() === '') {
      setDebounced(value);
      return;
    }
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return value.trim() === '' ? '' : debounced;
}

export interface UseAdvancedFileSearchResult {
  enrichedItems: EnrichedSearchableFile[];
  facets: SearchFacets;
  results: EnrichedSearchableFile[];
  error: string | null;
  highlightTerms: string[];
  isActive: boolean;
}

/**
 * Memoized enrichment, facet extraction, lazy Fuse.js fuzzy indexing, and
 * 120ms debounced advanced filename search over a corpus of resource files.
 */
export function useAdvancedFileSearch(
  rawItems: readonly RawSearchableFile[],
  filters: AdvancedSearchFilters,
  debounceMs = 120
): UseAdvancedFileSearchResult {
  const enrichedItems = useMemo(() => enrichSearchableFiles(rawItems), [rawItems]);
  const facets = useMemo(() => computeAvailableFacets(enrichedItems), [enrichedItems]);

  // Lazy Fuse.js cache: built only if strict matching returns 0 results.
  const fuseCacheRef = useRef<{
    items: EnrichedSearchableFile[];
    scope: SearchScope;
    index: Fuse<EnrichedSearchableFile>;
  } | null>(null);

  const getFuseIndex = useCallback(() => {
    const cached = fuseCacheRef.current;
    if (cached && cached.items === enrichedItems && cached.scope === filters.searchScope) {
      return cached.index;
    }
    const index = createSearchFuseIndex(enrichedItems, filters.searchScope);
    fuseCacheRef.current = { items: enrichedItems, scope: filters.searchScope, index };
    return index;
  }, [enrichedItems, filters.searchScope]);

  const debouncedQuery = useDebouncedString(filters.query, debounceMs);
  const debouncedExclude = useDebouncedString(filters.excludeQuery, debounceMs);

  // Key on individual filter values (NOT the raw `filters` object reference) so
  // typing into the input never bypasses the debounce and re-runs the full scan.
  const fileKindsKey = filters.fileKinds.join('\u0000');
  const categoriesKey = filters.categories.join('\u0000');
  const yearsKey = filters.years.join('\u0000');
  const groupsKey = filters.groups.join('\u0000');
  const subjectsKey = filters.subjects.join('\u0000');
  const classSlugsKey = filters.classSlugs.join('\u0000');
  const sourcesKey = filters.sources.join('\u0000');

  const effectiveFilters = useMemo<AdvancedSearchFilters>(
    () => ({
      query: debouncedQuery,
      excludeQuery: debouncedExclude,
      matchMode: filters.matchMode,
      searchScope: filters.searchScope,
      sortBy: filters.sortBy,
      fileKinds: fileKindsKey ? (fileKindsKey.split('\u0000') as AdvancedSearchFilters['fileKinds']) : [],
      categories: categoriesKey ? (categoriesKey.split('\u0000') as AdvancedSearchFilters['categories']) : [],
      years: yearsKey ? yearsKey.split('\u0000') : [],
      groups: groupsKey ? groupsKey.split('\u0000') : [],
      subjects: subjectsKey ? subjectsKey.split('\u0000') : [],
      classSlugs: classSlugsKey ? classSlugsKey.split('\u0000') : [],
      sources: sourcesKey ? (sourcesKey.split('\u0000') as AdvancedSearchFilters['sources']) : [],
    }),
    [
      debouncedQuery,
      debouncedExclude,
      filters.matchMode,
      filters.searchScope,
      filters.sortBy,
      fileKindsKey,
      categoriesKey,
      yearsKey,
      groupsKey,
      subjectsKey,
      classSlugsKey,
      sourcesKey,
    ]
  );

  // Defer result rendering slightly so input keystrokes stay responsive on low-end devices.
  const deferredFilters = useDeferredValue(effectiveFilters);

  const isActive = hasActiveSearchOrFilters(filters);

  const output = useMemo(() => {
    if (!hasActiveSearchOrFilters(deferredFilters)) {
      return { results: enrichedItems, error: null, highlightTerms: [] };
    }
    return executeAdvancedSearch(enrichedItems, deferredFilters, getFuseIndex);
  }, [enrichedItems, deferredFilters, getFuseIndex]);

  return {
    enrichedItems,
    facets,
    results: output.results,
    error: output.error,
    highlightTerms: output.highlightTerms,
    isActive,
  };
}
