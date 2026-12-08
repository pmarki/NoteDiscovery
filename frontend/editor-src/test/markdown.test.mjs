// Markdown behaviour of the note editor, run headless: npm test
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><div id="root"></div>');
const { window } = dom;
for (const key of ['document', 'Node', 'Element', 'HTMLElement', 'DOMParser', 'MutationObserver',
    'getComputedStyle', 'Text', 'Range', 'DocumentFragment', 'Event', 'CustomEvent']) {
    globalThis[key] = window[key];
}
globalThis.window = window;
Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true });
globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
window.requestAnimationFrame = globalThis.requestAnimationFrame;
window.Range.prototype.getClientRects = () => [];
window.Range.prototype.getBoundingClientRect = () => ({});
document.elementFromPoint = () => null;
window.Element.prototype.scrollIntoView = () => {};

const { create } = await import('../src/index.js');
const { escapeMarkdownText } = await import('../src/markdown.js');

const changes = [];
let suggestion = null;
const editor = create({
    element: document.getElementById('root'),
    debounceMs: 0,
    onChange: (value) => changes.push(value),
    onSuggest: (value) => { suggestion = value; },
});
const roundTrip = (markdown) => {
    editor.setMarkdown(markdown, { resetHistory: true });
    return editor.getMarkdown();
};

const results = [];
const test = (name, run) => {
    try {
        run();
        results.push(`ok    ${name}`);
    } catch (error) {
        results.push(`FAIL  ${name}\n      ${error.message.split('\n').slice(0, 6).join('\n      ')}`);
        process.exitCode = 1;
    }
};

// Each of these must come back byte for byte.
const EXACT = {
    frontmatter: '---\ntags: [a, b]\ntitle: X\n---\n\n# Hi\n',
    'frontmatter only': '---\ntitle: X\n---\n',
    wikilink: 'See [[Some Note|alias]] and [[Other]].\n',
    embed: '![[photo.png]]\n\n![[doc.pdf|My doc]]\n',
    tags: 'Text #tag and #other/nested here\n',
    'inline math': 'Inline $a_1 * b_2$ and more\n',
    'block math': '$$\nx_1^2 * y\n$$\n',
    'price is not math': 'It costs $5 and $6 today\n',
    'mermaid fence': '```mermaid\ngraph TD; A-->B\n```\n',
    'mermaid with backticks': '````mermaid\ngraph TD; A["```"]\n````\n',
    callout: '> [!TIP] Be careful\n> First *para*\n>\n> Second\n',
    'callout with code': '> [!WARNING]\n> ```js\n> a()\n> ```\n',
    'sized image': '![photo|100x200](a.png)\n',
    'sized embed': '![[photo.png|100]]\n',
    'embed by path': '![[my note.attachments/a b.png]]\n\n![[../x/y.png|100]]\n',
    'code fence': '```python\nprint("a_b")\n\nx = 1 * 2\n```\n',
    tasks: '- [ ] a\n- [x] b\n  - [ ] nested\n',
    'ordered list': '3. three\n4. four\n',
    'plain underscores': 'snake_case and a_b_c stay readable\n',
    'plain star': 'Multiply 1 * 2 here\n',
    'plain brackets': 'An [aside] without a link\n',
    'bold and italic': '**bold** *it* ~~gone~~ `code`\n',
    link: '[text](https://example.com) and [note](folder/My%20Note.md)\n',
    'bare address': 'https://example.com/a?b=1&c=d_e\n',
    ampersands: 'Tom & Jerry and a&b\n',
    'text spelling an entity': 'Write &amp;copy; for ©\n',
    'bare address in text': 'See https://example.com/x here\n',
    image: '![alt](folder/a.png)\n',
    'hard break': 'line one  \nline two\n',
    quote: '> quoted\n',
    heading: '## Title\n\nBody\n',
    rule: 'a\n\n---\n\nb\n',
    'tab inside a line': 'a\tb\n',
    'tab starting a paragraph': '&#9;indented\n',
    'tab in code': '```\n\tx\n```\n',
    empty: '',
};
for (const [name, markdown] of Object.entries(EXACT)) {
    test(`exact: ${name}`, () => assert.equal(roundTrip(markdown), markdown));
}

