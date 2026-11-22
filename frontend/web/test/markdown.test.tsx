import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Lite } from '../lib/markdown';

const html = (text: string) => renderToStaticMarkup(<Lite text={text} />);

describe('lesson text', () => {
  it('turns markup typed by a teacher into plain text, never into HTML', () => {
    const out = html('<script>alert(1)</script> <img src=x onerror=alert(1)>');
    expect(out).not.toContain('<script');
    expect(out).not.toContain('<img');
    expect(out).toContain('&lt;script&gt;');
  });
  it('formats paragraphs, headings, lists, bold and italic', () => {
    const out = html('# Title\n\nFirst **bold** and *soft* words.\n\n- one\n- two');
    expect(out).toContain('<h2>Title</h2>');
    expect(out).toContain('<strong>bold</strong>');
    expect(out).toContain('<em>soft</em>');
    expect(out).toContain('<li>one</li>');
    expect(out).toContain('<li>two</li>');
  });
  it('links only web addresses, and opens them safely', () => {
    const out = html('See https://example.org/page now, not javascript:alert(1)');
    expect(out).toContain('href="https://example.org/page"');
    expect(out).toContain('rel="noopener noreferrer"');
    expect(out).toContain('target="_blank"');
    expect(out).not.toContain('href="javascript');
  });
});
