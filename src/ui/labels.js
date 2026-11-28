import * as THREE from 'three';

/**
 * HTML callouts pinned to points on the globe. Each label has an anchor
 * function returning a world position, so it follows teardown offsets.
 */
export class Labels {
  constructor(root, globe) {
    this.root = root;
    this.globe = globe;
    this.items = new Map();
    this.tmp = new THREE.Vector3();
    globe.on('frame', () => this.update());
  }

  set(id, { anchor, html, cls = '', onClick, ttl, lead = 0, always = false }) {
    let it = this.items.get(id);
    if (!it) {
      const node = document.createElement('div');
      node.className = 'lbl ' + cls;
      this.root.appendChild(node);
      it = { node };
      this.items.set(id, it);
      requestAnimationFrame(() => node.classList.add('in'));
    } else {
      it.node.className = 'lbl in ' + cls;
    }
    if (it.html !== html) { it.node.innerHTML = html; it.html = html; }
    it.anchor = anchor;
    it.lead = lead;
    it.always = always;
    it.node.onclick = onClick || null;
    it.node.style.pointerEvents = onClick ? 'auto' : 'none';
    clearTimeout(it.timer);
    if (ttl) it.timer = setTimeout(() => this.remove(id), ttl);
    return it;
  }

  remove(id) {
    const it = this.items.get(id);
    if (!it) return;
    this.items.delete(id);
    clearTimeout(it.timer);
    it.node.classList.remove('in');
    setTimeout(() => it.node.remove(), 260);
  }

  clear(prefix) {
    for (const id of [...this.items.keys()]) if (id.startsWith(prefix)) this.remove(id);
  }

  update() {
    for (const it of this.items.values()) {
      const p = it.anchor(this.tmp);
      const s = this.globe.toScreen(p);
      it.node.style.transform = `translate3d(${s.x.toFixed(1)}px, ${(s.y - it.lead).toFixed(1)}px, 0)`;
      it.node.style.setProperty('--lead', it.lead + 'px');
      const hide = !it.always && !s.visible;
      if (hide !== it.hidden) { it.node.classList.toggle('behind', hide); it.hidden = hide; }
    }
  }
}
