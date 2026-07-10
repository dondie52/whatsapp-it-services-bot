const API = '/api/admin';

let currentConversationId = null;
let refreshInterval = null;

async function api(path, options = {}) {
  const res = await fetch(`${API}${path}`, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...options.headers },
    ...options,
  });
  if (res.status === 401) {
    showLogin();
    throw new Error('Unauthorized');
  }
  return res.json();
}

function showLogin() {
  document.getElementById('login-screen').classList.remove('hidden');
  document.getElementById('app').classList.add('hidden');
  if (refreshInterval) clearInterval(refreshInterval);
}

function showApp() {
  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');
  loadWhatsAppStatus();
  loadStatus();
  refreshInterval = setInterval(() => {
    const activeTab = document.querySelector('.tab.active')?.dataset.tab;
    if (activeTab === 'whatsapp') loadWhatsAppStatus();
    if (activeTab === 'inbox') loadInbox();
    if (activeTab === 'leads') loadLeads();
  }, 3000);
}

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const password = document.getElementById('password').value;
  try {
    const res = await fetch(`${API}/login`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    if (res.ok) {
      showApp();
    } else {
      document.getElementById('login-error').textContent = 'Invalid password';
      document.getElementById('login-error').classList.remove('hidden');
    }
  } catch {
    document.getElementById('login-error').textContent = 'Connection error';
    document.getElementById('login-error').classList.remove('hidden');
  }
});

document.getElementById('logout-btn').addEventListener('click', async () => {
  await api('/logout', { method: 'POST' });
  showLogin();
});

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById(`${tab.dataset.tab}-panel`).classList.add('active');

    if (tab.dataset.tab === 'whatsapp') loadWhatsAppStatus();
    if (tab.dataset.tab === 'test') loadTestChat();
    if (tab.dataset.tab === 'inbox') loadInbox();
    if (tab.dataset.tab === 'leads') loadLeads();
    if (tab.dataset.tab === 'faqs') loadFaqs();
    if (tab.dataset.tab === 'settings') loadSettings();
  });
});

async function loadWhatsAppStatus() {
  try {
    const s = await api('/whatsapp');
    const statusEl = document.getElementById('wa-status');
    const qrWrap = document.getElementById('wa-qr-wrap');
    const qrImg = document.getElementById('wa-qr');
    const cloudStatus = document.getElementById('cloud-status');

    if (s.cloud) {
      const vt = document.getElementById('verify-token-display');
      const vi = document.getElementById('cloud-verify');
      if (vt) vt.textContent = s.cloud.verifyToken || 'it_support_verify_token';
      if (vi && !vi.dataset.touched) vi.value = s.cloud.verifyToken || 'it_support_verify_token';
      if (cloudStatus) {
        cloudStatus.textContent = s.cloud.configured
          ? `Cloud API ready (Phone Number ID: ${s.cloud.phoneNumberId})`
          : 'Cloud API not configured yet — follow the steps and paste your token + Phone Number ID';
      }
    }

    if (s.connected) {
      statusEl.textContent = `QR link connected (${s.phone || 'linked'}). Keep this PC on.`;
      qrWrap.classList.add('hidden');
    } else if (s.status === 'qr' && s.qr) {
      statusEl.textContent = 'Scan with WhatsApp Business → Settings → Linked devices → Link a device';
      qrImg.src = s.qr;
      qrWrap.classList.remove('hidden');
    } else if (s.status === 'connecting') {
      statusEl.textContent = 'Connecting… waiting for QR…';
      qrWrap.classList.add('hidden');
    } else {
      statusEl.textContent = 'QR link not connected (optional if you use Cloud API).';
      qrWrap.classList.add('hidden');
    }
  } catch {
    document.getElementById('wa-status').textContent = 'Could not load WhatsApp status';
  }
}

document.getElementById('cloud-api-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const token = document.getElementById('cloud-token').value.trim();
  const phoneNumberId = document.getElementById('cloud-phone-id').value.trim();
  const verifyToken = document.getElementById('cloud-verify').value.trim();
  if (!token || !phoneNumberId) {
    alert('Paste both Access Token and Phone Number ID from Meta API Setup');
    return;
  }
  await api('/whatsapp/cloud', {
    method: 'POST',
    body: JSON.stringify({ token, phoneNumberId, verifyToken }),
  });
  document.getElementById('cloud-token').value = '';
  alert('Cloud API credentials saved!');
  loadWhatsAppStatus();
});

document.getElementById('cloud-verify').addEventListener('input', () => {
  document.getElementById('cloud-verify').dataset.touched = '1';
});

document.getElementById('wa-connect-btn').addEventListener('click', async () => {
  document.getElementById('wa-status').textContent = 'Starting connection…';
  await api('/whatsapp/connect', { method: 'POST', body: '{}' });
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    await loadWhatsAppStatus();
    const s = await api('/whatsapp');
    if (s.qr || s.connected) break;
  }
});

document.getElementById('wa-logout-btn').addEventListener('click', async () => {
  if (!confirm('Disconnect WhatsApp from this bot?')) return;
  await api('/whatsapp/logout', { method: 'POST', body: '{}' });
  loadWhatsAppStatus();
});

