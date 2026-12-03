import {describe, expect, test} from 'bun:test';

import {createClaudeProvider, claudeProviderConfig} from '../../shared/providers/claude.js';

function createJsonResponse(status, payload) {
    return {
        ok: status >= 200 && status < 300,
        status,
        async json() {
            return payload;
        },
    };
}

function createJsonResponseWithHeaders(status, payload, headers) {
    const map = new Map(Object.entries(headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    return {
        ...createJsonResponse(status, payload),
        headers: {
            get(name) {
                return map.get(String(name).toLowerCase()) ?? null;
            },
        },
    };
}

describe('Claude provider', () => {
    test('sends a claude-code user agent on the usage request', async () => {
        // The usage endpoint throttles clients whose User-Agent does not
        // start with "claude-code/" far harder (observed 2026-12-03): without
        // it the widget kept getting 429 and showed no percentage.
        let usageHeaders = null;
        const provider = createClaudeProvider({
            readTextFile: async () => JSON.stringify({
                claudeAiOauth: {accessToken: 'token', refreshToken: 'refresh'},
            }),
            fetch: async (url, options) => {
                if (url !== claudeProviderConfig.USAGE_ENDPOINT)
                    throw new Error(`Unexpected URL: ${url}`);

                usageHeaders = options.headers;
                return createJsonResponse(200, {
                    five_hour: {utilization: 10, resets_at: '2026-02-09T00:00:00.000Z'},
                    seven_day: {utilization: 20, resets_at: '2026-02-12T00:00:00.000Z'},
                });
            },
        });

        const result = await provider.getUsage();

        expect(result.ok).toBe(true);
        expect(usageHeaders['user-agent']).toMatch(/^claude-code\/\S+/);
    });

    test('returns missing_creds when credentials file is absent', async () => {
        const provider = createClaudeProvider({
            readTextFile: async () => {
                throw new Error('ENOENT');
            },
            fetch: async () => createJsonResponse(200, {}),
        });

        const result = await provider.getUsage();

        expect(result.ok).toBe(false);
        expect(result.error.code).toBe('missing_creds');
    });

    test('returns parse_error when credentials JSON is invalid', async () => {
        const provider = createClaudeProvider({
            readTextFile: async () => '{bad json',
            fetch: async () => createJsonResponse(200, {}),
        });

        const result = await provider.getUsage();

        expect(result.ok).toBe(false);
        expect(result.error.code).toBe('parse_error');
    });

    test('refreshes when token is expired then normalizes usage response', async () => {
        const calls = [];
        const fetchMock = async (url, options) => {
            calls.push({url, options});

            if (url === claudeProviderConfig.REFRESH_ENDPOINT) {
                return createJsonResponse(200, {
                    access_token: 'fresh-token',
                    expires_at: new Date(Date.now() + 60_000).toISOString(),
                });
            }

            if (url === claudeProviderConfig.USAGE_ENDPOINT) {
                expect(options.headers['anthropic-beta']).toBe('oauth-2025-04-20');
                expect(options.headers.authorization).toBe('Bearer fresh-token');

                return createJsonResponse(200, {
                    five_hour: {
                        utilization: 40,
                        resets_at: '2026-02-09T00:00:00.000Z',
                    },
                    seven_day: {
                        utilization: 75,
                        resets_at: '2026-02-12T00:00:00.000Z',
                    },
                });
            }

            throw new Error(`Unexpected URL: ${url}`);
        };

        const provider = createClaudeProvider({
            readTextFile: async () => JSON.stringify({
                claudeAiOauth: {
                    access_token: 'stale-token',
                    refresh_token: 'refresh-token',
                    expires_at: new Date(Date.now() - 60_000).toISOString(),
                },
            }),
            fetch: fetchMock,
        });

        const result = await provider.getUsage();

        expect(result.ok).toBe(true);
        expect(result.data).toEqual({
            sessionRemainingPct: 60,
            weeklyRemainingPct: 25,
            sessionResetsAtIso: '2026-02-09T00:00:00.000Z',
            weeklyResetsAtIso: '2026-02-12T00:00:00.000Z',
        });
        expect(calls.map((entry) => entry.url)).toEqual([
            claudeProviderConfig.REFRESH_ENDPOINT,
            claudeProviderConfig.USAGE_ENDPOINT,
        ]);
    });

    test('does not refresh the token when usage answers 403', async () => {
        // A 403 is an organization policy refusal (permission_error,
        // "oauth_not_allowed_for_organization"), not an expired token: a
        // refresh cannot fix it, and refreshing on every poll would spend the
        // refresh token that Claude Code itself relies on.
        const urls = [];
        const provider = createClaudeProvider({
            readTextFile: async () => JSON.stringify({
                claudeAiOauth: {accessToken: 'token', refreshToken: 'refresh'},
            }),
            fetch: async (url) => {
                urls.push(url);
                if (url === claudeProviderConfig.USAGE_ENDPOINT)
                    return createJsonResponse(403, {});

                return createJsonResponse(200, {access_token: 'new-token'});
            },
        });

        const result = await provider.getUsage();

        expect(result.ok).toBe(false);
        expect(result.error.code).toBe('auth_expired');
        expect(urls).toEqual([claudeProviderConfig.USAGE_ENDPOINT]);
    });

    test('refreshes after usage 401 and retries once', async () => {
        let usageCallCount = 0;

        const provider = createClaudeProvider({
            readTextFile: async () => JSON.stringify({
                claudeAiOauth: {
                    access_token: 'initial-token',
                    refresh_token: 'refresh-token',
                },
            }),
            fetch: async (url, options) => {
                if (url === claudeProviderConfig.USAGE_ENDPOINT) {
                    usageCallCount += 1;

                    if (usageCallCount === 1)
                        return createJsonResponse(401, {});

                    expect(options.headers.authorization).toBe('Bearer retried-token');
                    return createJsonResponse(200, {
                        five_hour: {utilization: 10, resets_at: '2026-02-09T00:00:00.000Z'},
                        seven_day: {utilization: 50, resets_at: '2026-02-12T00:00:00.000Z'},
                    });
                }

                if (url === claudeProviderConfig.REFRESH_ENDPOINT) {
                    return createJsonResponse(200, {
                        access_token: 'retried-token',
                    });
                }

                throw new Error(`Unexpected URL: ${url}`);
            },
        });

        const result = await provider.getUsage();

        expect(result.ok).toBe(true);
        expect(usageCallCount).toBe(2);
        expect(result.data.sessionRemainingPct).toBe(90);
    });

    test('returns auth_expired when refresh is rejected', async () => {
        const provider = createClaudeProvider({
            readTextFile: async () => JSON.stringify({
                claudeAiOauth: {
                    access_token: 'expired',
                    refresh_token: 'bad-refresh',
                    expires_at: new Date(Date.now() - 60_000).toISOString(),
                },
            }),
            fetch: async (url) => {
                if (url === claudeProviderConfig.REFRESH_ENDPOINT)
                    return createJsonResponse(401, {});

                throw new Error(`Unexpected URL: ${url}`);
            },
        });

        const result = await provider.getUsage();

        expect(result.ok).toBe(false);
        expect(result.error.code).toBe('auth_expired');
    });

    test('uses the default credentials path with home dir expansion when no override is given', async () => {
        let requestedPath = null;
        const provider = createClaudeProvider({
            homeDir: '/home/user',
            readTextFile: async (path) => {
                requestedPath = path;
                throw new Error('ENOENT');
            },
            fetch: async () => createJsonResponse(200, {}),
        });

        await provider.getUsage();

        expect(requestedPath).toBe('/home/user/.claude/.credentials.json');
    });

    test('reads credentials from a custom credentialsPath option, expanding ~ the same way', async () => {
        let requestedPath = null;
        const provider = createClaudeProvider({
            credentialsPath: '~/.claude-work/.credentials.json',
            homeDir: '/home/user',
            readTextFile: async (path) => {
                requestedPath = path;
                return JSON.stringify({
                    claudeAiOauth: {
                        access_token: 'work-token',
                        refresh_token: 'refresh-token',
                    },
                });
            },
            fetch: async (url) => {
                if (url === claudeProviderConfig.USAGE_ENDPOINT) {
                    return createJsonResponse(200, {
                        five_hour: {utilization: 20, resets_at: '2026-02-09T00:00:00.000Z'},
                        seven_day: {utilization: 30, resets_at: '2026-02-12T00:00:00.000Z'},
                    });
                }

                throw new Error(`Unexpected URL: ${url}`);
            },
        });

        const result = await provider.getUsage();

        expect(requestedPath).toBe('/home/user/.claude-work/.credentials.json');
        expect(result.ok).toBe(true);
    });

    test('parses a numeric Retry-After header (seconds) on a 429 usage response', async () => {
        const provider = createClaudeProvider({
            readTextFile: async () => JSON.stringify({
                claudeAiOauth: {access_token: 'token', refresh_token: 'refresh-token'},
            }),
            fetch: async (url) => {
                if (url === claudeProviderConfig.USAGE_ENDPOINT)
                    return createJsonResponseWithHeaders(429, {}, {'retry-after': '5'});

                throw new Error(`Unexpected URL: ${url}`);
            },
        });

        const result = await provider.getUsage();

        expect(result.ok).toBe(false);
        expect(result.error.code).toBe('rate_limited');
        expect(result.error.retryAfterMs).toBe(5_000);
    });

    test('parses an HTTP-date Retry-After header using the injected nowMs', async () => {
        const nowMs = Date.parse('2026-02-09T10:00:00.000Z');
        const provider = createClaudeProvider({
            nowMs: () => nowMs,
            readTextFile: async () => JSON.stringify({
                claudeAiOauth: {access_token: 'token', refresh_token: 'refresh-token'},
            }),
            fetch: async (url) => {
                if (url === claudeProviderConfig.USAGE_ENDPOINT) {
                    return createJsonResponseWithHeaders(429, {}, {
                        'Retry-After': 'Mon, 09 Feb 2026 10:00:10 GMT',
                    });
                }

                throw new Error(`Unexpected URL: ${url}`);
            },
        });

        const result = await provider.getUsage();

        expect(result.error.retryAfterMs).toBe(10_000);
    });

    test('omits retryAfterMs when a 429 response has no Retry-After header', async () => {
        const provider = createClaudeProvider({
            readTextFile: async () => JSON.stringify({
                claudeAiOauth: {access_token: 'token', refresh_token: 'refresh-token'},
            }),
            fetch: async (url) => {
                if (url === claudeProviderConfig.USAGE_ENDPOINT)
                    return createJsonResponse(429, {});

                throw new Error(`Unexpected URL: ${url}`);
            },
        });

        const result = await provider.getUsage();

        expect(result.error.code).toBe('rate_limited');
        expect(result.error.retryAfterMs).toBeUndefined();
    });

    test('parses Retry-After on a 429 from the refresh endpoint too', async () => {
        const provider = createClaudeProvider({
            readTextFile: async () => JSON.stringify({
                claudeAiOauth: {
                    access_token: 'expired',
                    refresh_token: 'refresh-token',
                    expires_at: new Date(Date.now() - 60_000).toISOString(),
                },
            }),
            fetch: async (url) => {
                if (url === claudeProviderConfig.REFRESH_ENDPOINT)
                    return createJsonResponseWithHeaders(429, {}, {'retry-after': '12'});

                throw new Error(`Unexpected URL: ${url}`);
            },
        });

        const result = await provider.getUsage();

        expect(result.error.code).toBe('rate_limited');
        expect(result.error.retryAfterMs).toBe(12_000);
    });

    test('returns network_error when fetch throws', async () => {
        const provider = createClaudeProvider({
            readTextFile: async () => JSON.stringify({
                claudeAiOauth: {
                    access_token: 'token',
                    refresh_token: 'refresh-token',
                },
            }),
            fetch: async () => {
                throw new Error('network down');
            },
        });

        const result = await provider.getUsage();

        expect(result.ok).toBe(false);
        expect(result.error.code).toBe('network_error');
    });
});
