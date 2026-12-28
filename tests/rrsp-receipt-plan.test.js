import { describe, expect, it } from 'vitest';
import { parseCraDocumentText } from '@/lib/portfolio/craParser';

// Made-up names and numbers, laid out as a group plan's RRSP receipt reads from its PDF
const receipt = ({ certificate, spouse = null, amount }) => `Tax Receipt for RRSP Contributions
POLICY NUMBER
CERTIFICATE NO. OWNER'S S.I.N NAME OF SPOUSE CONTRIBUTOR SPOUSE'S S.I.N. RECEIPT NUMBER
11112222
${certificate}
${spouse ? `111 222 333 ${spouse.name}\n${spouse.sin} 7654321` : '111 222 333\n7654321'}
PAID IN TAXATION YEAR 2025
PAID WITHIN 60 DAYS AFTER END OF 2025
A $0.00 B $${amount}
Example Owner
1 Example St
The Manufacturers Life Insurance Company`;

const read = (text) => parseCraDocumentText(text, { fileName: 'receipt.pdf' }).rows;

describe('an RRSP receipt says whose plan it is', () => {
  it('is spousal when its spouse contributor box is filled in', () => {
    const [row] = read(
      receipt({
        certificate: '9990001112S',
        spouse: { name: 'Contributor, Example', sin: '444 555 666' },
        amount: '95.19',
      }),
    );
    expect(row).toMatchObject({
      amount: 95.19,
      taxYear: 2025,
      description: 'Spousal RRSP · First 60 days of 2026',
      planKnown: true,
    });
  });

  it('is the owner’s own when that box is empty', () => {
    const [row] = read(receipt({ certificate: '9990001112', amount: '222.11' }));
    expect(row).toMatchObject({
      amount: 222.11,
      description: 'RRSP · First 60 days of 2026',
      planKnown: true,
    });
  });
});
