import { getCurrentInstance, getCurrentScope, onMounted, onScopeDispose, shallowReadonly, shallowRef, toValue, watch } from 'vue';
import type { MaybeRefOrGetter, ShallowRef } from 'vue';
import { createLocalizationStore } from './core.js';
import type { LocalizationPayload, LocalizationSnapshot, LocalizationStore, LocalizationStoreOptions } from './core.js';

export interface VueLocalization {
    snapshot: Readonly<ShallowRef<LocalizationSnapshot>>;
    __: LocalizationSnapshot['__'];
    transChoice: LocalizationSnapshot['transChoice'];
    store: LocalizationStore;
}

/** A getter or ref follows server-prop replacements without an Inertia dependency. */
export function useTranslation(
    source: MaybeRefOrGetter<LocalizationPayload> | LocalizationStore,
    options?: LocalizationStoreOptions,
): VueLocalization {
    if (!getCurrentScope()) throw new Error('useTranslation requires a Vue setup or effect scope');
    const supplied = typeof source === 'object' && source !== null &&
        'getSnapshot' in source && typeof source.getSnapshot === 'function';
    const payload = (): LocalizationPayload => toValue(source as MaybeRefOrGetter<LocalizationPayload>);
    const store = supplied ? source : createLocalizationStore(payload(), options);
    const snapshot = shallowRef(store.getSnapshot());
    const refresh = (): void => { snapshot.value = store.getSnapshot(); };
    let unsubscribe = (): void => {};
    const connect = (): void => {
        unsubscribe = store.subscribe(refresh);
        refresh();
        if (!supplied) void store.update(payload());
    };
    if (!supplied) watch(payload, value => { void store.update(value); }, { flush: 'sync' });
    // Server rendering needs only the initial snapshot and creates no subscription.
    if (getCurrentInstance()) onMounted(connect);
    else connect();
    onScopeDispose(() => {
        unsubscribe();
        if (!supplied) store.dispose();
    });
    return {
        snapshot: shallowReadonly(snapshot),
        __: (key, replacements) => snapshot.value.__(key, replacements),
        transChoice: (key, count, replacements) => snapshot.value.transChoice(key, count, replacements),
        store,
    };
}

export type { LocalizationPayload, LocalizationSnapshot, LocalizationStore, LocalizationStoreOptions } from './core.js';
