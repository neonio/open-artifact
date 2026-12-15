import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { listMarkerText, looksLikeAmount, typedBullet, withoutListLabels } from '../src/pasted-lines.ts';
import { looksLikeMarkdown } from '../src/pasted-markdown.ts';
import { pastedFormattedText, plainPastedText } from '../src/pasted-text.ts';

describe('formatted text pasted from other apps', () => {
  it('reads a document whose wrapper turns bold off, with a bulleted list', () => {
    const html =
      '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1a2b"><p dir="ltr"><span style="font-weight:700;">Bold</span><span style="font-weight:400;"> and plain</span></p>' +
      '<ul><li dir="ltr" aria-level="1"><p dir="ltr" role="presentation"><span>one</span></p></li><li dir="ltr" aria-level="1"><p dir="ltr" role="presentation"><span>two</span></p></li></ul></b>';
    assert.equal(pastedFormattedText('Bold and plain\none\ntwo', html), '**Bold** and plain\n- one\n- two');
  });

  it('reads an office document’s list paragraphs, their bullets written into the words', () => {
    const html =
      '<html xmlns:o="urn:schemas-microsoft-com:office:office"><body>' +
      "<p class=MsoListParagraphCxSpFirst style='text-indent:-.25in;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'>\u00b7<span style='font:7.0pt \"Times New Roman\"'>&nbsp;&nbsp;&nbsp; </span></span><![endif]><b>First</b></p>" +
      "<p class=MsoListParagraphCxSpLast style='mso-list:l0 level2 lfo1'><![if !supportLists]><span style='font-family:\"Courier New\"'>o<span>&nbsp;&nbsp; </span></span><![endif]>Second</p>" +
      '</body></html>';
    assert.equal(pastedFormattedText('\u00b7\tFirst\no\tSecond', html), '- **First**\n  - Second');
  });

  it('writes lettered items out as lines, since the board’s lists only count', () => {
    const html = "<p style='mso-list:l1 level1 lfo2'>a)<span>&nbsp; </span><i>Alpha</i></p><p style='mso-list:l1 level1 lfo2'>b)<span>&nbsp; </span>Beta</p>";
    assert.equal(pastedFormattedText('a)\tAlpha\nb)\tBeta', html), 'a) *Alpha*\nb) Beta');
  });

  it('reads a chat app’s nested list and a list with check boxes', () => {
    const chat = '<ul data-stringify-type="unordered-list"><li data-stringify-indent="0">one</li><li data-stringify-indent="1">two</li></ul>';
    assert.equal(pastedFormattedText('\u2022 one\n    \u25e6 two', chat), '- one\n  - two');
    const checks = '<ul><li data-checked="true">done</li><li data-checked="false">todo</li></ul>';
    assert.equal(pastedFormattedText('done\ntodo', checks), '- \\[x\\] done\n- \\[ \\] todo');
  });

  it('reads a page’s heading, link and emphasis', () => {
    const html = '<h2>Plan</h2><p>Read the <a href="https://example.com/docs">docs</a> <i>today</i>.</p>';
    assert.equal(pastedFormattedText('Plan\nRead the docs today.', html), '**Plan**\nRead the [docs](https://example.com/docs) *today*.');
    // A heading alone is not made bold.
    assert.equal(pastedFormattedText('Plan', '<h2>Plan</h2>'), 'Plan');
  });

  it('keeps a pasted web address as a link, and only web addresses', () => {
    assert.equal(pastedFormattedText('https://x.dev/', '<a href="https://x.dev/">https://x.dev/</a>'), '[https://x.dev/](https://x.dev/)');
    assert.equal(pastedFormattedText('mail me', '<p><a href="mailto:me@x.dev">mail</a> me</p>'), undefined);
    assert.equal(pastedFormattedText('open it', '<p><a href="https://user:pw@x.dev/">open</a> it</p>'), undefined);
    assert.equal(pastedFormattedText('see top', '<p>see <a href="#top">top</a></p>'), undefined);
  });

  it('keeps underlines and strike-through, not underlines on links', () => {
    const html = '<p><u>under</u> <s>gone</s> <a href="https://x.dev/"><u>link</u></a></p>';
    assert.equal(pastedFormattedText('under gone link', html), '<u>under</u> ~~gone~~ [link](https://x.dev/)');
  });

  it('numbers from a list’s start and keeps preformatted lines as typed', () => {
    assert.equal(pastedFormattedText('c\nd', '<ol start="3"><li>c</li><li><b>d</b></li></ol>'), '3. c\n4. **d**');
    assert.equal(pastedFormattedText('x = 1\n- y', '<pre><b>x</b> = 1\n- y</pre>'), '**x** = 1\n\\- y');
  });

  it('keeps a blank line the plain text and the HTML both have', () => {
    assert.equal(pastedFormattedText('A\n\nB', '<p><b>A</b></p><p><br></p><p>B</p>'), '**A**\n\nB');
  });

  it('keeps an amount laid out as a row of pieces on one line', () => {
    const html = '<div style="display:flex"><span>$</span><span>12</span><span>.50</span></div><p><b>Total</b></p>';
    assert.equal(pastedFormattedText('$12.50\nTotal', html), '$12.50\n**Total**');
  });

  it('reads the document’s children as lines when the plain text has more lines', () => {
    assert.equal(pastedFormattedText('one\ntwo', '<html><body><span><b>one</b></span><span>two</span></body></html>'), '**one**\ntwo');
  });

  it('leaves out scripts and styles', () => {
    assert.equal(pastedFormattedText('Hello', '<style>b{color:red}</style><b>Hello</b><script>x()</script>'), '**Hello**');
  });

  it('gives up on tables, unknown references, too much text, words it cannot match and plain words', () => {
    assert.equal(pastedFormattedText('a\tb', '<table><tr><td><b>a</b></td><td>b</td></tr></table>'), undefined);
    assert.equal(pastedFormattedText('a \u00a9 b', '<b>a &copy; b</b>'), undefined);
    assert.equal(pastedFormattedText('x'.repeat(50_001), '<b>x</b>'), undefined);
    assert.equal(pastedFormattedText('beta', '<b>alpha</b>'), undefined);
    assert.equal(pastedFormattedText('more words here', '<b>more</b>'), undefined);
    assert.equal(pastedFormattedText('just words', '<p>just words</p>'), undefined);
    assert.equal(pastedFormattedText('bold', ''), undefined);
    assert.equal(pastedFormattedText('**bold** words', '<table><tr><td>x</td></tr></table>'), undefined);
  });
});

