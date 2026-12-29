import React, { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { createLocalizationStore } from './core.js';
import type { LocalizationPayload, LocalizationSnapshot, LocalizationStore, LocalizationStoreOptions } from './core.js';

const Context = createContext<LocalizationStore | undefined>(undefined);

export type LaravelLocalizationProviderProps = {
    children?: ReactNode;
} & (
    | { localization: LocalizationPayload; options?: LocalizationStoreOptions; store?: undefined }
    | { store: LocalizationStore; localization?: LocalizationPayload; options?: undefined }
);

/** Pass the current server localization prop, or a store owned by the application. */
export function LaravelLocalizationProvider(props: LaravelLocalizationProviderProps): ReactElement {
    const supplied = props.store;
    // Payload changes update the existing request-local store below.
    const store = useMemo(() => {
        if (supplied) return supplied;
        if (!props.localization) throw new Error('A localization payload or store is required');
        return createLocalizationStore(props.localization, props.options);
    }, [supplied]);

    useEffect(() => {
        if (props.localization) void store.update(props.localization);
    }, [store, props.localization]);

    useEffect(() => {
        return () => {
            // StrictMode runs setup again after its simulated cleanup.
            if (!supplied) store.cancel();
        };
    }, [store, supplied]);

    return React.createElement(Context.Provider, { value: store }, props.children);
}

export function useTranslation(): LocalizationSnapshot {
    const store = useContext(Context);
    if (!store) throw new Error('useTranslation requires a LaravelLocalizationProvider');
    return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
}

export type { LocalizationPayload, LocalizationSnapshot, LocalizationStore, LocalizationStoreOptions } from './core.js';
