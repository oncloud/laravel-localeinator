import { translateLaravel, chooseLaravel } from '../laravel/translator.js';
import type { LaravelReplacements } from '../laravel/translator.js';
import type { TranslationDictionary } from './types.js';

export interface LocalizationPayload {
    locale: string;
    version: string;
    fallbackLocale?: string | undefined;
    fallbackVersion?: string | undefined;
    translations?: TranslationDictionary | undefined;
    fallbackTranslations?: TranslationDictionary | undefined;
}
export interface LocalizationMetadata {
    locale: string;
    version: string;
    fallbackLocale: string;
    fallbackVersion: string;
}
export interface LocalizationSnapshot {
    readonly locale: string;
    readonly fallbackLocale: string;
    readonly version: string;
    readonly fallbackVersion: string;
    readonly loading: boolean;
    readonly error: unknown | null;
    readonly __: (key: string, replacements?: LaravelReplacements) => string;
    readonly transChoice: (key: string, count: number, replacements?: LaravelReplacements) => string;
}
export interface LocalizationStoreOptions {
    load?: ((metadata: LocalizationMetadata, signal: AbortSignal) => Promise<LocalizationPayload>) | undefined;
    maxCachedLocales?: number | undefined;
}
export interface LocalizationStore {
    getSnapshot(): LocalizationSnapshot;
    getServerSnapshot(): LocalizationSnapshot;
    getRequestHeaders(): Record<string, string>;
    subscribe(listener: () => void): () => void;
    update(payload: LocalizationPayload): Promise<void>;
    cancel(): void;
    dispose(): void;
    __(key: string, replacements?: LaravelReplacements): string;
    transChoice(key: string, count: number, replacements?: LaravelReplacements): string;
}
const EMPTY: TranslationDictionary = Object.freeze({});
const isRecord = (value: unknown): value is TranslationDictionary =>
    value !== null && typeof value === 'object' && !Array.isArray(value);
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

function metadataFor(payload: unknown): LocalizationMetadata {
    if (!isRecord(payload) || !nonempty(payload.locale) || !nonempty(payload.version)) {
        throw new TypeError('Expected server localization locale and version strings');
    }
    if (payload.fallbackLocale !== undefined && !nonempty(payload.fallbackLocale)) throw new TypeError('Expected a fallback locale string');
    if (payload.fallbackVersion !== undefined && !nonempty(payload.fallbackVersion)) throw new TypeError('Expected a fallback version string');
    for (const dictionary of [payload.translations, payload.fallbackTranslations]) {
        if (dictionary !== undefined && !isRecord(dictionary)) throw new TypeError('Expected a translation object');
    }
    const fallbackLocale = payload.fallbackLocale ?? payload.locale;
    return {
        locale: payload.locale, version: payload.version, fallbackLocale,
        fallbackVersion: fallbackLocale === payload.locale ? payload.version : payload.fallbackVersion ?? payload.version,
    };
}
/** Validate network data without asserting an unknown JSON shape. */
export function parseLocalizationPayload(value: unknown): LocalizationPayload {
    const metadata = metadataFor(value);
    if (!isRecord(value)) throw new TypeError('Expected a localization object');
    const payload: LocalizationPayload = { ...metadata };
    if (isRecord(value.translations)) payload.translations = value.translations;
    if (isRecord(value.fallbackTranslations)) payload.fallbackTranslations = value.fallbackTranslations;
    return payload;
}
const sameMetadata = (a: LocalizationMetadata, b: LocalizationMetadata): boolean =>
    a.locale === b.locale && a.version === b.version && a.fallbackLocale === b.fallbackLocale && a.fallbackVersion === b.fallbackVersion;

function snapshotFor(meta: LocalizationMetadata, current: TranslationDictionary, fallback: TranslationDictionary,
    loading: boolean, error: unknown | null): LocalizationSnapshot {
    return Object.freeze({
        ...meta, loading, error,
        __: (key: string, replacements?: LaravelReplacements): string => translateLaravel(current, fallback, key, replacements),
        transChoice: (key: string, count: number, replacements?: LaravelReplacements): string =>
            chooseLaravel(current, fallback, key, count, replacements, meta.locale, meta.fallbackLocale),
    });
}

type Preview = (payload: LocalizationPayload, observed: LocalizationSnapshot) => LocalizationSnapshot;
const previews = new WeakMap<LocalizationStore, Preview>();

