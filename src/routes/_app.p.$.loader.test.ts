/**
 * Copyright 2026 Salesforce, Inc.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { mockAltSiteObject } from '@/test-utils/config';
import { ApiError } from '@/scapi';
import { NormalizedApiError } from '@/lib/api/normalized-api-error';
import { appConfigContext } from '@salesforce/storefront-next-runtime/config';
import { siteContext } from '@salesforce/storefront-next-runtime/site-context';
// @sfdc-extension-block-start SFDC_EXT_BOPIS
vi.mock('@/extensions/store-locator/lib/resolve-selected-store.server', () => ({
    resolveSelectedStore: vi.fn(() => Promise.resolve({ selectedStoreInfo: null, store: null, error: null })),
}));
// @sfdc-extension-block-end SFDC_EXT_BOPIS

const { mockFetchProductById, mockAttemptRouteSeoFallback } = vi.hoisted(() => ({
    mockFetchProductById: vi.fn(),
    mockAttemptRouteSeoFallback: vi.fn(),
}));

vi.mock('@/lib/api/products.server', () => ({ fetchProductById: mockFetchProductById }));
vi.mock('@/lib/seo/route-fallback.server', () => ({ attemptRouteSeoFallback: mockAttemptRouteSeoFallback }));
vi.mock('@/lib/page-designer/page-loader.server', () => ({
    fetchPageWithComponentData: vi.fn(() => Promise.resolve({ id: 'pdp', regions: [] })),
}));
vi.mock('../lib/pdp-recommendations.server', () => ({
    fetchRoomCandidatePool: vi.fn(() => Promise.resolve([])),
    deriveYouMightAlsoLike: vi.fn(),
    deriveCompleteTheRoom: vi.fn(),
}));
vi.mock('../lib/service-addons.server', () => ({ fetchServiceAddons: vi.fn() }));
vi.mock('@salesforce/storefront-next-runtime/i18n', () => ({
    getTranslation: vi.fn(() => ({ t: (key: string) => key, i18next: { t: (key: string) => key } })),
}));

import { loader } from './_app.p.$';

describe('Furniture product route loader fallback', () => {
    let activeAppConfig: object = {};
    const context = {
        get: vi.fn((key) => {
            if (key === siteContext) {
                return {
                    currency: 'USD',
                    site: { ...mockAltSiteObject, id: 'test-site' },
                    locale: { id: 'en-US', preferredCurrency: 'USD' },
                };
            }
            if (key === appConfigContext) {
                return activeAppConfig;
            }
            return undefined;
        }),
    } as any;
    const invoke = (path: string) => {
        const request = new Request(`https://example.com/p/${path}`);
        return loader({
            request,
            params: { siteId: 'test-site', localeId: 'en-US', '*': path },
            context,
            url: new URL(request.url),
            pattern: '/p/*',
        });
    };

    beforeEach(() => {
        vi.clearAllMocks();
        activeAppConfig = {};
        mockAttemptRouteSeoFallback.mockResolvedValue(undefined);
    });

    test('301-redirects a stale slug from the existing product lookup', async () => {
        activeAppConfig = {
            url: {
                seoRoutes: {
                    'test-site': {
                        product: { prefix: 'p' },
                        category: { prefix: 'c', mode: 'id-suffix' },
                    },
                },
            },
        };
        mockFetchProductById.mockResolvedValueOnce({ id: 'chair-123', slug: 'current café' });
        const request = new Request('https://example.com/p/old-slug/chair-123?color=blue');

        const response = await loader({
            request,
            params: { siteId: 'test-site', localeId: 'en-US', '*': 'stale-route-param' },
            context,
            url: new URL(request.url),
            pattern: '/p/*',
        }).then(
            () => undefined,
            (error: unknown) => error as Response
        );

        expect(response?.status).toBe(301);
        expect(response?.headers.get('Location')).toBe('/p/current%20caf%C3%A9/chair-123?color=blue');
        expect(mockFetchProductById).toHaveBeenCalledOnce();
        expect(mockAttemptRouteSeoFallback).not.toHaveBeenCalled();
    });

    test('uses the unchanged .html path ID without fallback on primary success', async () => {
        mockFetchProductById.mockResolvedValue({ id: 'legacy.html' });
        await invoke('legacy.html');
        expect(mockFetchProductById.mock.calls[0][1]).toBe('legacy.html');
        expect(mockAttemptRouteSeoFallback).not.toHaveBeenCalled();
    });

    test('attempts fallback once only for an authoritative path 404', async () => {
        mockFetchProductById.mockRejectedValue(furnitureLoaderError(404));
        await expect(invoke('missing')).rejects.toBeInstanceOf(Response);
        expect(mockAttemptRouteSeoFallback).toHaveBeenCalledOnce();
    });

    test('does not attempt fallback for a non-404 failure', async () => {
        mockFetchProductById.mockRejectedValue(furnitureLoaderError(500));
        await expect(invoke('failure')).rejects.toBeInstanceOf(Response);
        expect(mockAttemptRouteSeoFallback).not.toHaveBeenCalled();
    });
});

function furnitureLoaderError(status: number): NormalizedApiError {
    return new NormalizedApiError(
        new ApiError({
            status,
            statusText: 'Failure',
            headers: new Headers(),
            body: { type: 'Failure', title: 'Failure', detail: 'failure' },
            rawBody: '{}',
            url: 'https://api.example.com/products/failure',
            method: 'GET',
        })
    );
}