// Text must survive as text, even if the file spells it differently.
const STABLE = [
    '| a | b |\n|:--|--:|\n| 1 | 2 |\n\nafter\n',
    'a *b* _c_ __d__ `e` \\*not em\\* \\_not em\\_ \\`tick\\`\n',
    '[not](a link) \\[x\\](y) \\[\\[z\\]\\]\n',
    'tilde \\~\\~x\\~\\~ and back\\\\slash\n',
    '- a\n\n  second para\n- b\n\n1. c\n   - d\n',
    '> - a\n>\n> b\n',
    '---\na: 1\n---\n\n| x |\n|---|\n| [[y\\|z]] |\n',
];
STABLE.forEach((markdown, i) => {
    test(`stable after one normalisation: case ${i + 1}`, () => {
        const once = roundTrip(markdown);
        assert.equal(roundTrip(once), once);
        assert.equal(roundTrip(roundTrip(once)), once);
    });
});

test('escapes what would change meaning', () => {
    assert.equal(escapeMarkdownText('*x*'), '\\*x\\*');
    assert.equal(escapeMarkdownText('_x_'), '\\_x\\_');
    assert.equal(escapeMarkdownText('[[x]]'), '\\[\\[x]]');
    assert.equal(escapeMarkdownText('[x](y)'), '[x\\](y)');
    assert.equal(escapeMarkdownText('~~x~~'), '\\~\\~x\\~\\~');
    assert.equal(roundTrip('\\*x\\* \\[\\[y]]\n'), '\\*x\\* \\[\\[y]]\n');
});

test('tiptap still routes text through the escape override', () => {
    assert.equal(roundTrip('a_b\n'), 'a_b\n');
});

test('loading a note reports no change', async () => {
    changes.length = 0;
    roundTrip('# Hi\n\n* one\n');
    assert.equal(changes.length, 0);
});

test('undo cannot cross a reset into the previous note', () => {
    editor.setMarkdown('first\n', { resetHistory: true });
    editor.insertMarkdown(' more');
    editor.setMarkdown('second\n', { resetHistory: true });
    editor.undo();
    assert.equal(editor.getMarkdown(), 'second\n');
});

test('undo works within a note', () => {
    editor.setMarkdown('first\n', { resetHistory: true });
    editor.insertMarkdown('added');
    assert.notEqual(editor.getMarkdown(), 'first\n');
    editor.undo();
    assert.equal(editor.getMarkdown(), 'first\n');
});

test('unsafe link is dropped', () => {
    assert.ok(!document.querySelector('#root a[href^="javascript"]'));
    roundTrip('[x](javascript:alert(1))\n');
    assert.ok(!document.querySelector('#root a[href^="javascript"]'));
});

test('chips render note text as text, never markup', () => {
    roundTrip('[[<img src=x onerror=alert(1)>]]\n');
    // ProseMirror adds its own img.ProseMirror-separator. Compare counts: printing a failed
    // assert on a live editor node walks the whole view and can exhaust memory.
    assert.equal(document.querySelectorAll('#root img:not(.ProseMirror-separator)').length, 0);
    assert.ok(document.querySelector('#root .note-chip').textContent.includes('<img'));
});

test('[[ reports a note query and accepting it makes a wikilink', () => {
    editor.setMarkdown('', { resetHistory: true });
    editor.insertMarkdown('See [[So');
    assert.equal(suggestion?.query, 'So');
    assert.equal(suggestion?.isMedia, false);
    editor.acceptSuggestion('Some Note');
    assert.equal(editor.getMarkdown(), 'See [[Some Note]]\n');
    assert.equal(suggestion, null);
});

test('every sample loads as a valid document', () => {
    for (const markdown of [...Object.values(EXACT), '![a](b.png)\n\ntext\n', '- ![a](b.png)\n', '> ![a](b.png)\n']) {
        editor.setMarkdown(markdown, { resetHistory: true });
        assert.equal(editor.isValid(), true, markdown);
    }
});

test('other math delimiters load as math and save as dollars', () => {
    assert.equal(roundTrip('Inline \\(a_1\\) here\n'), 'Inline $a_1$ here\n');
    assert.equal(roundTrip('\\[\nx_1\n\\]\n'), '$$\nx_1\n$$\n');
});

test('a tilde mermaid fence is a diagram', () => {
    assert.equal(roundTrip('~~~mermaid\ngraph TD\n~~~\n'), '```mermaid\ngraph TD\n```\n');
});

