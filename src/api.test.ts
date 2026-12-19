import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from './api';

afterEach(() => vi.unstubAllGlobals());

describe('API error diagnostics', () => {
  it('preserves a safe server reference without exposing internal error details', async () => {
    const requestId = '123e4567-e89b-12d3-a456-426614174000';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      headers: { get: () => requestId },
      json: async () => ({ error: 'An unexpected server error occurred.', requestId })
    }));

    await expect(api.login('probe@example.invalid', 'synthetic-test-password'))
      .rejects.toMatchObject({ name: 'ApiError', status: 500, requestId });
  });

  it('classifies network failures without forwarding browser error text', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('private network detail')));

    await expect(api.login('probe@example.invalid', 'synthetic-test-password'))
      .rejects.toMatchObject({ name: 'ApiError', status: 0, message: 'Unable to reach the API service.' });
    expect(ApiError).toBeDefined();
  });
});
