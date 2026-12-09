import { describe, expect, it } from 'vitest';
import { inline, markdown } from './markdown.ts';

describe('the project’s documents as web pages', () => {
  it('turns headings, paragraphs, lists, tables and code into HTML', () => {
    const { title, html } = markdown(
      [
        '# Privacy: what is sent',
        '',
        'First line',
        'goes on here.',
        '',
        '## Your phone',
        '- **On Wi-Fi:** stays at home,',
        '  on your own network.',
        '- Anywhere',
        '',
        '```json',
        '{ "v": 1, "tag": "<b>" }',
        '```',
        '',
        '| Field | Meaning |',
        '|---|---|',
        '| `id` | A random number |',
      ].join('\n'),
    );
    expect(title).toBe('Privacy: what is sent');
    expect(html).toContain('<p>First line goes on here.</p>');
    expect(html).toContain('<h2>Your phone</h2>');
    expect(html).toContain(
      '<ul><li><b>On Wi-Fi:</b> stays at home, on your own network.</li><li>Anywhere</li></ul>',
    );
    expect(html).toContain('<pre>{ &quot;v&quot;: 1, &quot;tag&quot;: &quot;&lt;b&gt;&quot; }</pre>');
    expect(html).toContain(
      '<table><tr><th>Field</th><th>Meaning</th></tr><tr><td><code>id</code></td><td>A random number</td></tr></table>',
    );
  });

  it('shows anything that looks like HTML as text, and links only to the web or mail', () => {
    expect(inline('<script>alert(1)</script> & "quotes"')).toBe(
      '&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quotes&quot;',
    );
    expect(inline('[site](https://offivelle.com/x?a=1&b=2)')).toBe(
      '<a href="https://offivelle.com/x?a=1&amp;b=2">site</a>',
    );
    expect(inline('[bad](javascript:alert(1))')).toBe('[bad](javascript:alert(1))');
    expect(inline('`a < b` and **bold `code`**')).toBe(
      '<code>a &lt; b</code> and <b>bold <code>code</code></b>',
    );
  });
});