async function loadStatus() {
  try {
    const s = await api('/status');
    const banner = document.getElementById('status-banner');
    const aiLabel = s.ai === 'gemini' ? 'Google Gemini (free)' : 'FAQ keyword matching (no AI key)';
    const wa = s.whatsappLink;
    const waLabel = wa?.connected
      ? `WhatsApp Business connected (${wa.phone || 'linked'})`
      : wa?.status === 'qr'
        ? 'WhatsApp Business: scan QR'
        : 'WhatsApp Business not connected';
    const dbLabel = s.database === 'postgres' ? 'PostgreSQL' : 'In-memory (demo)';
    banner.textContent = `AI: ${aiLabel} · ${waLabel} · Storage: ${dbLabel}`;
  } catch {
    // ignore
  }
}

function renderTestMessages(messages) {
  const el = document.getElementById('test-messages');
  if (!messages?.length) {
    el.innerHTML = '<p class="placeholder">Type a message below to try the bot</p>';
    return;
  }
  el.innerHTML = messages.map((m) => `
    <div class="message ${m.direction}">
      ${escapeHtml(m.content)}
      <div class="time">${formatTime(m.created_at)}</div>
    </div>
  `).join('');
  el.scrollTop = el.scrollHeight;
}

async function loadTestChat() {
  loadStatus();
  try {
    const data = await api('/test-chat');
    renderTestMessages(data.messages);
  } catch {
    renderTestMessages([]);
  }
}

async function sendTestMessage() {
  const input = document.getElementById('test-input');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  input.disabled = true;
  try {
    const data = await api('/test-chat', {
      method: 'POST',
      body: JSON.stringify({ message: text }),
    });
    renderTestMessages(data.messages);
  } catch {
    alert('Failed to send — is the server running?');
  } finally {
    input.disabled = false;
    input.focus();
  }
}

document.getElementById('test-send').addEventListener('click', sendTestMessage);
document.getElementById('test-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') sendTestMessage();
});
document.getElementById('reset-test-chat').addEventListener('click', async () => {
  await api('/test-chat', { method: 'POST', body: JSON.stringify({ reset: true }) });
  renderTestMessages([]);
});

async function loadInbox() {
  const conversations = await api('/conversations');
  const list = document.getElementById('conversation-list');
  list.innerHTML = conversations.map((c) => `
    <div class="conv-item ${c.id === currentConversationId ? 'active' : ''}" data-id="${c.id}">
      <div class="phone">${c.customer_name || c.phone}</div>
      <div class="preview">${c.last_message || 'No messages'}</div>
      <div class="meta">
        <span class="badge stage">${c.stage}</span>
        ${c.bot_paused ? '<span class="badge paused">Paused</span>' : ''}
        ${c.stage === 'handoff' ? '<span class="badge handoff">Handoff</span>' : ''}
      </div>
    </div>
  `).join('');

  list.querySelectorAll('.conv-item').forEach((item) => {
    item.addEventListener('click', () => openConversation(parseInt(item.dataset.id)));
  });
}

async function openConversation(id) {
  currentConversationId = id;
  const data = await api(`/conversations/${id}`);
  const { conversation, messages } = data;

  document.querySelectorAll('.conv-item').forEach((el) => {
    el.classList.toggle('active', parseInt(el.dataset.id) === id);
  });

  const chatView = document.getElementById('chat-view');
  chatView.innerHTML = `
    <div class="chat-header">
      <div>
        <strong>${conversation.customer_name || conversation.phone}</strong>
        <span class="badge stage">${conversation.stage}</span>
      </div>
      <button class="btn-secondary" id="toggle-pause">
        ${conversation.bot_paused ? 'Resume Bot' : 'Take Over'}
      </button>
    </div>
    <div class="chat-messages" id="chat-messages">
      ${messages.map((m) => `
        <div class="message ${m.direction}">
          ${escapeHtml(m.content)}
          <div class="time">${formatTime(m.created_at)}</div>
        </div>
      `).join('')}
    </div>
    <div class="chat-input">
      <input type="text" id="reply-input" placeholder="Type a reply..." ${conversation.bot_paused ? '' : 'disabled'}>
      <button class="btn-primary" id="send-reply" ${conversation.bot_paused ? '' : 'disabled'}>Send</button>
    </div>
  `;

  const msgs = document.getElementById('chat-messages');
  msgs.scrollTop = msgs.scrollHeight;

  document.getElementById('toggle-pause').addEventListener('click', async () => {
    await api(`/conversations/${id}/pause`, {
      method: 'POST',
      body: JSON.stringify({ paused: !conversation.bot_paused }),
    });
    openConversation(id);
    loadInbox();
  });

  const sendReply = async () => {
    const input = document.getElementById('reply-input');
    const text = input.value.trim();
    if (!text) return;
    await api(`/conversations/${id}/reply`, {
      method: 'POST',
      body: JSON.stringify({ message: text }),
    });
    input.value = '';
    openConversation(id);
  };

  document.getElementById('send-reply').addEventListener('click', sendReply);
  document.getElementById('reply-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') sendReply();
  });
}

