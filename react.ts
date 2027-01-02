import React, { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { createLocalizationStore } from './core.js';
import { previewLocalization } from './src/core/store.js';
import type { LocalizationPayload, LocalizationSnapshot, LocalizationStore, LocalizationStoreOptions } from './core.js';

interface LocalizationSource extends Pick<LocalizationStore, 'subscribe' | 'getSnapshot' | 'getServerSnapshot'> {
    synchronize(): () => void;
}
const Context = createContext<LocalizationSource | undefined>(undefined);

function createSource(store: LocalizationStore, payload: LocalizationPayload | undefined, serverSnapshot: LocalizationSnapshot): LocalizationSource {
    const listeners = new Set<() => void>();
    let acknowledged = payload === undefined;
    let observed = store.getSnapshot();
    let projected = payload ? previewLocalization(store, payload, observed) : observed;
    return {
        subscribe: listener => {
            listeners.add(listener);
            const unsubscribe = store.subscribe(listener);
            return () => { listeners.delete(listener); unsubscribe(); };
        },
        getSnapshot: () => {
            const latest = store.getSnapshot();
            if (acknowledged || !payload) return latest;
            // Cache only this render-local projection, never the underlying store.
            if (latest !== observed) {
                observed = latest;
                projected = previewLocalization(store, payload, latest);
            }
            return projected;
        },
        getServerSnapshot: () => serverSnapshot,
        synchronize: () => {
            if (!payload) return () => {};
            let current = true;
            const acknowledge = (): void => {
                if (!current || acknowledged) return;
                acknowledged = true;
                // A no-op store update may emit nothing even though the view now
                // delegates to its live snapshot instead of the projection.
                for (const listener of [...listeners]) listener();
            };
            const completion = store.update(payload);
            const updated = store.getSnapshot();
            if (previewLocalization(store, payload, updated) === updated) acknowledge();
            else void completion.then(acknowledge);
            return () => { current = false; };
        },
    };
}

export type LaravelLocalizationProviderProps = {
    children?: ReactNode;
} & (
    | { localization: LocalizationPayload; options?: LocalizationStoreOptions; store?: undefined }
    | { store: LocalizationStore; localization?: LocalizationPayload; options?: undefined }
);

/** Pass the current server localization prop, or a store owned by the application. */
export function LaravelLocalizationProvider(props: LaravelLocalizationProviderProps): ReactElement {
    const supplied = props.store;
    // Construction is request-local and has no I/O. Later renders never mutate it.
    const store = useMemo(() => {
        if (supplied) return supplied;
        if (!props.localization) throw new Error('A localization payload or store is required');
        return createLocalizationStore(props.localization, props.options);
    }, [supplied]);

    const payload = props.localization;
    // Capture the initial server selection for this store's entire lifetime,
    // including descendants that hydrate after later client-side updates.
    const serverSnapshot = useMemo(() => payload ? previewLocalization(store, payload, store.getServerSnapshot()) : store.getServerSnapshot(),
        [store]);
    const source = useMemo(() => createSource(store, payload, serverSnapshot), [store, payload, serverSnapshot]);

    // Only committed revisions populate the cache, abort or start requests.
    useEffect(source.synchronize, [source]);

    useEffect(() => {
        return () => {
            // StrictMode runs setup again after its simulated cleanup.
            if (!supplied) store.cancel();
        };
    }, [store, supplied]);

    return React.createElement(Context.Provider, { value: source }, props.children);
}

export function useTranslation(): LocalizationSnapshot {
    const source = useContext(Context);
    if (!source) throw new Error('useTranslation requires a LaravelLocalizationProvider');
    return useSyncExternalStore(source.subscribe, source.getSnapshot, source.getServerSnapshot);
}

export type { LocalizationPayload, LocalizationSnapshot, LocalizationStore, LocalizationStoreOptions } from './core.js';