test('selected source can be replaced, undone and deleted', () => {
    editor.setMarkdown('$$\na\n$$\n\ntext\n', { resetHistory: true });
    editor.selectNodeAt(0);
    assert.equal(editor.itemAtSelection().kind, 'mathBlock');
    assert.equal(editor.itemAtSelection().attrs.source, 'a');
    assert.equal(editor.updateSelectedNode({ source: 'b' }), true);
    assert.equal(editor.getMarkdown(), '$$\nb\n$$\n\ntext\n');
    assert.equal(editor.itemAtSelection().kind, 'mathBlock');
    editor.undo();
    assert.equal(editor.getMarkdown(), '$$\na\n$$\n\ntext\n');
    editor.selectNodeAt(0);
    editor.deleteSelectedNode();
    assert.equal(editor.getMarkdown(), 'text\n');
});

test('read-only mode keeps the note and reports no item', () => {
    editor.setMarkdown('[[A]]\n', { resetHistory: true });
    editor.setEditable(false);
    assert.equal(editor.itemAtSelection(), null);
    assert.equal(editor.getMarkdown(), '[[A]]\n');
    editor.setEditable(true);
});

test('search counts matches and moves between them without touching the Markdown', () => {
    editor.setMarkdown('one two one\n\none\n', { resetHistory: true });
    const find = (text) => [...text.matchAll(/one/g)].map((match) => [match.index, match.index + 3]);
    assert.equal(editor.highlight(find), 3);
    editor.gotoMatch(2);
    assert.equal(document.querySelectorAll('.search-highlight').length, 3);
    assert.equal(document.querySelectorAll('.active-match').length, 1);
    assert.equal(editor.getMarkdown(), 'one two one\n\none\n');
    assert.equal(editor.highlight(null), 0);
});

test('![[ reports a media query and accepting it makes an embed', () => {
    editor.setMarkdown('', { resetHistory: true });
    editor.insertMarkdown('![[ph');
    assert.equal(suggestion?.isMedia, true);
    editor.acceptSuggestion('photo.png');
    assert.equal(editor.getMarkdown(), '![[photo.png]]\n');
});

test('no suggestions inside code', () => {
    editor.setMarkdown('```\nx\n```\n', { resetHistory: true });
    editor.insertMarkdown('[[So');
    assert.equal(suggestion, null);
});

test('search highlights never reach the Markdown', () => {
    editor.setMarkdown('find me and find you\n', { resetHistory: true });
    editor.highlight((text) => [...text.matchAll(/find/g)].map((m) => [m.index, m.index + 4]));
    assert.equal(document.querySelectorAll('#root .search-highlight').length, 2);
    assert.equal(editor.getMarkdown(), 'find me and find you\n');
    editor.highlight(null);
    assert.equal(document.querySelectorAll('#root .search-highlight').length, 0);
});

// Types /x in the empty paragraph at the cursor and picks a command, as the popup does.
const slash = (type) => {
    editor.insertMarkdown('/x');
    const opened = suggestion?.isSlash === true;
    editor.acceptSlash();
    editor.format(type);
    return opened;
};

test('/ opens at the start of a line or after a space, and says when only inline commands fit', () => {
    const state = (markdown, typed = '/') => {
        editor.setMarkdown(markdown, { resetHistory: true });
        editor.insertMarkdown(typed);
        const result = suggestion?.isSlash === true ? (suggestion.inline ? 'inline' : 'block') : 'closed';
        editor.setMarkdown('', { resetHistory: true });
        return result;
    };
    assert.equal(state(''), 'block');
    assert.equal(state('', 'a/'), 'closed');
    assert.equal(state('', 'and /'), 'inline');
    assert.equal(state('```\nx\n```\n'), 'closed');
    assert.equal(state('', '[[a /'), 'closed');
});

