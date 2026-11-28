import { firebaseConfig, isFirebaseConfigured } from '../config.js';

const LOCAL_KEY = 'jar.v1.guest';
const blank = () => ({ places: {}, scores: {} });

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));

function readLocal() {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (!raw) return blank();
    const d = JSON.parse(raw);
    return { places: d.places || {}, scores: d.scores || {} };
  } catch {
    return blank();
  }
}

function writeLocal(data) {
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(data)); } catch { /* storage blocked */ }
}

const isEmpty = (p) => !p || ((!p.notes || !p.notes.length) && (!p.lists || !p.lists.length));

function mergePlace(into, from) {
  const out = { ...from, ...into, notes: [...(into?.notes || [])], lists: [...(into?.lists || [])] };
  const noteIds = new Set(out.notes.map((n) => n.id));
  for (const n of from.notes || []) if (!noteIds.has(n.id)) out.notes.push(n);
  const listIds = new Set(out.lists.map((l) => l.id));
  for (const l of from.lists || []) if (!listIds.has(l.id)) out.lists.push(l);
  return out;
}

/**
 * The user's jar: notes and lists for every place, plus best game scores.
 * Guests keep it in this browser; signed-in users keep it in Firestore
 * under users/{uid}. Signing in moves guest data into the account.
 */
class Account {
  constructor() {
    this.user = null;
    this.mode = 'local';
    this.data = readLocal();
    this.listeners = new Set();
    this.dirty = new Set();
    this.scoresDirty = false;
    this.timer = null;
    this.saving = false;
    this.fb = null;
    this.ready = false;
  }

  get configured() { return isFirebaseConfigured; }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(type, detail) { for (const fn of this.listeners) fn(type, detail); }

  async init() {
    if (!isFirebaseConfigured) { this.ready = true; this.emit('auth'); return; }
    try {
      const [{ initializeApp }, A, F] = await Promise.all([import('firebase/app'), import('firebase/auth'), import('firebase/firestore')]);
      const app = initializeApp(firebaseConfig);
      const auth = A.getAuth(app);
      const db = F.getFirestore(app);
      this.fb = { A, F, auth, db };
      A.onAuthStateChanged(auth, async (u) => {
        if (u) await this.loadCloud(u);
        else {
          this.user = null;
          this.mode = 'local';
          this.data = readLocal();
        }
        this.ready = true;
        this.emit('auth');
        this.emit('change');
      });
    } catch (err) {
      console.error('Firebase failed to start', err);
      this.ready = true;
      this.emit('auth');
      this.emit('error', 'Sign-in is unavailable right now. Your jar is saved in this browser.');
    }
  }

  async signIn(kind) {
    if (!this.fb) throw new Error('not-configured');
    const { A, auth } = this.fb;
    const provider = kind === 'github' ? new A.GithubAuthProvider() : new A.GoogleAuthProvider();
    try {
      await A.signInWithPopup(auth, provider);
    } catch (err) {
      if (err.code === 'auth/popup-blocked' || err.code === 'auth/operation-not-supported-in-this-environment') {
        await A.signInWithRedirect(auth, provider);
        return;
      }
      if (err.code === 'auth/account-exists-with-different-credential') {
        throw new Error('That email already uses the other provider. Sign in with it instead.');
      }
      if (err.code === 'auth/popup-closed-by-user' || err.code === 'auth/cancelled-popup-request') return;
      throw err;
    }
  }

  async signOut() {
    await this.flush();
    if (this.fb) await this.fb.A.signOut(this.fb.auth);
  }

  async loadCloud(u) {
    const { F, db } = this.fb;
    const provider = u.providerData?.[0]?.providerId || '';
    this.user = {
      uid: u.uid,
      name: u.displayName || u.email || 'Traveller',
      photo: u.photoURL || '',
      provider: provider.includes('github') ? 'GitHub' : provider.includes('google') ? 'Google' : provider,
    };
    this.mode = 'cloud';
    const data = blank();
    try {
      const snap = await F.getDocs(F.collection(db, 'users', u.uid, 'places'));
      snap.forEach((d) => { data.places[d.id] = d.data(); });
      const me = await F.getDoc(F.doc(db, 'users', u.uid));
      if (me.exists()) data.scores = me.data().scores || {};
    } catch (err) {
      console.error(err);
      this.emit('error', 'Could not load your jar from the cloud. Check the Firestore rules in the README.');
    }
    // Move anything saved as a guest into the account.
    const guest = readLocal();
    const moved = Object.keys(guest.places).filter((k) => !isEmpty(guest.places[k]));
    for (const k of moved) {
      data.places[k] = data.places[k] ? mergePlace(data.places[k], guest.places[k]) : guest.places[k];
      this.dirty.add(k);
    }
    for (const [g, s] of Object.entries(guest.scores)) {
      if (!data.scores[g] || s > data.scores[g]) { data.scores[g] = s; this.scoresDirty = true; }
    }
    this.data = data;
    if (moved.length || this.scoresDirty) {
      writeLocal(blank());
      this.schedule();
      if (moved.length) this.emit('imported', moved.length);
    }
  }

  place(key) { return this.data.places[key] || null; }
  places() { return Object.entries(this.data.places).filter(([, p]) => !isEmpty(p)); }

  /** Mutate one place. `fn` receives a draft it can change in place. */
  update(key, name, fn) {
    const p = this.data.places[key] || { name, notes: [], lists: [] };
    p.name = name;
    fn(p);
    p.updatedAt = Date.now();
    if (isEmpty(p)) delete this.data.places[key];
    else this.data.places[key] = p;
    this.dirty.add(key);
    this.schedule();
    this.emit('change', key);
  }

  best(game) { return this.data.scores[game] || 0; }

  /** Records a score; returns true when it beats the previous best. */
  submitScore(game, score) {
    if (score <= this.best(game)) return false;
    this.data.scores[game] = score;
    this.scoresDirty = true;
    this.schedule();
    this.emit('change');
    return true;
  }

  schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 700);
  }

  async flush() {
    clearTimeout(this.timer);
    if (this.mode === 'local') {
      writeLocal(this.data);
      this.dirty.clear();
      this.scoresDirty = false;
      return;
    }
    if (!this.user || !this.fb) return;
    const { F, db } = this.fb;
    const keys = [...this.dirty];
    this.dirty.clear();
    const scores = this.scoresDirty;
    this.scoresDirty = false;
    this.saving = true;
    this.emit('saving', true);
    try {
      await Promise.all(keys.map((k) => {
        const ref = F.doc(db, 'users', this.user.uid, 'places', k);
        const p = this.data.places[k];
        return isEmpty(p) ? F.deleteDoc(ref) : F.setDoc(ref, p);
      }));
      if (scores || keys.length) {
        await F.setDoc(F.doc(db, 'users', this.user.uid), {
          scores: this.data.scores, name: this.user.name, updatedAt: Date.now(),
        }, { merge: true });
      }
    } catch (err) {
      console.error(err);
      keys.forEach((k) => this.dirty.add(k));
      if (scores) this.scoresDirty = true;
      this.emit('error', 'Saving to your account failed. Will retry.');
      setTimeout(() => this.schedule(), 5000);
    } finally {
      this.saving = false;
      this.emit('saving', false);
    }
  }
}

export const account = new Account();
window.addEventListener('beforeunload', () => { if (account.mode === 'local') writeLocal(account.data); });
