const API = '/api/admin';

let currentUser = null;
let selectedConversationId = null;
let inboxFilter = 'all';
let pollTimer = null;
let modalResolver = null;

async function api(path, opts = {}) {
  const res = await fetch(`${API}${path}`, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  if (res.status === 401) {
    showLogin();
    throw new Error('Unauthorized');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

function $(id) { return document.getElementById(id); }
function showLogin() {
  $('login-screen').classList.remove('hidden');
  $('app').classList.add('hidden');
  if (pollTimer) clearInterval(pollTimer);
}
function showApp() {
  $('login-screen').classList.add('hidden');
  $('app').classList.remove('hidden');
}

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 2800);
}

function channelBadge(channel) {
  const map = { whatsapp: ['wa', 'WhatsApp'], email: ['email', 'Email'], platform: ['web', 'Web'] };
  const [cls, label] = map[channel] || ['', channel];
  return `<span class="badge ${cls}">${label}</span>`;
}

function modeBadge(mode) {
  const m = mode || 'ai';
  return `<span class="badge ${m === 'ai' ? 'ai' : 'human'}">${m}</span>`;
}

function fmtTime(d) {
  if (!d) return '';
  const dt = new Date(d);
  return dt.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/* Navigation */
document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-item').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.section').forEach((s) => s.classList.remove('active'));
    btn.classList.add('active');
    const section = btn.dataset.section;
    $(`section-${section}`).classList.add('active');
    $('section-title').textContent = btn.textContent;
    loadSection(section);
  });
});

async function loadSection(section) {
  try {
    if (section === 'inbox') await loadInbox();
    if (section === 'contacts') await loadContacts();
    if (section === 'tasks') await loadTasks();
    if (section === 'appointments') await loadAppointments();
    if (section === 'tickets') await loadTickets();
    if (section === 'knowledge') await loadKnowledge();
    if (section === 'automations') await loadAutomations();
    if (section === 'team') await loadTeam();
    if (section === 'reports') await loadReports();
    if (section === 'integrations') await loadIntegrations();
    if (section === 'settings') await loadSettings();
    if (section === 'webchat') await loadWebChat();
  } catch (err) {
    toast(err.message);
  }
}

/* Auth */
$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('login-error').classList.add('hidden');
  try {
    const data = await api('/login', {
      method: 'POST',
      body: JSON.stringify({
        email: $('login-email').value,
        password: $('login-password').value,
      }),
    });
    currentUser = data.user;
    bootApp();
  } catch (err) {
    $('login-error').textContent = err.message;
    $('login-error').classList.remove('hidden');
  }
});

$('logout-btn').addEventListener('click', async () => {
  await api('/logout', { method: 'POST' });
  showLogin();
});

async function bootApp() {
  showApp();
  $('user-chip').textContent = `${currentUser.display_name} · ${currentUser.role}`;
  await refreshStatus();
  await loadInbox();
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    const active = document.querySelector('.nav-item.active')?.dataset.section;
    if (active === 'inbox') {
      await loadInbox(true);
      if (selectedConversationId) await openConversation(selectedConversationId, true);
    }
    await refreshStatus();
  }, 4000);
}

async function refreshStatus() {
  try {
    const s = await api('/status');
    const link = s.whatsappLink || {};
    const waLabel = link.connected
      ? 'WhatsApp: QR linked'
      : s.whatsapp
        ? 'WhatsApp: Cloud API'
        : 'WhatsApp: off';
    $('status-pills').innerHTML = `
      <span class="pill ${s.ai === 'gemini' ? 'ok' : ''}">AI: ${s.ai}</span>
      <span class="pill ${s.whatsapp ? 'ok' : ''}">${waLabel}</span>
      <span class="pill ${s.google?.connected ? 'ok' : ''}">Google</span>
      <span class="pill ${s.database === 'postgres' ? 'ok' : ''}">${s.database === 'memory' ? 'Demo DB' : 'Postgres'}</span>
    `;
  } catch { /* ignore */ }
}

/* Inbox */
$('inbox-filters').addEventListener('click', (e) => {
  const btn = e.target.closest('.filter');
  if (!btn) return;
  document.querySelectorAll('#inbox-filters .filter').forEach((b) => b.classList.remove('active'));
  btn.classList.add('active');
  inboxFilter = btn.dataset.filter;
  loadInbox();
});

