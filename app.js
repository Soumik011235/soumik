'use strict';
const SUPABASE_URL = 'https://fwyilwwpledkmihpogiy.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZ3eWlsd3dwbGVka21paHBvZ2l5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc1MzE3NjksImV4cCI6MjExMzEwNzc2OX0.tJZel5qZlN2BLUEqm3Ggpa8M_uRAU4IuNIZfYKyg1rk';
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

const $ = id => document.getElementById(id);
const state = { user: null, courses: [], lessonMeta: [], done: new Set(), course: null, lessons: [], lesson: null, mode: 'login' };

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const errText = e => (e && e.message) || 'Something went wrong. Check your connection and try again.';
const loading = (el, text = 'Loading…') => { el.innerHTML = `<div class="state"><div class="spinner"></div>${esc(text)}</div>`; };
const failure = (el, e, retry) => {
  el.innerHTML = `<div class="state error">${esc(errText(e))}<br><button class="btn small" id="retryBtn">Try again</button></div>`;
  $('retryBtn').onclick = retry;
};
let toastTimer;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}

/* ---------- Theme ---------- */
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  $('themeBtn').textContent = t === 'dark' ? 'Light mode' : 'Dark mode';
  try { localStorage.setItem('theme', t); } catch (_) {}
}
let saved = null; try { saved = localStorage.getItem('theme'); } catch (_) {}
applyTheme(saved || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
$('themeBtn').onclick = () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');

/* ---------- Auth ---------- */
const dlg = $('authDialog');
function setMode(mode) {
  state.mode = mode;
  const up = mode === 'signup';
  $('authTitle').textContent = up ? 'Create account' : 'Log in';
  $('authSubmit').textContent = up ? 'Sign up' : 'Log in';
  $('authSwitch').textContent = up ? 'Have an account? Log in' : 'New here? Create an account';
  $('nameRow').hidden = !up;
  $('password').autocomplete = up ? 'new-password' : 'current-password';
  setMsg('');
}
function setMsg(text, kind = '') { const m = $('authMsg'); m.textContent = text; m.className = 'msg ' + kind; }

$('authBtn').onclick = async () => {
  if (state.user) {
    const { error } = await sb.auth.signOut();
    if (error) return toast(errText(error));
    toast('Logged out');
  } else { setMode('login'); dlg.showModal(); }
};
$('authCancel').onclick = () => dlg.close();
$('authSwitch').onclick = () => setMode(state.mode === 'login' ? 'signup' : 'login');

$('authForm').addEventListener('submit', async e => {
  e.preventDefault();
  const email = $('email').value.trim(), password = $('password').value;
  if (!email || password.length < 6) return setMsg('Enter an email and a password of at least 6 characters.', 'err');
  const btn = $('authSubmit'); btn.disabled = true; setMsg('Please wait…');
  try {
    if (state.mode === 'signup') {
      const { data, error } = await sb.auth.signUp({ email, password, options: { data: { full_name: $('fullName').value.trim() } } });
      if (error) throw error;
      if (!data.session) return setMsg('Account created. Check your email to confirm it, then log in.', 'ok');
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
    }
    dlg.close(); $('authForm').reset();
  } catch (err) { setMsg(errText(err), 'err'); }
  finally { btn.disabled = false; }
});

sb.auth.onAuthStateChange((_evt, session) => {
  state.user = session ? session.user : null;
  const u = state.user;
  $('userLabel').hidden = !u;
  $('userLabel').textContent = u ? (u.user_metadata?.full_name || u.email) : '';
  $('authBtn').textContent = u ? 'Log out' : 'Log in';
  setTimeout(async () => {   // defer: avoid calling Supabase inside the auth callback
    await loadProgress();
    renderCourses();
    if (state.course) { renderLessonList(); updateCourseBar(); if (state.lesson) showLesson(state.lesson); }
  }, 0);
});

/* ---------- Courses ---------- */
async function loadCourses() {
  const grid = $('courseGrid'); loading(grid, 'Loading courses…');
  try {
    const [c, l] = await Promise.all([
      sb.from('courses').select('*').order('title'),
      sb.from('lessons').select('id, course_id')
    ]);
    if (c.error) throw c.error; if (l.error) throw l.error;
    state.courses = c.data; state.lessonMeta = l.data;
    const cats = [...new Set(c.data.map(x => x.category).filter(Boolean))].sort();
    $('category').innerHTML = '<option value="">All categories</option>' + cats.map(x => `<option>${esc(x)}</option>`).join('');
    await loadProgress(); renderCourses();
  } catch (e) { failure(grid, e, loadCourses); }
}
async function loadProgress() {
  state.done = new Set();
  if (!state.user) return;
  const { data, error } = await sb.from('user_progress').select('lesson_id').eq('user_id', state.user.id).eq('completed', true);
  if (error) return toast('Could not load progress: ' + errText(error));
  state.done = new Set(data.map(r => String(r.lesson_id)));
}
function courseStats(courseId) {
  const ids = state.lessonMeta.filter(l => l.course_id === courseId).map(l => String(l.id));
  const done = ids.filter(id => state.done.has(id)).length;
  return { total: ids.length, done, pct: ids.length ? Math.round(done / ids.length * 100) : 0 };
}
function renderCourses() {
  const q = $('search').value.trim().toLowerCase(), cat = $('category').value, grid = $('courseGrid');
  if (!state.courses.length && !grid.querySelector('.error')) { grid.innerHTML = '<div class="state">No courses yet. Add rows to the courses table in Supabase.</div>'; return; }
  const list = state.courses.filter(c => (!cat || c.category === cat) && (!q || `${c.title} ${c.description || ''}`.toLowerCase().includes(q)));
  if (!list.length) { grid.innerHTML = '<div class="state">No courses match. Try a different search or category.</div>'; return; }
  grid.innerHTML = list.map(c => {
    const s = courseStats(c.id);
    const prog = state.user ? `<div class="progress-wrap"><div class="bar-track"><div class="bar-fill" style="width:${s.pct}%"></div></div>${s.done}/${s.total}</div>` : `<span class="progress-wrap">${s.total} lessons</span>`;
    return `<button class="card" data-id="${esc(c.id)}">${c.category ? `<span class="tag">${esc(c.category)}</span>` : ''}<h3>${esc(c.title)}</h3><p>${esc(c.description || '')}</p>${prog}</button>`;
  }).join('');
  grid.querySelectorAll('.card').forEach(b => b.onclick = () => openCourse(state.courses.find(c => String(c.id) === b.dataset.id)));
}
$('search').oninput = renderCourses; $('category').onchange = renderCourses;

/* ---------- Course & lessons ---------- */
function showView(name) { $('viewCourses').hidden = name !== 'courses'; $('viewCourse').hidden = name !== 'course'; window.scrollTo(0, 0); }
$('backBtn').onclick = $('homeBtn').onclick = () => { state.course = null; state.lesson = null; showView('courses'); renderCourses(); };

async function openCourse(course) {
  state.course = course; state.lessons = []; state.lesson = null;
  $('courseTitle').textContent = course.title; showView('course');
  loading($('lessonPane'), 'Loading lessons…'); $('lessonList').innerHTML = ''; updateCourseBar();
  try {
    const { data, error } = await sb.from('lessons').select('*').eq('course_id', course.id).order('position', { ascending: true });
    if (error) throw error;
    state.lessons = data;
    if (!data.length) { $('lessonPane').innerHTML = '<div class="state">This course has no lessons yet.</div>'; return; }
    renderLessonList(); updateCourseBar();
    showLesson(data.find(l => !state.done.has(String(l.id))) || data[0]);
  } catch (e) { failure($('lessonPane'), e, () => openCourse(course)); }
}
function updateCourseBar() {
  if (!state.course) return;
  const total = state.lessons.length, done = state.lessons.filter(l => state.done.has(String(l.id))).length;
  const pct = total ? Math.round(done / total * 100) : 0;
  $('courseBar').style.width = (state.user ? pct : 0) + '%';
  $('courseTitle').nextElementSibling.querySelector('span').textContent = state.user ? `${done}/${total} done (${pct}%)` : 'Log in to track progress';
}
function renderLessonList() {
  const nav = $('lessonList');
  nav.innerHTML = state.lessons.map(l => `<button class="lesson-item ${state.done.has(String(l.id)) ? 'is-done' : ''} ${state.lesson && state.lesson.id === l.id ? 'active' : ''}" data-id="${esc(l.id)}"><span class="tick"></span>${esc(l.title)}</button>`).join('');
  nav.querySelectorAll('.lesson-item').forEach(b => b.onclick = () => showLesson(state.lessons.find(l => String(l.id) === b.dataset.id)));
}

function youtubeEmbed(url) {
  if (!url) return null;
  const m = String(url).match(/(?:youtu\.be\/|v=|embed\/|shorts\/)([\w-]{11})/);
  return m ? `https://www.youtube-nocookie.com/embed/${m[1]}` : null;
}
function formatNotes(text) {   // light formatting: # headings, - lists, **bold**, *italic*
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>');
  let html = '', inList = false;
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    if (/^[-*] /.test(line)) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${inline(line.slice(2))}</li>`; continue; }
    if (inList) { html += '</ul>'; inList = false; }
    if (/^#{1,3} /.test(line)) html += `<h3>${inline(line.replace(/^#+ /, ''))}</h3>`;
    else if (line) html += `<p>${inline(line)}</p>`;
  }
  return html + (inList ? '</ul>' : '');
}

function showLesson(lesson) {
  state.lesson = lesson; renderLessonList();
  const done = state.done.has(String(lesson.id));
  const embed = youtubeEmbed(lesson.video_url);
  $('lessonPane').innerHTML = `
    <div class="lesson-head"><h2>${esc(lesson.title)}</h2>
      <button class="btn ${done ? 'done' : ''}" id="doneBtn">${done ? 'Completed ✓' : 'Mark as completed'}</button></div>
    ${embed ? `<div class="video"><iframe src="${embed}" title="${esc(lesson.title)}" allowfullscreen loading="lazy"></iframe></div>` : ''}
    <div class="notes-body">${formatNotes(lesson.content)}</div>
    <section class="my-notes"><h3>My private notes</h3><div id="notesArea"></div></section>`;
  $('doneBtn').onclick = toggleComplete;
  loadNotes();
}

async function toggleComplete() {
  if (!state.user) { setMode('login'); return dlg.showModal(); }
  const btn = $('doneBtn'), id = state.lesson.id, nowDone = !state.done.has(String(id));
  btn.disabled = true; btn.textContent = 'Saving…';
  try {
    const { error } = await sb.from('user_progress').upsert(
      { user_id: state.user.id, lesson_id: id, completed: nowDone, completed_at: nowDone ? new Date().toISOString() : null },
      { onConflict: 'user_id,lesson_id' });
    if (error) throw error;
    nowDone ? state.done.add(String(id)) : state.done.delete(String(id));
    toast(nowDone ? 'Lesson completed' : 'Marked as not completed');
  } catch (e) { toast('Could not save progress: ' + errText(e)); }
  showLesson(state.lesson); updateCourseBar();
}

/* ---------- Personal notes ---------- */
async function loadNotes() {
  const area = $('notesArea'); if (!area) return;
  if (!state.user) { area.innerHTML = '<p class="state">Log in to write private notes for this lesson.</p>'; return; }
  loading(area, 'Loading your notes…');
  const lessonId = state.lesson.id;
  try {
    const { data, error } = await sb.from('study_notes').select('*').eq('user_id', state.user.id).eq('lesson_id', lessonId).order('created_at', { ascending: false });
    if (error) throw error;
    if (!state.lesson || state.lesson.id !== lessonId) return;
    area.innerHTML = `<textarea id="newNote" rows="3" placeholder="Write a note…" aria-label="New note"></textarea>
      <div class="row"><button class="btn" id="addNote">Save note</button></div><div id="noteList"></div>`;
    $('addNote').onclick = addNote;
    renderNotes(data);
  } catch (e) { failure(area, e, loadNotes); }
}
function renderNotes(notes) {
  const box = $('noteList');
  box.innerHTML = notes.length ? notes.map(n => `<div class="note" data-id="${esc(n.id)}"><p>${esc(n.content)}</p><small>${new Date(n.created_at).toLocaleString()}</small>
    <div class="row"><button class="btn ghost small" data-act="edit">Edit</button><button class="btn danger small" data-act="del">Delete</button></div></div>`).join('') : '<p class="state">No notes yet. Write your first one above.</p>';
  box.querySelectorAll('.note').forEach(el => {
    const n = notes.find(x => String(x.id) === el.dataset.id);
    el.querySelector('[data-act=del]').onclick = () => deleteNote(n);
    el.querySelector('[data-act=edit]').onclick = () => editNote(el, n);
  });
}
async function addNote() {
  const ta = $('newNote'), text = ta.value.trim(), btn = $('addNote');
  if (!text) return toast('Write something first.');
  btn.disabled = true; btn.textContent = 'Saving…';
  try {
    const { error } = await sb.from('study_notes').insert({ user_id: state.user.id, lesson_id: state.lesson.id, content: text });
    if (error) throw error;
    toast('Note saved'); await loadNotes();
  } catch (e) { toast('Could not save note: ' + errText(e)); btn.disabled = false; btn.textContent = 'Save note'; }
}
function editNote(el, n) {
  el.innerHTML = `<textarea rows="3" aria-label="Edit note">${esc(n.content)}</textarea>
    <div class="row"><button class="btn small" data-act="save">Save changes</button><button class="btn ghost small" data-act="cancel">Cancel</button></div>`;
  el.querySelector('[data-act=cancel]').onclick = loadNotes;
  el.querySelector('[data-act=save]').onclick = async ev => {
    const text = el.querySelector('textarea').value.trim();
    if (!text) return toast('A note can’t be empty. Delete it instead.');
    ev.target.disabled = true; ev.target.textContent = 'Saving…';
    try {
      const { error } = await sb.from('study_notes').update({ content: text }).eq('id', n.id).eq('user_id', state.user.id);
      if (error) throw error;
      toast('Note updated'); loadNotes();
    } catch (e) { toast('Could not update note: ' + errText(e)); ev.target.disabled = false; ev.target.textContent = 'Save changes'; }
  };
}
async function deleteNote(n) {
  if (!confirm('Delete this note? This can’t be undone.')) return;
  try {
    const { error } = await sb.from('study_notes').delete().eq('id', n.id).eq('user_id', state.user.id);
    if (error) throw error;
    toast('Note deleted'); loadNotes();
  } catch (e) { toast('Could not delete note: ' + errText(e)); }
}

loadCourses();