async function loadLeads() {
  const leads = await api('/leads');
  const board = document.getElementById('leads-board');
  if (!leads.length) {
    board.innerHTML = '<p class="placeholder">No leads yet</p>';
    return;
  }
  board.innerHTML = leads.map((l) => `
    <div class="lead-card status-${l.status}">
      <h3>${l.customer_name || l.phone}</h3>
      <p><strong>Device:</strong> ${l.device_type || '—'}</p>
      <p><strong>Issue:</strong> ${l.issue_description || '—'}</p>
      <p><strong>Urgency:</strong> ${l.urgency || '—'}</p>
      <p><strong>Preferred:</strong> ${l.preferred_time || '—'}</p>
      <p><strong>Status:</strong> ${l.status}</p>
      <div class="actions">
        ${l.status === 'new' ? `<button class="btn-primary" onclick="updateLead(${l.id}, 'contacted')">Mark Contacted</button>` : ''}
        ${l.status !== 'closed' ? `<button class="btn-secondary" onclick="updateLead(${l.id}, 'closed')">Close</button>` : ''}
      </div>
    </div>
  `).join('');
}

window.updateLead = async (id, status) => {
  await api(`/leads/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
  loadLeads();
};

async function loadFaqs() {
  const faqs = await api('/faqs');
  const list = document.getElementById('faqs-list');
  list.innerHTML = faqs.map((f) => `
    <div class="faq-item ${f.active ? '' : 'inactive'}">
      <h4>${escapeHtml(f.question)}</h4>
      <p>${escapeHtml(f.answer)}</p>
      <small>Category: ${f.category}</small>
      <div class="faq-actions">
        <button class="btn-secondary" onclick="editFaq(${f.id})">Edit</button>
        <button class="btn-danger" onclick="deleteFaq(${f.id})">Delete</button>
      </div>
    </div>
  `).join('');
}

document.getElementById('add-faq-btn').addEventListener('click', () => {
  document.getElementById('faq-modal-title').textContent = 'Add FAQ';
  document.getElementById('faq-id').value = '';
  document.getElementById('faq-question').value = '';
  document.getElementById('faq-answer').value = '';
  document.getElementById('faq-category').value = 'general';
  document.getElementById('faq-modal').classList.remove('hidden');
});

window.editFaq = async (id) => {
  const faqs = await api('/faqs');
  const faq = faqs.find((f) => f.id === id);
  if (!faq) return;
  document.getElementById('faq-modal-title').textContent = 'Edit FAQ';
  document.getElementById('faq-id').value = id;
  document.getElementById('faq-question').value = faq.question;
  document.getElementById('faq-answer').value = faq.answer;
  document.getElementById('faq-category').value = faq.category;
  document.getElementById('faq-modal').classList.remove('hidden');
};

window.deleteFaq = async (id) => {
  if (!confirm('Delete this FAQ?')) return;
  await api(`/faqs/${id}`, { method: 'DELETE' });
  loadFaqs();
};

document.getElementById('faq-cancel').addEventListener('click', () => {
  document.getElementById('faq-modal').classList.add('hidden');
});

document.getElementById('faq-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('faq-id').value;
  const data = {
    question: document.getElementById('faq-question').value,
    answer: document.getElementById('faq-answer').value,
    category: document.getElementById('faq-category').value,
  };
  if (id) {
    await api(`/faqs/${id}`, { method: 'PATCH', body: JSON.stringify(data) });
  } else {
    await api('/faqs', { method: 'POST', body: JSON.stringify(data) });
  }
  document.getElementById('faq-modal').classList.add('hidden');
  loadFaqs();
});

async function loadSettings() {
  const cfg = await api('/config');
  const form = document.getElementById('settings-form');
  const fields = [
    { key: 'business_name', label: 'Business Name', type: 'text' },
    { key: 'greeting', label: 'Greeting Message', type: 'textarea' },
    { key: 'business_hours', label: 'Business Hours', type: 'text' },
    { key: 'service_area', label: 'Service Area', type: 'text' },
    { key: 'handoff_keywords', label: 'Handoff Keywords (comma-separated)', type: 'text' },
  ];

  form.innerHTML = fields.map((f) => `
    <label>
      <span>${f.label}</span>
      ${f.type === 'textarea'
        ? `<textarea name="${f.key}">${escapeHtml(cfg[f.key] || '')}</textarea>`
        : `<input type="text" name="${f.key}" value="${escapeHtml(cfg[f.key] || '')}">`
      }
    </label>
  `).join('') + '<button type="submit" class="btn-primary">Save Settings</button>';

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const updates = {};
    new FormData(form).forEach((val, key) => { updates[key] = val; });
    await api('/config', { method: 'PATCH', body: JSON.stringify(updates) });
    alert('Settings saved!');
  });
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function formatTime(iso) {
  return new Date(iso).toLocaleString();
}

// Check if already logged in
api('/conversations').then(() => showApp()).catch(() => showLogin());
