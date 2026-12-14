import { describe, expect, it } from 'vitest';
import { GET as healthGet } from '@/app/api/health/route';

describe('Phase 1 smoke test', () => {
  it('returns healthy status from /api/health', async () => {
    const response = await healthGet();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.service).toBe('unified-wealth');
  });
});
