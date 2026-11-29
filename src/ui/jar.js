import { account, uid } from '../services/account.js';
import { esc, timeAgo } from './format.js';
import { t, placeName } from '../i18n/index.js';

const TEMPLATES = ['Friends here', 'Places to visit', 'Foods to try', 'Phrases to learn', 'Memories'];

/**
 * The jar for one place: free notes plus any number of lists
 * (friends who live there, places to visit, anything).
 */
export function renderJar(root, node, { onChange } = {}) {
  const key = node.key;
  const name = node.name;
  const save = (fn) => { account.update(key, name, fn); onChange?.(); };

  const draw = () => {
    const p = account.place(key) || { notes: [], lists: [] };
    const where = account.mode === 'cloud' ? `Synced to your ${esc(account.user.provider || '')} account` : t('savedBrowser');
    root.innerHTML = `
      <div class="jar">
        <p class="jar-where"><span class="dot ${account.mode === 'cloud' ? 'on' : ''}"></span>${where}</p>
        <section class="jar-sec">
          <h4>${t('lists')}</h4>
          <div class="jar-lists">${p.lists.map(listHTML).join('') || '<p class="muted">No lists yet. Start one for the people and things you keep here.</p>'}</div>
          <form class="jar-newlist" data-form="newlist">
            <input name="title" maxlength="60" placeholder="New list, e.g. Friends in ${esc(name)}" aria-label="New list name" />
            <button class="btn sm" type="submit">${t('addList')}</button>
          </form>
          <div class="chips">${TEMPLATES.map((t) => `<button class="chip" data-act="tpl" data-title="${esc(t)}">+ ${esc(t)}</button>`).join('')}</div>
        </section>
        <section class="jar-sec">
          <h4>${t('notes')}</h4>
          <form class="jar-newnote" data-form="newnote">
            <textarea name="text" rows="2" maxlength="2000" placeholder="Write something about ${esc(name)}…" aria-label="New note"></textarea>
            <button class="btn sm" type="submit">${t('addNote')}</button>
          </form>
          <div class="jar-notes">${p.notes.slice().sort((a, b) => b.at - a.at).map(noteHTML).join('')}</div>
        </section>
      </div>`;
  };

  const listHTML = (l) => `
    <div class="jlist" data-list="${l.id}">
      <div class="jlist-head">
        <input class="jlist-title" value="${esc(l.title)}" maxlength="60" data-edit="list-title" aria-label="List name" />
        <span class="count">${l.items.length}</span>
        <button class="icon" data-act="del-list" title="Delete list" aria-label="Delete list">×</button>
      </div>
      <ul>${l.items.map((it) => `
        <li data-item="${it.id}" class="${it.done ? 'done' : ''}">
          <input type="checkbox" ${it.done ? 'checked' : ''} data-act="toggle" aria-label="Done" />
          <input class="it-text" value="${esc(it.text)}" maxlength="120" data-edit="item-text" aria-label="Item" />
          <input class="it-detail" value="${esc(it.detail || '')}" maxlength="160" placeholder="detail" data-edit="item-detail" aria-label="Detail" />
          <button class="icon" data-act="del-item" title="Remove" aria-label="Remove item">×</button>
        </li>`).join('')}
      </ul>
      <form class="jlist-add" data-form="additem">
        <input name="text" maxlength="120" placeholder="Add a name or item" aria-label="Add item" />
        <input name="detail" maxlength="160" placeholder="detail (optional)" aria-label="Item detail" />
        <button class="btn sm ghost" type="submit">${t('add')}</button>
      </form>
    </div>`;

  const noteHTML = (n) => `
    <div class="jnote" data-note="${n.id}">
      <textarea data-edit="note" rows="${Math.min(8, Math.max(2, Math.ceil(n.text.length / 46)))}" maxlength="2000" aria-label="Note">${esc(n.text)}</textarea>
      <div class="jnote-meta"><span>${timeAgo(n.at)}</span><button class="icon" data-act="del-note" title="Delete note" aria-label="Delete note">×</button></div>
    </div>`;

  const listOf = (p, e) => p.lists.find((l) => l.id === e.closest('[data-list]')?.dataset.list);

  root.onsubmit = (e) => {
    e.preventDefault();
    const f = e.target;
    const kind = f.dataset.form;
    if (kind === 'newlist') {
      const title = f.title.value.trim();
      if (!title) return;
      save((p) => p.lists.push({ id: uid(), title, items: [], at: Date.now() }));
    } else if (kind === 'newnote') {
      const text = f.text.value.trim();
      if (!text) return;
      save((p) => p.notes.push({ id: uid(), text, at: Date.now() }));
    } else if (kind === 'additem') {
      const text = f.text.value.trim();
      if (!text) return;
      const detail = f.detail.value.trim();
      const listId = f.closest('[data-list]').dataset.list;
      save((p) => p.lists.find((l) => l.id === listId)?.items.push({ id: uid(), text, detail, done: false }));
      draw();
      root.querySelector(`[data-list="${listId}"] .jlist-add input`)?.focus();
      return;
    }
    draw();
  };

  root.onclick = (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'tpl') {
      save((p) => p.lists.push({ id: uid(), title: b.dataset.title, items: [], at: Date.now() }));
      draw();
    } else if (act === 'del-list') {
      const p = account.place(key);
      const l = listOf(p, b);
      if (l && (l.items.length === 0 || confirm(`Delete the list "${l.title}" and its ${l.items.length} items?`))) {
        save((d) => { d.lists = d.lists.filter((x) => x.id !== l.id); });
        draw();
      }
    } else if (act === 'del-item') {
      const itemId = b.closest('[data-item]').dataset.item;
      save((p) => { const l = listOf(p, b); if (l) l.items = l.items.filter((x) => x.id !== itemId); });
      draw();
    } else if (act === 'toggle') {
      const itemId = b.closest('[data-item]').dataset.item;
      save((p) => { const it = listOf(p, b)?.items.find((x) => x.id === itemId); if (it) it.done = b.checked; });
      b.closest('li').classList.toggle('done', b.checked);
    } else if (act === 'del-note') {
      const id = b.closest('[data-note]').dataset.note;
      save((p) => { p.notes = p.notes.filter((n) => n.id !== id); });
      draw();
    }
  };

  // Inline edits save as you type, without redrawing (keeps focus).
  root.oninput = (e) => {
    const t = e.target;
    const kind = t.dataset.edit;
    if (!kind) return;
    if (kind === 'note') {
      const id = t.closest('[data-note]').dataset.note;
      account.update(key, name, (p) => { const n = p.notes.find((x) => x.id === id); if (n) n.text = t.value; });
    } else if (kind === 'list-title') {
      account.update(key, name, (p) => { const l = listOf(p, t); if (l) l.title = t.value; });
    } else {
      const itemId = t.closest('[data-item]').dataset.item;
      account.update(key, name, (p) => {
        const it = listOf(p, t)?.items.find((x) => x.id === itemId);
        if (it) it[kind === 'item-text' ? 'text' : 'detail'] = t.value;
      });
    }
  };

  draw();
  return { redraw: draw };
}

export function jarCount(key) {
  const p = account.place(key);
  if (!p) return 0;
  return p.notes.length + p.lists.reduce((s, l) => s + l.items.length + 1, 0);
}
