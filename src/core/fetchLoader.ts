import { parseLocalizationPayload } from './store.js';
import type { LocalizationPayload, LocalizationMetadata } from './store.js';

export interface FetchLocalizationOptions {
    fetch?: typeof globalThis.fetch | undefined;
    timeoutMs?: number | undefined;
    headers?: HeadersInit | undefined;
    credentials?: RequestCredentials | undefined;
}

/** Optional native transport. Locale selection stays on the server endpoint. */
export function createFetchLocalizationLoader(
    endpoint = '/localization/dictionary',
    options: FetchLocalizationOptions = {},
): (metadata: LocalizationMetadata, signal: AbortSignal) => Promise<LocalizationPayload> {
    const timeoutMs = options.timeoutMs ?? 10000;
    if (!Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) throw new RangeError('timeoutMs must be between 1 and 2147483647');
    return async (_metadata, signal): Promise<LocalizationPayload> => {
        const controller = new AbortController();
        const relay = (): void => { controller.abort(signal.reason); };
        if (signal.aborted) relay();
        else signal.addEventListener('abort', relay, { once: true });
        const timeout = setTimeout(() => controller.abort(new DOMException('Localization request timed out', 'TimeoutError')), timeoutMs);
        let stopAbort = (): void => {};
        try {
            const aborted = new Promise<never>((_resolve, reject) => {
                const rejectAbort = (): void => { reject(controller.signal.reason); };
                if (controller.signal.aborted) rejectAbort();
                else controller.signal.addEventListener('abort', rejectAbort, { once: true });
                stopAbort = () => controller.signal.removeEventListener('abort', rejectAbort);
            });
            const request = (async (): Promise<LocalizationPayload> => {
                if (controller.signal.aborted) throw controller.signal.reason;
                const headers = new Headers(options.headers);
                if (!headers.has('Accept')) headers.set('Accept', 'application/json');
                const response = await (options.fetch ?? globalThis.fetch)(endpoint, {
                    signal: controller.signal, credentials: options.credentials ?? 'same-origin', headers,
                });
                if (!response.ok) {
                    void response.body?.cancel().catch(() => {});
                    throw new Error('Localization HTTP ' + response.status);
                }
                const data: unknown = await response.json();
                return parseLocalizationPayload(data);
            })();
            // Bound completion even if an injected transport ignores abort.
            return await Promise.race([request, aborted]);
        } finally {
            clearTimeout(timeout);
            stopAbort();
            signal.removeEventListener('abort', relay);
        }
    };
}