let searchDebounce;
$('inbox-search').addEventListener('input', () => {
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(() => loadInbox(), 250);
});

function inboxQuery() {
  const params = new URLSearchParams();
  const q = $('inbox-search').value.trim();
  if (q) params.set('q', q);
  if (inboxFilter.startsWith('channel:')) params.set('channel', inboxFilter.split(':')[1]);
  if (inboxFilter.startsWith('handling:')) params.set('handling_mode', inboxFilter.split(':')[1]);
  if (inboxFilter.startsWith('status:')) params.set('status', inboxFilter.split(':')[1]);
  if (inboxFilter === 'unread') params.set('unread', '1');
  if (inboxFilter === 'unassigned') params.set('unassigned', '1');
  if (inboxFilter === 'assigned_to_me') params.set('assigned_to_me', '1');
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

async function loadInbox(silent = false) {
  const list = $('conversation-list');
  if (!silent) list.innerHTML = '<div class="empty">Loading…</div>';
  const conversations = await api(`/conversations${inboxQuery()}`);
  if (!conversations.length) {
    list.innerHTML = '<div class="empty">No conversations match these filters</div>';
    return;
  }
  list.innerHTML = conversations.map((c) => {
    const mode = c.handling_mode || (c.bot_paused ? 'human' : 'ai');
    const unread = c.unread_count > 0 ? `<span class="unread-dot">${c.unread_count}</span>` : '';
    return `
      <div class="conv-item ${c.id === selectedConversationId ? 'active' : ''}" data-id="${c.id}">
        <div class="top">
          <span class="name">${escapeHtml(c.customer_name || c.phone || c.email || 'Unknown')}</span>
          ${unread}
        </div>
        <div class="meta">
          ${channelBadge(c.channel)} ${modeBadge(mode)}
          <span>${fmtTime(c.last_message_at || c.updated_at)}</span>
        </div>
        <div class="preview">${escapeHtml(c.last_message || '—')}</div>
        <div class="meta">${escapeHtml(c.phone || c.email || c.external_id || '')} · ${c.status || 'open'}</div>
      </div>`;
  }).join('');
  list.querySelectorAll('.conv-item').forEach((el) => {
    el.addEventListener('click', () => openConversation(Number(el.dataset.id)));
  });
}

async function openConversation(id, silent = false) {
  selectedConversationId = id;
  const data = await api(`/conversations/${id}`);
  const { conversation: c, messages, notes, contact } = data;
  const mode = c.handling_mode || (c.bot_paused ? 'human' : 'ai');

  $('thread-header').classList.remove('hidden');
  $('thread-header').innerHTML = `
    <div>
      <strong>${escapeHtml(c.customer_name || contact?.display_name || 'Conversation')}</strong>
      ${channelBadge(c.channel)} ${modeBadge(mode)}
    </div>
    <div class="row-actions">
      <button class="btn-secondary" id="btn-clear-chat">Clear chat</button>
      <button class="btn-danger" id="btn-delete-chat">Delete</button>
      ${mode === 'ai'
        ? `<button class="btn-secondary" id="btn-takeover">Take over</button>`
        : `<button class="btn-secondary" id="btn-return-ai">Return to AI</button>`}
      <select id="status-select">
        <option value="open" ${c.status === 'open' ? 'selected' : ''}>Open</option>
        <option value="pending" ${c.status === 'pending' ? 'selected' : ''}>Pending</option>
        <option value="closed" ${c.status === 'closed' ? 'selected' : ''}>Closed</option>
      </select>
    </div>`;

  $('btn-takeover')?.addEventListener('click', async () => {
    await api(`/conversations/${id}/takeover`, { method: 'POST', body: '{}' });
    toast('You took over this conversation');
    openConversation(id);
  });
  $('btn-return-ai')?.addEventListener('click', async () => {
    await api(`/conversations/${id}/return-ai`, { method: 'POST', body: '{}' });
    toast('Returned to AI');
    openConversation(id);
  });
  $('btn-clear-chat')?.addEventListener('click', async () => {
    if (!confirm('Clear this chat history? This keeps the conversation but deletes messages, leads, and appointments linked to it.')) return;
    await api(`/conversations/${id}/clear`, { method: 'POST', body: '{}' });
    toast('Conversation cleared');
    openConversation(id);
    loadConversationList(true);
  });
  $('btn-delete-chat')?.addEventListener('click', async () => {
    if (!confirm('Delete this conversation permanently? This removes the thread and linked records.')) return;
    await api(`/conversations/${id}`, { method: 'DELETE' });
    toast('Conversation deleted');
    selectedConversationId = null;
    $('thread-header').classList.add('hidden');
    $('composer').classList.add('hidden');
    $('message-thread').innerHTML = '<div class="empty">Select a conversation</div>';
    $('contact-panel').innerHTML = '';
    loadConversationList(true);
  });
  $('status-select')?.addEventListener('change', async (e) => {
    await api(`/conversations/${id}/status`, {
      method: 'POST',
      body: JSON.stringify({ status: e.target.value }),
    });
  });

  const thread = $('message-thread');
  thread.innerHTML = messages.map((m) => {
    const who = m.sender_type === 'ai' ? 'AI' : m.sender_type === 'human' ? 'Staff' : m.direction === 'inbound' ? 'Contact' : 'Out';
    const failed = m.delivery_status === 'failed';
    const err = failed && m.error_message ? ` · ${escapeHtml(m.error_message)}` : '';
    return `<div class="bubble ${m.direction === 'outbound' ? 'outbound' : ''} ${m.sender_type === 'system' ? 'system' : ''} ${failed ? 'failed' : ''}">
      ${escapeHtml(m.content)}
      <span class="stamp">${who} · ${fmtTime(m.created_at)} · ${escapeHtml(m.delivery_status || '')}${err} ${m.is_ai ? '· AI' : ''}</span>
    </div>`;
  }).join('') || '<div class="empty">No messages yet</div>';

  if (notes?.length) {
    notes.forEach((n) => {
      thread.innerHTML += `<div class="bubble system">Note: ${escapeHtml(n.body)} <span class="stamp">${fmtTime(n.created_at)}</span></div>`;
    });
  }
  thread.scrollTop = thread.scrollHeight;

  $('composer').classList.remove('hidden');

  const panel = $('contact-panel');
  panel.innerHTML = `
    <div class="detail-block">
      <h4>Contact</h4>
      <div class="detail-row"><span>Name</span><span>${escapeHtml(contact?.display_name || c.customer_name || '—')}</span></div>
      <div class="detail-row"><span>Phone</span><span>${escapeHtml(contact?.primary_phone || c.phone || '—')}</span></div>
      <div class="detail-row"><span>Email</span><span>${escapeHtml(contact?.primary_email || c.email || '—')}</span></div>
      <div class="detail-row"><span>Company</span><span>${escapeHtml(contact?.company || '—')}</span></div>
    </div>
    <div class="detail-block">
      <h4>Conversation</h4>
      <div class="detail-row"><span>Status</span><span>${c.status || 'open'}</span></div>
      <div class="detail-row"><span>Handling</span><span>${mode}</span></div>
      <div class="detail-row"><span>Assignee</span><span>${c.assignee_id || 'Unassigned'}</span></div>
      <div class="detail-row"><span>Channel</span><span>${c.channel}</span></div>
    </div>
    <div class="detail-block">
      <h4>Linked records</h4>
      <p class="muted">Appointments, tasks, and tickets for this contact appear in their sections. Last contacted: ${fmtTime(contact?.last_contacted_at)}</p>
    </div>`;

  if (!silent) {
    document.querySelectorAll('.conv-item').forEach((el) => {
      el.classList.toggle('active', Number(el.dataset.id) === id);
    });
  }
}

$('btn-send').addEventListener('click', async () => {
  if (!selectedConversationId) return;
  const message = $('composer-input').value.trim();
  if (!message) return;
  try {
    await api(`/conversations/${selectedConversationId}/reply`, {
      method: 'POST',
      body: JSON.stringify({ message }),
    });
    $('composer-input').value = '';
    toast('Sent');
  } catch (err) {
    toast(err.message || 'Send failed');
  }
  openConversation(selectedConversationId);
});

$('btn-internal-note').addEventListener('click', async () => {
  if (!selectedConversationId) return;
  const message = $('composer-input').value.trim();
  if (!message) return;
  await api(`/conversations/${selectedConversationId}/reply`, {
    method: 'POST',
    body: JSON.stringify({ message, internal: true }),
  });
  $('composer-input').value = '';
  toast('Internal note saved');
  openConversation(selectedConversationId);
});

$('btn-suggest').addEventListener('click', async () => {
  if (!selectedConversationId) return;
  const data = await api(`/conversations/${selectedConversationId}/suggest`, { method: 'POST', body: '{}' });
  $('composer-input').value = data.suggestion || '';
});

/* Contacts */
async function loadContacts() {
  const q = $('contacts-search').value.trim();
  const contacts = await api(`/contacts${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  const el = $('contacts-table');
  if (!contacts.length) {
    el.innerHTML = '<div class="empty">No contacts yet</div>';
    return;
  }
  el.innerHTML = contacts.map((c) => `
    <div class="data-row">
      <div>
        <strong>${escapeHtml(c.display_name || 'Unnamed')}</strong>
        <div class="muted">${escapeHtml(c.primary_phone || '')} ${escapeHtml(c.primary_email || '')}</div>
      </div>
      <span class="muted">${escapeHtml(c.company || '')}</span>
    </div>`).join('');
}

$('contacts-search').addEventListener('input', () => loadContacts());
$('btn-new-contact').addEventListener('click', async () => {
  const fields = await openModal('New contact', [
    { name: 'display_name', label: 'Name' },
    { name: 'primary_phone', label: 'Phone' },
    { name: 'primary_email', label: 'Email' },
    { name: 'company', label: 'Company' },
  ]);
  if (!fields) return;
  await api('/contacts', { method: 'POST', body: JSON.stringify(fields) });
  toast('Contact created');
  loadContacts();
});

/* Tasks */
async function loadTasks() {
  const tasks = await api('/tasks');
  const el = $('tasks-list');
  if (!tasks.length) {
    el.innerHTML = '<div class="empty">No tasks</div>';
    return;
  }
  el.innerHTML = tasks.map((t) => `
    <div class="data-row">
      <div>
        <strong>${escapeHtml(t.title)}</strong>
        <div class="muted">${escapeHtml(t.description || '')}</div>
      </div>
      <div>
        <span class="badge">${t.status}</span>
        <button class="btn-ghost" data-done="${t.id}">Done</button>
      </div>
    </div>`).join('');
  el.querySelectorAll('[data-done]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/tasks/${btn.dataset.done}`, { method: 'PATCH', body: JSON.stringify({ status: 'done' }) });
      loadTasks();
    });
  });
}