describe('Markdown pasted as plain text', () => {
  it('knows Markdown by a bold word or a link to a web address', () => {
    assert.equal(looksLikeMarkdown('ship **today** please'), true);
    assert.equal(looksLikeMarkdown('see [docs](https://x.dev/a)'), true);
    assert.equal(looksLikeMarkdown('2 ** 3 is 8'), false);
    assert.equal(looksLikeMarkdown('a**b** c'), false);
    assert.equal(looksLikeMarkdown('**bold **'), false);
    assert.equal(looksLikeMarkdown('plain words'), false);
    assert.equal(looksLikeMarkdown('**\u{1d400}** wide letters'), true);
  });

  it('reads headings, bold, lists and numbers, dropping blank lines', () => {
    assert.equal(pastedFormattedText('# Plan\n\n- **ship** it\n- test\n\n1. one\n2. two', ''), '**Plan**\n- **ship** it\n- test\n1. one\n2. two');
  });

  it('keeps links, with parentheses in the address, and pictures as links', () => {
    assert.equal(pastedFormattedText('See [docs](https://x.dev/a(b)) **now**', ''), 'See [docs](https://x.dev/a%28b%29) **now**');
    assert.equal(pastedFormattedText('**a** ![chart](https://x.dev/c.png)', ''), '**a** [chart](https://x.dev/c.png)');
    // A heading with a link is not made bold.
    assert.equal(pastedFormattedText('## See [x](https://x.dev/)\n**b**', ''), 'See [x](https://x.dev/)\n**b**');
  });

  it('pastes code blocks as their words, and drops quotes and rules', () => {
    assert.equal(pastedFormattedText('**Run**:\n```sh\nnpm i\n```', ''), '**Run**:\nnpm i');
    assert.equal(pastedFormattedText('> **quoted**\n\n---\nafter', ''), '**quoted**\nafter');
  });

  it('escapes stars that pair with nothing', () => {
    assert.equal(pastedFormattedText('**a** 2 * 3', ''), '**a** 2 \\* 3');
  });

  it('keeps the quirks of reading Markdown: a dash in an item, links out of bold, line marks as typed, quoted code, links that go nowhere', () => {
    assert.equal(pastedFormattedText('**a**\n- - x', ''), '**a**\n- • x');
    assert.equal(pastedFormattedText('**[link](https://x.dev/) inside**', ''), '[link](https://x.dev/) **inside**');
    assert.equal(pastedFormattedText('**a** ~~x~~ <u>y</u>', ''), '**a** ~\u200c~x~\u200c~ <\u200cu>y<\u200c/u>');
    assert.equal(pastedFormattedText('x\n> **q**\n> ```\n> code\n> ```\nafter', ''), 'x\n**q**\n> code\nafter');
    assert.equal(pastedFormattedText('**a** [bad](javascript:x)', ''), '**a** bad');
  });

  it('gives up on a table', () => {
    assert.equal(pastedFormattedText('**a**\n| x | y |\n|---|---|\n| 1 | 2 |', ''), undefined);
    // Rows of pipes with no separator row are ordinary lines.
    assert.equal(pastedFormattedText('**a**\n| x |', ''), '**a**\n| x |');
  });

  it('reads lists from text that is not Markdown, only when two list lines meet', () => {
    assert.equal(pastedFormattedText('• one\n• two\nplain', ''), '- one\n- two\nplain');
    assert.equal(pastedFormattedText('1) a\n\n2) b', ''), '1. a\n2. b');
    assert.equal(pastedFormattedText('Notes:\n- one', ''), undefined);
    assert.equal(pastedFormattedText('intro\n  - a\n  - b', ''), undefined);
  });
});

