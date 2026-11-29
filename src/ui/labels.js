import * as THREE from 'three';

/**
 * HTML callouts pinned to points on the globe. Each label has an anchor
 * function returning a world position, so it follows teardown offsets.
 *
 * Decluttering: small place tags ("tagged") never overlap. Each frame they are placed
 * in order of priority (the order they were added: biggest places first) and any tag
 * that would cover one already placed, or a callout, fades out until there's room.
 */
export class Labels {
  constructor(root, globe) {
    this.root = root;
    this.globe = globe;
    this.items = new Map();
    this.tmp = new THREE.Vector3();
    this.boxes = [];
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
      it.node.className = 'lbl in ' + cls + (it.crowded ? ' crowd' : '') + (it.hidden ? ' behind' : '');
    }
    if (it.html !== html) { it.node.innerHTML = html; it.html = html; it.size = null; }
    it.anchor = anchor;
    it.lead = lead;
    it.always = always;
    it.tag = cls.includes('tagged');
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

  /** Measured once per content change (a layout read), then reused every frame. */
  sizeOf(it) {
    if (!it.size) {
      const b = it.node.firstElementChild;
      it.size = b ? [b.offsetWidth, b.offsetHeight] : [0, 0];
    }
    return it.size;
  }

  update() {
    // Low quality redraws labels every other frame.
    if ((this.n = (this.n || 0) + 1) % (this.globe.labelEvery || 1)) return;
    const placed = this.boxes;
    placed.length = 0;
    const tags = [];
    for (const it of this.items.values()) {
      const p = it.anchor(this.tmp);
      const s = this.globe.toScreen(p);
      const x = s.x, y = s.y - it.lead;
      if (it.x === undefined || Math.abs(x - it.x) > 0.25 || Math.abs(y - it.y) > 0.25) {
        it.node.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
        it.x = x; it.y = y;
      }
      if (it.leadSet !== it.lead) { it.node.style.setProperty('--lead', it.lead + 'px'); it.leadSet = it.lead; }
      const hide = !it.always && !s.visible;
      if (hide !== it.hidden) { it.node.classList.toggle('behind', hide); it.hidden = hide; }
      if (hide) continue;
      if (it.tag) tags.push(it);
      else if (it.html && it.node.classList.contains('callout')) {
        // Callouts are obstacles: tags give way to them.
        const [w, h] = this.sizeOf(it);
        placed.push([x - w / 2, y - h, x + w / 2, y]);
      }
    }
    for (const it of tags) {
      const [w, h] = this.sizeOf(it);
      const pad = 3;
      const box = [it.x - w / 2 - pad, it.y - pad, it.x + w / 2 + pad, it.y + h + pad];
      // tags sit centred on the point (translate -50%, 50% of a bottom-anchored body)
      box[1] -= h / 2; box[3] -= h / 2;
      let hit = false;
      for (const b of placed) {
        if (box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1]) { hit = true; break; }
      }
      if (!hit) placed.push(box);
      if (hit !== it.crowded) { it.node.classList.toggle('crowd', hit); it.crowded = hit; }
    }
  }
}