$('btn-new-task').addEventListener('click', async () => {
  const fields = await openModal('New task', [
    { name: 'title', label: 'Title', required: true },
    { name: 'description', label: 'Description' },
  ]);
  if (!fields) return;
  await api('/tasks', { method: 'POST', body: JSON.stringify(fields) });
  loadTasks();
});

/* Appointments */
async function loadAppointments() {
  const list = await api('/appointments');
  const el = $('appointments-list');
  if (!list.length) {
    el.innerHTML = '<div class="empty">No appointments</div>';
    return;
  }
  el.innerHTML = list.map((a) => `
    <div class="data-row">
      <div>
        <strong>${escapeHtml(a.customer_name || 'Customer')}</strong>
        <div class="muted">${fmtTime(a.starts_at)} → ${fmtTime(a.ends_at)} · ${channelBadge(a.channel)}</div>
      </div>
      <div>
        <span class="badge">${a.status}</span>
        ${a.status !== 'cancelled' ? `<button class="btn-ghost" data-cancel="${a.id}">Cancel</button>` : ''}
      </div>
    </div>`).join('');
  el.querySelectorAll('[data-cancel]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/appointments/${btn.dataset.cancel}/cancel`, { method: 'POST', body: '{}' });
      loadAppointments();
    });
  });
}