describe('pasting with ⇧⌘V on the board', () => {
  it('keeps every character as typed', () => {
    assert.equal(plainPastedText('**a**\n- b\n1. c\n~~d~~'), '\\*\\*a\\*\\*\n\\- b\n1\\. c\n\u200c~\u200c~d~\u200c~\u200c');
  });
});

describe('list marks in pasted words', () => {
  it('numbers items in letters and Roman numerals', () => {
    assert.equal(listMarkerText(3, 'lower-alpha'), 'c');
    assert.equal(listMarkerText(27, 'lower-latin'), 'aa');
    assert.equal(listMarkerText(1994, 'upper-roman'), 'MCMXCIV');
    assert.equal(listMarkerText(4000, 'lower-roman'), '4000');
    assert.equal(listMarkerText(7, 'decimal'), '7');
  });

  it('knows a typed bullet', () => {
    assert.equal(typedBullet('\u2022 one'), '\u2022 ');
    assert.equal(typedBullet('\u2022\ufe0e  one'), '\u2022\ufe0e  ');
    assert.equal(typedBullet('\u2022one'), '\u2022');
    assert.equal(typedBullet('\u20221'), undefined);
    assert.equal(typedBullet('- one'), undefined);
  });

  it('takes list labels out of plain text before counting its words', () => {
    assert.equal(withoutListLabels('1. one\n  a) two\n3\tthree\no four\n[x] done \u25aa'), ' one\n two\n\tthree\n four\n done ');
  });
});

describe('amounts', () => {
  for (const [pieces, amount] of [
    [['$', '12', '.50'], true],
    [['\u20ac', '1.234,56'], true],
    [['12', '%'], true],
    [['-', '$', '3', 'K'], true],
    [['$', '9', '/', 'mo'], true],
    [['$1.2M'], true],
    [['Name', 'Value'], false],
    [['12', 'apples'], false],
    [['$'], false],
  ] as const)
    it(`${amount ? 'reads' : 'does not read'} ${JSON.stringify(pieces)} as an amount`, () => {
      assert.equal(looksLikeAmount(pieces), amount);
    });
});
