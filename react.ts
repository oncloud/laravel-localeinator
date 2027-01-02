import React, { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { createLocalizationStore } from './core.js';
import { previewLocalization } from './src/core/store.js';
import type { LocalizationPayload, LocalizationSnapshot, LocalizationStore, LocalizationStoreOptions } from './core.js';

const Context = createContext<LocalizationSnapshot | undefined>(undefined);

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

    const observed = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
    const [committed, setCommitted] = useState<{ store: LocalizationStore; payload: LocalizationPayload | undefined }>();
    const payload = props.localization;
    const pending = committed?.store !== store || committed.payload !== payload;
    const snapshot = useMemo(() => payload && pending ? previewLocalization(store, payload, observed) : observed,
        [store, payload, pending, observed]);

    useEffect(() => {
        // Children already rendered the new payload. Only committed revisions may
        // populate the cache, abort old requests or start a new dictionary request.
        let current = true;
        const acknowledge = (): void => { if (current) setCommitted({ store, payload }); };
        if (payload) {
            const completion = store.update(payload);
            const updated = store.getSnapshot();
            // Native stores publish their target state synchronously. An opaque
            // custom store may publish later: keep projecting until it finishes.
            if (previewLocalization(store, payload, updated) === updated) acknowledge();
            else void completion.then(acknowledge);
        } else acknowledge();
        return () => { current = false; };
    }, [store, payload]);

    useEffect(() => {
        return () => {
            // StrictMode runs setup again after its simulated cleanup.
            if (!supplied) store.cancel();
        };
    }, [store, supplied]);

    return React.createElement(Context.Provider, { value: snapshot }, props.children);
}

export function useTranslation(): LocalizationSnapshot {
    const snapshot = useContext(Context);
    if (!snapshot) throw new Error('useTranslation requires a LaravelLocalizationProvider');
    return snapshot;
}

export type { LocalizationPayload, LocalizationSnapshot, LocalizationStore, LocalizationStoreOptions } from './core.js';