/* Tickets */
async function loadTickets() {
  const list = await api('/tickets');
  const el = $('tickets-list');
  if (!list.length) {
    el.innerHTML = '<div class="empty">No tickets</div>';
    return;
  }
  el.innerHTML = list.map((t) => `
    <div class="data-row">
      <div>
        <strong>${escapeHtml(t.subject)}</strong>
        <div class="muted">${escapeHtml(t.description || '')}</div>
      </div>
      <span class="badge">${t.status} · ${t.priority}</span>
    </div>`).join('');
}

$('btn-new-ticket').addEventListener('click', async () => {
  const fields = await openModal('New ticket', [
    { name: 'subject', label: 'Subject', required: true },
    { name: 'description', label: 'Description' },
  ]);
  if (!fields) return;
  await api('/tickets', { method: 'POST', body: JSON.stringify(fields) });
  loadTickets();
});

/* Knowledge */
async function loadKnowledge() {
  const list = await api('/knowledge');
  const el = $('knowledge-list');
  if (!list.length) {
    el.innerHTML = '<div class="empty">No knowledge articles</div>';
    return;
  }
  el.innerHTML = list.map((a) => `
    <div class="data-row">
      <div>
        <strong>${escapeHtml(a.title)}</strong>
        <div class="muted">${escapeHtml(a.body)}</div>
      </div>
      <span class="badge">${a.category}</span>
    </div>`).join('');
}