test('every / command leaves a valid document that survives a reload', () => {
    const types = ['heading1', 'bullet', 'numbered', 'checkbox', 'quote', 'codeblock', 'table',
        'divider', 'callout', 'formula', 'diagram'];
    const failures = [];
    for (const place of [null, 'bullet', 'checkbox', 'quote', 'callout']) {
        for (const type of types) {
            editor.setMarkdown('', { resetHistory: true });
            if (place) slash(place);
            if (!slash(type)) failures.push(`${place}/${type}: no menu`);
            if (!editor.isValid()) failures.push(`${place}/${type}: invalid`);
            // An empty block can take two reloads to vanish, so stability starts after them.
            const saved = roundTrip(roundTrip(editor.getMarkdown()));
            if (roundTrip(saved) !== saved) failures.push(`${place}/${type}: ${JSON.stringify(saved)}`);
        }
    }
    assert.equal(failures.join('; '), '');
});

test('/ can start a wikilink', () => {
    editor.setMarkdown('', { resetHistory: true });
    slash('noteLink');
    assert.equal(suggestion?.isSlash, undefined);
    assert.equal(suggestion?.query, '');
});

test('a new formula or diagram is selected, ready for its source', () => {
    editor.setMarkdown('', { resetHistory: true });
    slash('formula');
    assert.equal(editor.itemAtSelection()?.kind, 'mathBlock');
    editor.updateSelectedNode({ source: 'x^2' });
    assert.equal(editor.getMarkdown(), '$$\nx^2\n$$\n');
    editor.setMarkdown('', { resetHistory: true });
    slash('diagram');
    assert.equal(editor.itemAtSelection()?.kind, 'mermaidBlock');
});

test('the selection report covers text only', () => {
    editor.setMarkdown('some **bold** text\n\n```\ncode\n```\n', { resetHistory: true });
    editor.focus();
    assert.equal(editor.textSelection(), null);
});

test('a link showing its own address is written bare', () => {
    assert.equal(roundTrip('[https://example.com/](https://example.com/) and <https://e.com>\n'), 'https://example.com/ and https://e.com\n');
});

