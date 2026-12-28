import MarkdownIt from 'markdown-it';
import texmath from 'markdown-it-texmath';

export function createMarkdown(engine) {
  const markdown = new MarkdownIt({ html: false, breaks: true })
    .use(texmath, {
      engine,
      delimiters: ['dollars', 'brackets', 'beg_end', 'gitlab'],
      katexOptions: { throwOnError: false, strict: 'ignore', trust: false, maxSize: 10, maxExpand: 1000 },
    });

  // Models occasionally put a space immediately inside bold delimiters
  // (for example **推导过程 **). Accept that common formatting mistake.
  markdown.inline.ruler.before('emphasis', 'model_bold', (state, silent) => {
    if (!state.src.startsWith('**', state.pos)) return false;
    const match = /^\*\*([^*\n]+)\*\*/.exec(state.src.slice(state.pos, state.posMax));
    if (!match || !match[1].trim() || match[1] === match[1].trim()) return false;
    if (!silent) {
      state.push('strong_open', 'strong', 1);
      const children = [];
      state.md.inline.parse(match[1].trim(), state.md, state.env, children);
      for (const child of children) state.tokens.push(child);
      state.push('strong_close', 'strong', -1);
    }
    state.pos += match[0].length;
    return true;
  });

  // Model output may contain arbitrary image URLs. Display their descriptions
  // instead of making unsolicited requests from the user's browser.
  markdown.renderer.rules.image = (tokens, index) =>
    markdown.utils.escapeHtml(tokens[index].content || '图片');

  markdown.renderer.rules.link_open = (tokens, index, options, env, self) => {
    tokens[index].attrSet('target', '_blank');
    tokens[index].attrSet('rel', 'noopener noreferrer');
    return self.renderToken(tokens, index, options);
  };
  return markdown;
}