$('btn-new-kb').addEventListener('click', async () => {
  const fields = await openModal('New knowledge article', [
    { name: 'title', label: 'Title', required: true },
    { name: 'body', label: 'Body', required: true },
    { name: 'category', label: 'Category' },
  ]);
  if (!fields) return;
  await api('/knowledge', { method: 'POST', body: JSON.stringify(fields) });
  loadKnowledge();
});

async function loadAutomations() {
  const list = await api('/automations');
  const el = $('automations-list');
  if (!list.length) {
    el.innerHTML = '<div class="empty">No automation rules yet. Rules will appear here when configured for Bokas Tech.</div>';
    return;
  }
  el.innerHTML = list.map((r) => `
    <div class="data-row"><strong>${escapeHtml(r.name)}</strong><span class="badge">${r.active ? 'active' : 'off'}</span></div>
  `).join('');
}

async function loadTeam() {
  const list = await api('/team');
  $('team-list').innerHTML = list.map((m) => `
    <div class="data-row">
      <div><strong>${escapeHtml(m.display_name)}</strong><div class="muted">${escapeHtml(m.email)}</div></div>
      <span class="badge">${m.role}</span>
    </div>`).join('') || '<div class="empty">No team members</div>';
}

$('btn-new-member').addEventListener('click', async () => {
  const fields = await openModal('Invite team member', [
    { name: 'display_name', label: 'Name', required: true },
    { name: 'email', label: 'Email', required: true },
    { name: 'password', label: 'Temporary password', required: true },
    { name: 'role', label: 'Role (admin|manager|agent|viewer)' },
  ]);
  if (!fields) return;
  await api('/team', { method: 'POST', body: JSON.stringify(fields) });
  toast('Member added');
  loadTeam();
});

async function loadReports() {
  const s = await api('/reports/summary');
  $('reports-grid').innerHTML = Object.entries(s).map(([k, v]) => `
    <div class="stat-card"><div class="num">${v}</div><div class="label">${k.replace(/_/g, ' ')}</div></div>
  `).join('');
}

async function loadIntegrations() {
  const data = await api('/integrations');
  const live = data.live || {};
  const link = live.whatsappLink || {};
  const cloud = live.cloud || {};
  if (cloud.configured) {
    $('wa-status').innerHTML =
      `<span class="pill ok">Cloud API ready</span> phone id ${escapeHtml(cloud.phoneNumberId || '')} — customers must message this Business number (not personal WhatsApp)`;
  } else if (link.connected) {
    $('wa-status').innerHTML = `<span class="pill ok">QR phone linked</span> ${escapeHtml(link.phone || '')} (higher ban risk — prefer Cloud API)`;
  } else if (link.status === 'qr') {
    $('wa-status').innerHTML =
      '<span class="pill">QR available</span> — prefer Cloud API credentials below to avoid ban risk';
  } else {
    $('wa-status').innerHTML = '<span class="pill">Not configured</span>';
  }
  if (link.qr && !cloud.configured) {
    $('wa-qr').classList.remove('hidden');
    $('wa-qr').innerHTML = `<img src="${link.qr}" alt="WhatsApp QR">`;
  } else {
    $('wa-qr').classList.add('hidden');
  }
  if (cloud.verifyToken) {
    $('wa-verify').value = cloud.verifyToken || 'bokas_tech_verify_token';
  }
  $('google-status').textContent = live.google?.connected
    ? `Connected as ${live.google.email}`
    : 'Not connected';
}