test('an address the bare form would cut keeps the link form', () => {
    for (const markdown of ['[https://example.com/a.](https://example.com/a.)\n', '[https://e.com/_x](https://e.com/_x)\n',
        '[https://e.com/?a&amp;b](https://e.com/?a&amp;b)\n']) {
        const once = roundTrip(markdown);
        assert.match(once, /^\[/);
        assert.equal(roundTrip(once), once);
    }
});

// A second editor, with cards on
const cardRoot = document.createElement('div');
document.body.append(cardRoot);
const drawnCards = [];
const cardEditor = create({
    element: cardRoot,
    debounceMs: 0,
    linkCards: true,
    drawNode: (name, element, attrs) => {
        if (name === 'linkCard') drawnCards.push(attrs.href);
    },
});
const cardCount = () => cardRoot.querySelectorAll('.link-card').length;

test('only an address alone in its paragraph gets a card', () => {
    drawnCards.length = 0;
    cardEditor.setMarkdown([
        'https://example.com/a',
        'See https://example.com/b here',
        '[Named](https://example.com/c)',
        '- https://example.com/d',
        '| x |\n|---|\n| https://example.com/e |',
    ].join('\n\n') + '\n', { resetHistory: true });
    assert.equal(cardCount(), 2);
    assert.equal(drawnCards.join(' '), 'https://example.com/a https://example.com/d');
    assert.equal(cardRoot.querySelectorAll('.link-card-source').length, 2);
});

test('typing elsewhere keeps the drawn cards', () => {
    cardEditor.setMarkdown('Intro\n\nhttps://example.com/a\n', { resetHistory: true });
    drawnCards.length = 0;
    cardEditor.insertMarkdown('more ', 1);
    assert.equal(cardCount(), 1);
    assert.equal(drawnCards.length, 0);
});

// The cursor at the end of the first paragraph, as after a click on its card
const cardTiptap = () => cardRoot.querySelector('.ProseMirror').editor;
const toEndOfAddress = () => {
    const tiptap = cardTiptap();
    tiptap.commands.setTextSelection(tiptap.state.doc.firstChild.nodeSize - 1);
};

test('typing in a bare address changes where it points', () => {
    cardEditor.setMarkdown('https://example.com/a\n', { resetHistory: true });
    toEndOfAddress();
    const { view } = cardTiptap();
    view.dispatch(view.state.tr.insertText('b'));
    assert.equal(cardEditor.getMarkdown(), 'https://example.com/ab\n');
    assert.equal(cardCount(), 1);
});

test('a named link keeps its text when typed in', () => {
    cardEditor.setMarkdown('[Named](https://example.com/a)\n', { resetHistory: true });
    toEndOfAddress();
    const { view } = cardTiptap();
    view.dispatch(view.state.tr.insertText('x', view.state.selection.from - 1));
    assert.equal(cardEditor.getMarkdown(), '[Namexd](https://example.com/a)\n');
});

test('a new address for a bare one replaces its text too', () => {
    cardEditor.setMarkdown('https://example.com/a\n', { resetHistory: true });
    toEndOfAddress();
    assert.ok(cardEditor.setLink('https://example.org/b'));
    assert.equal(cardEditor.getMarkdown(), 'https://example.org/b\n');
    assert.equal(cardCount(), 1);
});

test('a new address for a named link keeps its text', () => {
    cardEditor.setMarkdown('[Named](https://example.com/a)\n', { resetHistory: true });
    toEndOfAddress();
    cardTiptap().commands.setTextSelection(3);
    assert.ok(cardEditor.setLink('https://example.org/b'));
    assert.equal(cardEditor.getMarkdown(), '[Named](https://example.org/b)\n');
});

test('a www. address is written as typed and gets a card', () => {
    drawnCards.length = 0;
    cardEditor.setMarkdown('www.example.com\n\nSee www.example.com/a here\n', { resetHistory: true });
    assert.equal(cardEditor.getMarkdown(), 'www.example.com\n\nSee www.example.com/a here\n');
    assert.equal(drawnCards.join(' '), 'http://www.example.com');
    toEndOfAddress();
    const { view } = cardTiptap();
    view.dispatch(view.state.tr.insertText('/b'));
    assert.equal(cardEditor.getMarkdown(), 'www.example.com/b\n\nSee www.example.com/a here\n');
    assert.equal(drawnCards.at(-1), 'http://www.example.com/b');
});

test('removing a card deletes its address, and undo brings it back', () => {
    const cases = [
        ['Intro\n\nhttps://example.com/a\n\nOutro\n', 'Intro\n\nOutro\n'],
        ['https://example.com/a\n', ''],
        ['- one\n- https://example.com/a\n', '- one\n'],
        ['- https://example.com/a\n', ''],
        ['> https://example.com/a\n\nOutro\n', 'Outro\n'],
    ];
    for (const [markdown, left] of cases) {
        cardEditor.setMarkdown(markdown, { resetHistory: true });
        cardRoot.querySelector('.link-card').removeAddress();
        assert.equal(cardEditor.getMarkdown().trim(), left.trim());
        assert.equal(cardCount(), 0);
        cardTiptap().commands.undo();
        assert.equal(cardEditor.getMarkdown(), markdown);
    }
});

test('the open button sits before the address and stays out of the Markdown', () => {
    cardEditor.setMarkdown('https://example.com/a\n', { resetHistory: true });
    const source = cardRoot.querySelector('.link-card-source');
    assert.equal(source.firstElementChild.classList.contains('link-card-open'), true);
    assert.equal(source.textContent, 'https://example.com/a');
    assert.equal(cardEditor.getMarkdown(), 'https://example.com/a\n');
    // Positions in the address are unchanged by the button
    cardEditor.setMarkdown('http://example.com/a\n', { resetHistory: true });
    const { view } = cardTiptap();
    view.dispatch(view.state.tr.insertText('s', 5));
    assert.equal(cardEditor.getMarkdown(), 'https://example.com/a\n');
});

test('the address being edited is marked, and only then', () => {
    cardEditor.setMarkdown('Intro\n\nhttps://example.com/a\n', { resetHistory: true });
    const tiptap = cardTiptap();
    const active = () => cardRoot.querySelectorAll('.link-card-source.link-card-active').length;
    tiptap.commands.setTextSelection(2);
    assert.equal(active(), 0);
    tiptap.commands.setTextSelection(tiptap.state.doc.content.size - 2);
    assert.equal(active(), 1);
});

test('a www. text pointing elsewhere keeps the link form', () => {
    assert.equal(roundTrip('[www.example.com](https://other.example/)\n'), '[www.example.com](https://other.example/)\n');
});

test('the editor without cards draws none', () => {
    roundTrip('https://example.com/a\n');
    assert.equal(document.getElementById('root').querySelectorAll('.link-card').length, 0);
});

console.log(results.join('\n'));
process.exit(process.exitCode || 0);
