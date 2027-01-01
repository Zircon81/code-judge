import {citeSources} from './ai-modes.js';
import {renderTutorMarkdown} from './tutor-markdown.js';

export function traceControl(anchor) {
  const label = document.createElement('label');
  label.className = anchor.parentElement.className;
  label.textContent = '过程摘要';
  label.title = '展示时会额外生成问题理解与回答依据，计入用量';
  const select = document.createElement('select');
  select.className = 'filter-input';
  for (const [value,text] of [['','隐藏'],['brief','简要'],['full','详细']]) {
    select.add(new Option(text,value));
  }
  label.append(select);
  label.hidden=true;
  label.style.display='none';
  anchor.closest('label').after(label);
  return (...args) => {
    if(!args.length) return select.value;
    const [access]=args;
    label.hidden = !access?.allowTrace;
    label.style.display=label.hidden?'none':'';
    if (label.hidden) select.value = '';
    return select.value;
  };
}


export function showTrace(content, info) {
  if(content.previousElementSibling?.matches('.ai-trace')) content.previousElementSibling.remove();
  if (!info?.trace || !info.steps?.length) return;
  const details = document.createElement('details');
  details.className = 'ai-trace';
  const title = document.createElement('summary');
  title.textContent = (info.processSummary===false?'解题思路':'过程摘要')+' · ' + (info.trace==='full'?'详细':'简要');
  details.append(title);
  details.open = true;
  const list = document.createElement('ol');
  for(const line of info.steps.slice(0,info.trace==='full'?3:1)){
    const item = document.createElement('li');
    item.textContent = line;
    renderTutorMarkdown(line).then(html => {
      if(item.isConnected){item.innerHTML = html;citeSources(item,info.sources||info.search?.sources);}
    }).catch(() => {});
    list.append(item);
  }
  details.append(list);
  content.before(details);
}
