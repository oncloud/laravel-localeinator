import { onDestroy, onMount } from 'svelte';
import { readable, toStore } from 'svelte/store';
import type { Readable } from 'svelte/store';
import { createLocalizationStore } from './core.js';
import type { LocalizationPayload, LocalizationSnapshot, LocalizationStore, LocalizationStoreOptions } from './core.js';

export interface SvelteLocalization extends Readable<LocalizationSnapshot> {
    store: LocalizationStore;
    update: LocalizationStore['update'];
    dispose: () => void;
}

/** Use inside a Svelte component; a getter follows reactive server props. */
export function useTranslation(
    source: LocalizationPayload | (() => LocalizationPayload) | LocalizationStore,
    options?: LocalizationStoreOptions,
): SvelteLocalization {
    const supplied = typeof source === 'object' && source !== null &&
        'getSnapshot' in source && typeof source.getSnapshot === 'function';
    const payload = (): LocalizationPayload => typeof source === 'function'
        ? source() : source as LocalizationPayload;
    const store = supplied ? source : createLocalizationStore(payload(), options);
    const snapshots = readable(store.getSnapshot(), set => {
        const unsubscribe = store.subscribe(() => set(store.getSnapshot()));
        set(store.getSnapshot());
        return unsubscribe;
    });
    let stopSource = (): void => {};
    if (!supplied) onMount(() => {
        stopSource = toStore(payload).subscribe(value => { void store.update(value); });
        return () => stopSource();
    });
    const dispose = (): void => {
        stopSource();
        if (!supplied) store.dispose();
    };
    onDestroy(dispose);
    return { subscribe: snapshots.subscribe, store, update: store.update, dispose };
}

export type { LocalizationPayload, LocalizationSnapshot, LocalizationStore, LocalizationStoreOptions } from './core.js';
