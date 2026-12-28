import { questionCode } from '../public/js/question-codes.js';

function normalize(text) {
  return String(text || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}
function* fields(value) {
  if (typeof value === 'string') yield value;
  else if (value && typeof value === 'object') {
    for (const child of Object.values(value)) yield* fields(child);
  }
}

// Only use distinctive, consecutive text. Shared instructions cannot identify a question.
export function sourceMatches(text, questions) {
  const input = text.trim().slice(0, 24000);
  const key = input.toLowerCase();
  const plain = normalize(input);
  const width = 12;
  const fragments = new Map();
  for (let i = 0; i + width <= plain.length; i += 3) fragments.set(plain.slice(i,i+width),null);
  const hits = [];
  for (const q of questions) {
    const code = questionCode(q.id);
    const exact = [code,q.id,q.title].some(v => v && v.toLowerCase() === key);
    const candidate = {id:q.id,code,title:q.title,exact,count:0,snippet:''};
    hits.push(candidate);
    if (!fragments.size) continue;
    for (const content of fields([q.description,q.inputFormat,q.outputFormat,q.limits,q.hint,q.hints])) {
      const body = normalize(content);
      for (let i=0; i+width<=body.length; i++) {
        const part = body.slice(i,i+width);
        const prev = fragments.get(part);
        if (prev === null) fragments.set(part,candidate);
        else if (prev && prev !== candidate) fragments.set(part,false);
      }
    }
  }
  for (const [part,hit] of fragments) {
    if (!hit) continue;
    hit.count++;
    hit.snippet ||= part;
  }
  return hits.filter(h => h.exact || h.count)
    .sort((a,b) => Number(b.exact)-Number(a.exact) || b.count-a.count).slice(0,5);
}