$('btn-wa-connect').addEventListener('click', async () => {
  await api('/whatsapp/connect', { method: 'POST', body: '{}' });
  toast('WhatsApp connect started');
  loadIntegrations();
});
$('btn-wa-logout').addEventListener('click', async () => {
  await api('/whatsapp/logout', { method: 'POST', body: '{}' });
  loadIntegrations();
});
$('wa-cloud-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/whatsapp/cloud', {
    method: 'POST',
    body: JSON.stringify({
      token: $('wa-token').value,
      phoneNumberId: $('wa-phone-id').value,
      verifyToken: $('wa-verify').value,
    }),
  });
  toast('Cloud API saved');
});
$('btn-google-connect').addEventListener('click', async () => {
  const data = await api('/google/connect');
  if (data.url) location.href = data.url;
});
$('btn-google-disconnect').addEventListener('click', async () => {
  await api('/google/disconnect', { method: 'POST', body: '{}' });
  loadIntegrations();
});

async function loadSettings() {
  const cfg = await api('/config');
  ['business_name', 'ai_receptionist_name', 'greeting', 'business_hours', 'service_area', 'timezone', 'handoff_keywords']
    .forEach((k) => {
      const el = $(`cfg-${k}`);
      if (el) el.value = cfg[k] || '';
    });
}

$('settings-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = {};
  new FormData(e.target).forEach((v, k) => { body[k] = v; });
  await api('/config', { method: 'PATCH', body: JSON.stringify(body) });
  toast('Bokas Tech settings saved');
});

async function loadWebChat() {
  const data = await api('/web-chat');
  renderWebChat(data.messages || []);
}

function renderWebChat(messages) {
  $('webchat-thread').innerHTML = messages.map((m) => `
    <div class="bubble ${m.direction === 'outbound' ? 'outbound' : ''}">
      ${escapeHtml(m.content)}
      <span class="stamp">${fmtTime(m.created_at)}</span>
    </div>`).join('') || '<div class="empty">Start a web platform conversation</div>';
}

$('btn-webchat-send').addEventListener('click', async () => {
  const message = $('webchat-input').value.trim();
  if (!message) return;
  const data = await api('/web-chat', { method: 'POST', body: JSON.stringify({ message }) });
  $('webchat-input').value = '';
  renderWebChat(data.messages || []);
});
$('btn-webchat-reset').addEventListener('click', async () => {
  await api('/web-chat', { method: 'POST', body: JSON.stringify({ reset: true }) });
  renderWebChat([]);
});

/* Modal */
function openModal(title, fields) {
  return new Promise((resolve) => {
    modalResolver = resolve;
    $('modal-title').textContent = title;
    $('modal-body').innerHTML = fields.map((f) => `
      <label style="display:block;margin:.5rem 0">
        <span class="muted">${f.label}</span>
        <input name="${f.name}" ${f.required ? 'required' : ''} style="width:100%;margin-top:.25rem">
      </label>`).join('');
    $('modal').classList.remove('hidden');
  });
}

$('modal-cancel').addEventListener('click', () => {
  $('modal').classList.add('hidden');
  if (modalResolver) modalResolver(null);
});
$('modal-confirm').addEventListener('click', () => {
  const inputs = $('modal-body').querySelectorAll('input');
  const data = {};
  inputs.forEach((i) => { data[i.name] = i.value; });
  $('modal').classList.add('hidden');
  if (modalResolver) modalResolver(data);
});

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* Boot */
(async () => {
  try {
    const me = await api('/me');
    currentUser = me.user;
    bootApp();
  } catch {
    showLogin();
  }
})();