/** @internal Pure render projection; never updates a store, its LRU, or its requests. */
export function previewLocalization(store: LocalizationStore, payload: LocalizationPayload, observed: LocalizationSnapshot): LocalizationSnapshot {
    const preview = previews.get(store);
    if (preview) return preview(payload, observed);
    const meta = metadataFor(payload);
    if (sameMetadata(meta, observed) && payload.translations === undefined) return observed;
    // A structural custom store has no cache-reading API. Only supplied dictionaries
    // are knowable until its committed update publishes the actual loading/error state.
    const primary = payload.translations;
    const fallback = meta.locale === meta.fallbackLocale ? primary : payload.fallbackTranslations;
    return snapshotFor(meta, primary ?? EMPTY, fallback ?? EMPTY, primary === undefined, null);
}

/** Per-request/per-client state. Construction never performs I/O or reads browser storage. */
export function createLocalizationStore(initial: LocalizationPayload, options: LocalizationStoreOptions = {}): LocalizationStore {
    const limit = options.maxCachedLocales ?? 4;
    if (!Number.isInteger(limit) || limit < 2) throw new RangeError('maxCachedLocales must be an integer of at least two');
    const cache = new Map<string, { version: string; dictionary: TranslationDictionary }>();
    const listeners = new Set<() => void>();
    let metadata = metadataFor(initial);
    let disposed = false;
    let generation = 0;
    let active: { metadata: LocalizationMetadata; controller: AbortController; promise: Promise<void> } | null = null;
    const read = (locale: string, version: string): TranslationDictionary | undefined => {
        const entry = cache.get(locale);
        if (!entry || entry.version !== version) return undefined;
        cache.delete(locale);
        cache.set(locale, entry);
        return entry.dictionary;
    };
    const write = (locale: string, version: string, dictionary: TranslationDictionary): void => {
        const prior = cache.get(locale);
        if (prior?.version === version) return;
        cache.delete(locale);
        cache.set(locale, { version, dictionary });
        while (cache.size > limit) {
            // Metadata-only updates may still need either cached dictionary.
            // Reserve both next-snapshot versions before admitting new entries.
            let removed = false;
            for (const [name, entry] of cache) {
                const needed = name === metadata.locale && entry.version === metadata.version ||
                    name === metadata.fallbackLocale && entry.version === metadata.fallbackVersion;
                if (!needed) {
                    cache.delete(name);
                    removed = true;
                    break;
                }
            }
            if (!removed) break;
        }
    };
    const remember = (payload: LocalizationPayload, meta: LocalizationMetadata): void => {
        if (payload.translations !== undefined) write(meta.locale, meta.version, payload.translations);
        if (payload.fallbackTranslations !== undefined && meta.fallbackLocale !== meta.locale) {
            write(meta.fallbackLocale, meta.fallbackVersion, payload.fallbackTranslations);
        }
    };
    remember(initial, metadata);
    let renderedPrimary = read(metadata.locale, metadata.version) ?? EMPTY;
    let renderedFallback = read(metadata.fallbackLocale, metadata.fallbackVersion) ?? EMPTY;
    const missingPrimary = (): boolean => read(metadata.locale, metadata.version) === undefined;
    const missingDictionary = (): boolean => missingPrimary() || read(metadata.fallbackLocale, metadata.fallbackVersion) === undefined;
    const contents = new WeakMap<LocalizationSnapshot, { primary: TranslationDictionary; fallback: TranslationDictionary }>();
    const makeSnapshot = (loading: boolean, error: unknown | null): LocalizationSnapshot => {
        const value = snapshotFor(metadata, renderedPrimary, renderedFallback, loading, error);
        contents.set(value, { primary: renderedPrimary, fallback: renderedFallback });
        return value;
    };
    const initialError = missingPrimary() && !options.load ? new Error('Missing primary dictionary; supply translations or a loader') : null;
    let snapshot = makeSnapshot(missingPrimary() && Boolean(options.load), initialError);
    const serverSnapshot = snapshot;
    const commit = (loading: boolean, error: unknown | null): void => {
        const primary = read(metadata.locale, metadata.version) ?? EMPTY;
        const fallback = read(metadata.fallbackLocale, metadata.fallbackVersion) ?? EMPTY;
        if (snapshot.locale === metadata.locale && snapshot.fallbackLocale === metadata.fallbackLocale &&
            snapshot.version === metadata.version && snapshot.fallbackVersion === metadata.fallbackVersion && snapshot.loading === loading && snapshot.error === error &&
            renderedPrimary === primary && renderedFallback === fallback) return;
        renderedPrimary = primary;
        renderedFallback = fallback;
        snapshot = makeSnapshot(loading, error);
        for (const listener of [...listeners]) listener();
    };
    const abortActive = (): void => {
        const previous = active;
        active = null; // Abort listeners can synchronously publish a newer update.
        previous?.controller.abort();
    };
    const cancel = (): void => {
        const intent = ++generation;
        abortActive();
        if (!disposed && generation === intent) commit(false, snapshot.error);
    };
    const update = (payload: LocalizationPayload): Promise<void> => {
        if (disposed) return Promise.reject(new Error('Localization store is disposed'));
        const next = metadataFor(payload);
        if (active && sameMetadata(active.metadata, next) && payload.translations === undefined && payload.fallbackTranslations === undefined) return active.promise;
        const intent = ++generation;
        abortActive();
        if (disposed || generation !== intent) return Promise.resolve();
        metadata = next;
        remember(payload, next);
        const load = options.load;
        if (!missingDictionary() || !load) {
            commit(false, missingPrimary() ? new Error('Missing primary dictionary; supply translations or a loader') : null);
            return Promise.resolve();
        }
        const controller = new AbortController();
        const record = { metadata: next, controller, promise: Promise.resolve() };
        active = record;
        const isCurrent = (): boolean => !disposed && generation === intent && active === record && !controller.signal.aborted;
        record.promise = (async (): Promise<void> => {
            await Promise.resolve();
            if (!isCurrent()) return;
            try {
                const loaded = await load(next, controller.signal);
                if (!isCurrent()) return;
                const received = metadataFor(loaded);
                if (!sameMetadata(next, received)) throw new Error('Dictionary response does not match the current server locale/version');
                remember(loaded, received);
                if (missingDictionary()) throw new Error('Dictionary response is missing current or fallback translations');
                commit(false, null);
            } catch (error: unknown) {
                if (isCurrent()) commit(false, error);
            } finally { if (active === record) active = null; }
        })();
        commit(missingPrimary(), null); // Publish only after ownership/promise are established.
        return record.promise;
    };
    const store: LocalizationStore = {
        getSnapshot: () => snapshot, getServerSnapshot: () => serverSnapshot,
        getRequestHeaders: () => {
            const headers: Record<string, string> = {};
            if (read(metadata.locale, metadata.version)) {
                headers['X-Localeinator-Locale'] = metadata.locale;
                headers['X-Localeinator-Version'] = metadata.version;
            }
            if (read(metadata.fallbackLocale, metadata.fallbackVersion)) {
                headers['X-Localeinator-Fallback-Locale'] = metadata.fallbackLocale;
                headers['X-Localeinator-Fallback-Version'] = metadata.fallbackVersion;
            }
            return headers;
        },
        subscribe: listener => {
            if (disposed) throw new Error('Localization store is disposed');
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        },
        update, cancel,
        dispose: () => { disposed = true; generation++; abortActive(); listeners.clear(); cache.clear(); },
        __: (key, replacements) => snapshot.__(key, replacements),
        transChoice: (key, count, replacements) => snapshot.transChoice(key, count, replacements),
    };
    previews.set(store, (payload, observed) => {
        const next = metadataFor(payload);
        const peek = (locale: string, version: string): TranslationDictionary | undefined => {
            const entry = cache.get(locale);
            return entry?.version === version ? entry.dictionary : undefined;
        };
        const cachedPrimary = peek(next.locale, next.version);
        const cachedFallback = peek(next.fallbackLocale, next.fallbackVersion);
        const primary = cachedPrimary ?? payload.translations;
        const fallback = next.locale === next.fallbackLocale ? primary : cachedFallback ?? payload.fallbackTranslations;
        // Keep live loading/errors and the immutable SSR snapshot when already aligned.
        // Cached data may be newer than getServerSnapshot(), so compare its contents
        // before deciding that a full supplied payload needs no projection.
        if (sameMetadata(next, observed)) {
            if (payload.translations === undefined && payload.fallbackTranslations === undefined) return observed;
            const prior = contents.get(observed);
            if (prior?.primary === (primary ?? EMPTY) && prior.fallback === (fallback ?? EMPTY)) return observed;
        }
        return snapshotFor(next, primary ?? EMPTY, fallback ?? EMPTY,
            primary === undefined && Boolean(options.load),
            primary === undefined && !options.load ? new Error('Missing primary dictionary; supply translations or a loader') : null);
    });
    return store;
}
