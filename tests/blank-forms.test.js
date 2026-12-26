// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { blankFormPage, fetchBlankForm, pickBlankForm } from '@/lib/tax/blankForms';

const link = (code, yy) => `<a href="/content/dam/cra-arc/formspubs/pbg/${code}/${code}-fill-${yy}e.pdf">PDF</a>`;
const page = (code, years) => `<html>${years.map((yy) => link(code, yy)).join('')}</html>`;

describe('blank CRA forms', () => {
  it('takes the tax year’s version of a yearly form', () => {
    expect(pickBlankForm(page('t2200', ['23', '24', '25']), 'T2200', 2024)).toEqual({
      year: 2024,
      url: 'https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/t2200/t2200-fill-24e.pdf',
    });
  });

  it('takes the newest before the year while that year’s isn’t out', () => {
    expect(pickBlankForm(page('t778', ['24', '25']), 'T778', 2026).year).toBe(2025);
    expect(pickBlankForm(page('t1-m', ['25']), 'T1-M', 2025).url).toMatch(/t1-m\/t1-m-fill-25e\.pdf$/);
  });

  it('takes the newest of a form revised now and then', () => {
    expect(pickBlankForm(page('t2201', ['21', '23']), 'T2201', 2025).year).toBe(2023);
  });

  it('says when the page lists no fillable PDF', () => {
    expect(pickBlankForm('<html></html>', 'T2200', 2025)).toBeNull();
  });

  it('reads CRA’s page and the PDF each time, never from a cache', async () => {
    const calls = [];
    const fetcher = async (url, options) => {
      calls.push([url, options?.cache]);
      return url.endsWith('.html')
        ? { ok: true, text: async () => page('t2200', ['24', '25']) }
        : { ok: true, arrayBuffer: async () => new Uint8Array([37, 80, 68, 70]).buffer };
    };
    const got = await fetchBlankForm('T2200', 2025, fetcher);
    expect(got.year).toBe(2025);
    expect(got.fileName).toBe('T2200-2025-CRA.pdf');
    expect(got.bytes).toHaveLength(4);
    expect(calls).toEqual([
      [blankFormPage('T2200'), 'no-store'],
      ['https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/t2200/t2200-fill-25e.pdf', 'no-store'],
    ]);
  });

  it('says when canada.ca can’t be reached', async () => {
    await expect(fetchBlankForm('T2201', 2025, async () => ({ ok: false, status: 503 }))).rejects.toThrow(/503/);
  });
});

// With LIVE_CRA=1, gets each form from canada.ca itself
describe.skipIf(!process.env.LIVE_CRA)('blank CRA forms from canada.ca (LIVE_CRA)', () => {
  it.each(['T2200', 'T2201', 'T778', 'T1-M'])('%s', async (form) => {
    const got = await fetchBlankForm(form, 2025);
    expect(new TextDecoder().decode(got.bytes.slice(0, 4))).toBe('%PDF');
    console.log(form, got.year, got.url, got.bytes.length);
  }, 30000);
});
