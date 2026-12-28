let renderer;

export async function renderTutorMarkdown(text) {
  if (!renderer) {
    renderer = Promise.all([import('../vendor/ai-markdown.js'), import('../vendor/katex.js')])
      .then(([{ createMarkdown }, { default: katex }]) => createMarkdown(katex))
      .catch(error => {
        renderer = null;
        throw error;
      });
  }
  return (await renderer).render(String(text ?? ''));
}
