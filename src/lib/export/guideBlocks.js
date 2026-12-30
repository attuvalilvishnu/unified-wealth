/**
 * A "How it works" guide, as the page draws it, turned into plain blocks the PDF can lay out:
 * { type: 'lead' | 'note' | 'p' | 'sub', runs } · { type: 'h', text, tone } ·
 * { type: 'li', ordered, n, runs }. A run is { text, bold }. Reading the page's own guide keeps
 * the PDF's words the same as the page's.
 */
const TONES = ['emerald', 'blue', 'red', 'purple', 'amber', 'neutral'];

const squash = (runs) => {
  const out = [];
  for (const r of runs) {
    const text = r.text.replace(/\s+/g, ' ');
    if (!text) continue;
    const last = out[out.length - 1];
    if (last && last.bold === r.bold) last.text += text;
    else out.push({ text, bold: r.bold });
  }
  if (out.length) {
    out[0].text = out[0].text.replace(/^\s+/, '');
    out[out.length - 1].text = out[out.length - 1].text.replace(/\s+$/, '');
  }
  return out.filter((r) => r.text);
};

// What the page does not show (hidden, or marked for screen readers to skip) is left out too
const unseen = (el) =>
  el.hidden || el.hasAttribute?.('hidden') || el.getAttribute?.('aria-hidden') === 'true';

/** The inline text of an element, bold where the page has <strong> or <b>. */
function runsOf(el, bold = false, out = []) {
  for (const node of el.childNodes) {
    if (node.nodeType === 3) out.push({ text: node.textContent, bold });
    else if (node.nodeType === 1) {
      if (unseen(node)) continue;
      runsOf(node, bold || node.tagName === 'STRONG' || node.tagName === 'B', out);
    }
  }
  return out;
}

const has = (el, word) =>
  String(el.className || '')
    .toLowerCase()
    .includes(word);

export function guideBlocks(root) {
  const blocks = [];
  const walk = (el) => {
    for (const child of el.children) {
      if (unseen(child)) continue;
      const tag = child.tagName;
      if (tag === 'H3' || tag === 'H4') {
        const mark = child.querySelector('[aria-hidden="true"]');
        const tone = mark ? TONES.find((t) => has(mark, t)) : null;
        blocks.push({ type: 'h', text: child.textContent.replace(/\s+/g, ' ').trim(), tone });
      } else if (tag === 'UL' && has(child, 'symbols')) {
        // A list of stocks reads better on one line: 'VFV S&P 500 ETF · XIC …'
        const runs = [];
        [...child.children]
          .filter((li) => !unseen(li))
          .forEach((li, i) => {
            if (i) runs.push({ text: ' · ', bold: false });
            runs.push(...runsOf(li));
          });
        blocks.push({ type: 'p', runs: squash(runs) });
      } else if (tag === 'UL' || tag === 'OL') {
        let n = 0;
        for (const li of child.children) {
          if (unseen(li)) continue;
          n += 1;
          blocks.push({ type: 'li', ordered: tag === 'OL', n, runs: squash(runsOf(li)) });
        }
      } else if (tag === 'P') {
        const type = has(child, 'lead')
          ? 'lead'
          : has(child, 'note')
            ? 'note'
            : has(child, 'listtitle')
              ? 'sub'
              : 'p';
        const runs = squash(runsOf(child));
        if (runs.length) blocks.push({ type, runs });
      } else {
        walk(child);
      }
    }
  };
  walk(root);
  return blocks;
}
