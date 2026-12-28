import {draw, pager} from './records.js';

const $ = id => document.getElementById(id);
export function classOptions(id, classes) {
  const select = $(id);
  const before = select.value;
  const fixed = [...select.options].filter(o => !o.dataset.dynamic);
  const options = classes.map(c => {
    const opt = new Option(c.name,c.id);
    opt.dataset.dynamic = '1';
    return opt;
  });
  select.replaceChildren(...fixed,...options);
  select.value = classes.some(c => c.id === before) || before === '-' ? before : '';
}

export function csv(rows) {
  return rows.map(row => row.map(value => {
    let text = String(value ?? '');
    if (/^\s*[=+\-@]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"','""') + '"';
  }).join(',')).join('\r\n');
}

export function directory(key, render, download) {
  const input = $(key+'Filter'), sort = $(key+'Sort');
  const controls = [...input.parentElement.querySelectorAll('select')];
  let model, page = 0, filtered = [];
  const size = key === 'cls' ? 12 : 24;
  function paint(reset = true) {
    if (!model) return;
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    filtered = model.data.filter(item => model.match(item) &&
      (!words.length || words.every(word => model.search(item).toLowerCase().includes(word))));
    const field = sort.value;
    if (field) filtered.sort((a,b) => ['username','name'].includes(field)
      ? a[field].localeCompare(b[field],'zh-CN',{numeric:true})
      : field === 'size' ? b.memberCount-a.memberCount : (b[field] || 0)-(a[field] || 0));
    const total = Math.max(1,Math.ceil(filtered.length / size));
    page = reset ? 0 : Math.min(page,total-1);
    const slice = filtered.slice(page*size,page*size+size);
    draw(key,render,model.headers(slice),slice.map(model.row));
    $(key+'Count').textContent = filtered.length+' / '+model.data.length+' 条';
    pager(key,page,page+1 < total,total);
    if ($(key+'Export')) $(key+'Export').disabled = !filtered.length;
    model.after?.();
  }
  input.oninput = () => paint();
  for (const control of controls) control.onchange = () => paint();
  $(key+'Reset').onclick = () => {
    input.value = '';
    for (const control of controls) control.value = '';
    if (key === 'rank') $('rankClass').dispatchEvent(new Event('change'));
    else paint();
  };
  if ($(key+'Export')) $(key+'Export').onclick = () => {
    if (!model || !filtered.length) return;
    download(model.filename, csv([model.fields,...filtered.map(model.values)]),'text/csv;charset=utf-8');
  };
  for (const [side,delta] of [['Previous',-1],['Next',1]]) {
    $(key+side).onclick = () => {
      page += delta;
      paint(false);
      input.scrollIntoView({block:'center'});
    };
  }
  return next => { const changed = next.scope !== model?.scope; model = next; paint(changed); };
}
