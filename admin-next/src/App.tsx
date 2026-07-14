import { FormEvent, ReactNode, useEffect, useMemo, useState } from "react";
import {
  NavLink,
  Navigate,
  Route,
  Routes,
  useNavigate,
} from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertCircle,
  AppWindow,
  BarChart3,
  BookOpen,
  Bot,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleUserRound,
  Clock3,
  ContactRound,
  FileText,
  Filter,
  Inbox,
  KanbanSquare,
  Laptop,
  LayoutDashboard,
  LoaderCircle,
  LogOut,
  Menu,
  MessageCircle,
  MoreHorizontal,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  PlugZap,
  Plus,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  TicketCheck,
  UsersRound,
  WandSparkles,
  Workflow,
  X,
} from "lucide-react";
import { api, formatPhone, patch, post, relativeTime, remove, Role, User } from "./api";
import StructuredSettingsPage from "./StructuredSettingsPage";
import OperationalAutomationsPage from "./OperationalAutomationsPage";
import OperationalReportsPage from "./OperationalReportsPage";
import OperationalEntities from "./OperationalEntities";
import ActionMenu from "./ActionMenu";

type Conversation = Record<string, any>;
type Entity = Record<string, any>;

const navGroups = [
  {
    label: "Customer support",
    items: [
      ["inbox", "Inbox", Inbox],
      ["contacts", "Contacts", ContactRound],
      ["tickets", "Tickets", TicketCheck],
    ],
  },
  {
    label: "Work management",
    items: [
      ["tasks", "Tasks", KanbanSquare],
      ["appointments", "Appointments", CalendarDays],
    ],
  },
  {
    label: "AI & content",
    items: [
      ["knowledge", "Knowledge Base", BookOpen],
      ["automations", "Automations", Workflow],
    ],
  },
  { label: "Analytics", items: [["reports", "Reports", BarChart3]] },
  {
    label: "Administration",
    items: [
      ["team", "Team", UsersRound],
      ["integrations", "Integrations", PlugZap],
      ["settings", "Settings", Settings],
      ["webchat", "Web channel", AppWindow],
    ],
  },
] as const;

const pageMeta: Record<string, [string, string]> = {
  inbox: ["Inbox", "Coordinate every customer conversation from one place."],
  contacts: ["Contacts", "A complete, searchable directory of your customers."],
  tickets: ["Tickets", "Track support requests from open to resolved."],
  tasks: ["Tasks", "Plan follow-ups and keep ownership clear."],
  appointments: [
    "Appointments",
    "Manage consultations, availability, and calendar sync.",
  ],
  knowledge: [
    "Knowledge Base",
    "Curate the trusted content used by your AI receptionist.",
  ],
  automations: [
    "Automations",
    "Build reliable workflows for repetitive customer operations.",
  ],
  reports: [
    "Reports",
    "Understand service quality, workload, and AI performance.",
  ],
  team: ["Team", "Manage workspace access and responsibilities."],
  integrations: [
    "Integrations",
    "Connect channels securely and monitor their health.",
  ],
  settings: [
    "Settings",
    "Configure the business rules shared across every channel.",
  ],
  webchat: [
    "Web channel",
    "Test the customer experience on your authenticated web channel.",
  ],
};

function Button({
  children,
  variant = "secondary",
  icon,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  icon?: ReactNode;
}) {
  return (
    <button className={`button ${variant}`} {...props}>
      {icon}
      {children}
    </button>
  );
}

function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: string;
}) {
  return (
    <span className={`badge ${tone}`}>
      <i />
      {children}
    </span>
  );
}

function EmptyState({
  icon: Icon = FileText,
  title,
  text,
  action,
}: {
  icon?: any;
  title: string;
  text: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon">
        <Icon />
      </span>
      <h3>{title}</h3>
      <p>{text}</p>
      {action}
    </div>
  );
}

function Loading() {
  return (
    <div className="loading">
      <LoaderCircle className="spin" /> Loading workspace…
    </div>
  );
}
function SkeletonRows() {
  return (
    <div className="skeleton-list" aria-label="Loading">
      <i />
      <i />
      <i />
      <i />
    </div>
  );
}
function notify(message: string, tone: "success" | "error" = "success") {
  window.dispatchEvent(
    new CustomEvent("app-toast", { detail: { message, tone } }),
  );
}
function ToastHost() {
  const [toast, setToast] = useState<{ message: string; tone: string } | null>(
    null,
  );
  useEffect(() => {
    const show = (event: Event) => {
      setToast((event as CustomEvent).detail);
      window.setTimeout(() => setToast(null), 3500);
    };
    window.addEventListener("app-toast", show);
    return () => window.removeEventListener("app-toast", show);
  }, []);
  return toast ? (
    <div className={`toast ${toast.tone}`} role="status">
      {toast.tone === "success" ? <Check /> : <AlertCircle />}
      {toast.message}
    </div>
  ) : null;
}

function Drawer({
  title,
  open,
  dirty,
  onClose,
  children,
}: {
  title: string;
  open: boolean;
  dirty?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const close = () => {
    if (!dirty || window.confirm("Discard your unsaved changes?")) onClose();
  };
  useEffect(() => {
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (open && dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [open, dirty]);
  if (!open) return null;
  return (
    <>
      <button
        className="drawer-backdrop"
        aria-label="Close drawer"
        onClick={close}
      />
      <aside
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <div>
            <span className="eyebrow">Create record</span>
            <h2>{title}</h2>
          </div>
          <button onClick={close} aria-label="Close">
            <X />
          </button>
        </header>
        {children}
      </aside>
    </>
  );
}

function Login({ onSuccess }: { onSuccess: (user: User) => void }) {
  const [email, setEmail] = useState("admin@bokastech.com");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const mutation = useMutation({
    mutationFn: () => post<{ user: User }>("/login", { email, password }),
    onSuccess: (data) => onSuccess(data.user),
    onError: (e: Error) => setError(e.message),
  });
  return (
    <main className="login-page">
      <section className="login-story">
        <div className="brand">
          <img className="brand-logo" src="/admin/bokas-tech-mark.svg" alt="Bokas Tech" />
          <strong>Bokas Tech</strong>
        </div>
        <div>
          <Badge tone="success">Operations workspace</Badge>
          <h1>
            Customer operations,
            <br />
            <em>beautifully coordinated.</em>
          </h1>
          <p>
            Bring conversations, appointments, support and AI workflows together
            in one calm workspace.
          </p>
        </div>
        <div className="login-stats">
          <div>
            <strong>One inbox</strong>
            <span>Across every channel</span>
          </div>
          <div>
            <strong>Always ready</strong>
            <span>AI and human support</span>
          </div>
        </div>
      </section>
      <section className="login-panel">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            mutation.mutate();
          }}
        >
          <span className="eyebrow">Welcome back</span>
          <h2>Sign in to Bokas Tech</h2>
          <p>Use your workspace credentials to continue.</p>
          <label>
            Email address
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              type="email"
              autoComplete="username"
              required
            />
          </label>
          <label>
            Password
            <input
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              type="password"
              autoComplete="current-password"
              required
            />
          </label>
          {error && (
            <div className="inline-error">
              <AlertCircle />
              {error}
            </div>
          )}
          <Button variant="primary" disabled={mutation.isPending}>
            {mutation.isPending ? (
              <LoaderCircle className="spin" />
            ) : (
              <ShieldCheck />
            )}{" "}
            Sign in securely
          </Button>
          <small>Protected workspace · Activity is audited</small>
        </form>
      </section>
    </main>
  );
}

function Shell({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const counts = useQuery({
    queryKey: ["nav-counts"],
    queryFn: async () => {
      const [c, t, k] = await Promise.all([
        api<Entity[]>("/conversations"),
        api<Entity[]>("/tasks"),
        api<Entity[]>("/tickets"),
      ]);
      return {
        inbox: c.filter((x) => x.unread_count > 0).length,
        tasks: t.filter((x) => !["done", "cancelled"].includes(x.status))
          .length,
        tickets: k.filter((x) => !["resolved", "closed"].includes(x.status))
          .length,
      };
    },
  });
  return (
    <div className={`app-shell ${collapsed ? "nav-collapsed" : ""}`}>
      <ToastHost />
      <aside className={`sidebar ${mobileOpen ? "mobile-open" : ""}`}>
        <div className="sidebar-brand">
          <img className="brand-logo" src="/admin/bokas-tech-mark.svg" alt="" />
          <div>
            <strong>Bokas Tech</strong>
            <small>Operations</small>
          </div>
          <button className="mobile-close" onClick={() => setMobileOpen(false)}>
            <X />
          </button>
        </div>
        <nav>
          {navGroups.map((group) => (
            <div className="nav-group" key={group.label}>
              <small>{group.label}</small>
              {group.items.map(([path, label, Icon]) => (
                <NavLink
                  key={path}
                  to={`/${path}`}
                  onClick={() => setMobileOpen(false)}
                >
                  <Icon />
                  <span>{label}</span>
                  {counts.data?.[path as "inbox" | "tasks" | "tickets"] ? (
                    <b className="nav-count">
                      {counts.data[path as "inbox" | "tasks" | "tickets"]}
                    </b>
                  ) : null}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-user">
          <span className="avatar">
            {user.display_name.slice(0, 2).toUpperCase()}
          </span>
          <div>
            <strong>{user.display_name}</strong>
            <small>
              {user.role} · {user.workspace_name}
            </small>
          </div>
          <button onClick={onLogout} title="Sign out">
            <LogOut />
          </button>
        </div>
      </aside>
      <button
        className="sidebar-backdrop"
        aria-label="Close navigation"
        onClick={() => setMobileOpen(false)}
      />
      <section className="workspace">
        <header className="topbar">
          <button className="mobile-menu" onClick={() => setMobileOpen(true)}>
            <Menu />
          </button>
          <button
            className="collapse-button"
            onClick={() => setCollapsed(!collapsed)}
          >
            {collapsed ? <ChevronRight /> : <ChevronLeft />}
          </button>
          <div className="topbar-status">
            <span>
              <i /> Systems operational
            </span>
            <button>
              <Search />
            </button>
            <button>
              <CircleUserRound />
            </button>
          </div>
        </header>
        <Routes>
          {Object.keys(pageMeta).map((path) => (
            <Route
              key={path}
              path={`/${path}`}
              element={<PageFrame page={path} user={user} />}
            />
          ))}
          <Route path="*" element={<Navigate to="/inbox" replace />} />
        </Routes>
      </section>
    </div>
  );
}

function PageFrame({ page, user }: { page: string; user: User }) {
  const [title, description] = pageMeta[page];
  const content: Record<string, ReactNode> = {
    inbox: <InboxPage user={user} />,
    contacts: <OperationalEntities kind="contact" user={user} />,
    tasks: <OperationalEntities kind="task" user={user} />,
    tickets: <OperationalEntities kind="ticket" user={user} />,
    appointments: <AppointmentsPage />,
    knowledge: <KnowledgePage user={user} />,
    automations: <OperationalAutomationsPage user={user} />,
    reports: <OperationalReportsPage />,
    team: <TeamPage />,
    integrations: <IntegrationsPage user={user} />,
    settings: <StructuredSettingsPage user={user} />,
    webchat: <WebChatPage />,
  };
  return (
    <main className={`page page-${page}`}>
      <header className="page-header">
        <div>
          <span className="eyebrow">Bokas Tech workspace</span>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
        {page === "inbox" && <Badge tone="success">Live operations</Badge>}
      </header>
      {content[page]}
    </main>
  );
}

function InboxPage({ user }: { user: User }) {
  const qc = useQueryClient();
  const [view, setView] = useState("all");
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<number>();
  const [noteMode, setNoteMode] = useState(false);
  const [message, setMessage] = useState("");
  const [panel, setPanel] = useState(true);
  useEffect(() => {
    const storedView = localStorage.getItem("bokas-inbox-view");
    const storedConversation = Number(
      sessionStorage.getItem("bokas-selected-conversation"),
    );
    if (storedView) setView(storedView);
    if (storedConversation) setSelected(storedConversation);
  }, []);
  useEffect(() => localStorage.setItem("bokas-inbox-view", view), [view]);
  useEffect(() => {
    if (selected)
      sessionStorage.setItem("bokas-selected-conversation", String(selected));
    else sessionStorage.removeItem("bokas-selected-conversation");
  }, [selected]);
  const [savedViews, setSavedViews] = useState<string[]>(() =>
    JSON.parse(localStorage.getItem("bokas-saved-views") || "[]"),
  );
  const params =
    view === "mine"
      ? "?assigned_to_me=1"
      : view === "unassigned"
        ? "?unassigned=1"
        : view === "ai" || view === "human"
          ? `?handling_mode=${view}`
          : "";
  const conversations = useQuery({
    queryKey: ["conversations", view],
    queryFn: () => api<Conversation[]>(`/conversations${params}`),
    refetchInterval: 20_000,
  });
  const detail = useQuery({
    queryKey: ["conversation", selected],
    queryFn: () => api<any>(`/conversations/${selected}`),
    enabled: !!selected,
  });
  const team = useQuery({
    queryKey: ["team"],
    queryFn: () => api<Entity[]>("/team"),
  });
  const selectedData = detail.data;
  const mutate = useMutation({
    mutationFn: ({ path, body }: any) => post(path, body),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["conversation", selected] }),
        qc.invalidateQueries({ queryKey: ["conversations"] }),
      ]);
    },
  });
  const send = () => {
    if (!message.trim() || !selected) return;
    mutate.mutate(
      {
        path: `/conversations/${selected}/reply`,
        body: { message, internal: noteMode },
      },
      {
        onSuccess: () => {
          setMessage("");
          setNoteMode(false);
        },
      },
    );
  };
  const counts = useMemo(
    () => ({
      all: conversations.data?.length || 0,
      mine:
        conversations.data?.filter((c) => c.assignee_id === user.id).length ||
        0,
      unassigned: conversations.data?.filter((c) => !c.assignee_id).length || 0,
    }),
    [conversations.data, user.id],
  );
  const filtered = (conversations.data || []).filter((c) =>
    `${c.customer_name || ""} ${c.phone || ""} ${c.last_message || ""}`
      .toLowerCase()
      .includes(q.toLowerCase()),
  );
  return (
    <section
      className={`inbox-grid ${selected ? "has-selection" : ""} ${panel ? "" : "panel-hidden"}`}
    >
      <aside className="conversation-pane">
        <div className="inbox-tools">
          <div className="search-field">
            <Search />
            <input
              placeholder="Search conversations"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <Button aria-label="Advanced filters" icon={<Filter />} />
        </div>
        <div className="view-tabs">
          {["all", "mine", "unassigned", "ai", "human"].map((v) => (
            <button
              key={v}
              className={view === v ? "active" : ""}
              onClick={() => setView(v)}
            >
              {v[0].toUpperCase() + v.slice(1)}{" "}
              {counts[v as keyof typeof counts] !== undefined && (
                <span>{counts[v as keyof typeof counts]}</span>
              )}
            </button>
          ))}
        </div>
        <div className="conversation-list">
          {conversations.isLoading ? (
            <Loading />
          ) : filtered.length ? (
            filtered.map((c) => (
              <button
                className={`conversation-row ${selected === c.id ? "active" : ""}`}
                key={c.id}
                onClick={() => setSelected(c.id)}
              >
                <span className="avatar">
                  {(c.customer_name || "C").slice(0, 2).toUpperCase()}
                </span>
                <div>
                  <div className="row-title">
                    <strong>{c.customer_name || "Incomplete contact"}</strong>
                    <time>
                      {relativeTime(c.last_message_at || c.updated_at)}
                    </time>
                  </div>
                  <p>{c.last_message || formatPhone(c.phone)}</p>
                  <footer>
                    <Badge tone={c.channel === "whatsapp" ? "success" : "info"}>
                      {c.channel}
                    </Badge>
                    <Badge tone={c.handling_mode === "ai" ? "info" : "warm"}>
                      {c.handling_mode || "ai"}
                    </Badge>
                    {c.unread_count > 0 && <b>{c.unread_count}</b>}
                  </footer>
                </div>
              </button>
            ))
          ) : (
            <EmptyState
              icon={Inbox}
              title="No conversations here"
              text="New customer messages matching this view will appear here."
            />
          )}
        </div>
      </aside>
      <section className="thread-pane">
        {!selectedData ? (
          <EmptyState
            icon={MessageCircle}
            title="Choose a conversation"
            text="Select a customer to read their history and respond."
          />
        ) : (
          <>
            <header className="thread-header">
              <button
                className="back-button"
                onClick={() => setSelected(undefined)}
              >
                <ChevronLeft />
              </button>
              <span className="avatar">
                {(selectedData.conversation.customer_name || "C")
                  .slice(0, 2)
                  .toUpperCase()}
              </span>
              <div>
                <h2>
                  {selectedData.conversation.customer_name ||
                    "Incomplete contact"}
                </h2>
                <p>
                  {selectedData.conversation.channel} ·{" "}
                  {formatPhone(selectedData.conversation.phone)} · Assigned to{" "}
                  {team.data?.find(
                    (x) => x.id === selectedData.conversation.assignee_id,
                  )?.display_name || "Unassigned"}
                </p>
              </div>
              <Badge
                tone={
                  selectedData.conversation.handling_mode === "ai"
                    ? "info"
                    : "warm"
                }
              >
                {selectedData.conversation.handling_mode || "ai"} handling
              </Badge>
              <div className="header-actions">
                {selectedData.conversation.handling_mode === "ai" ? (
                  <Button
                    variant="primary"
                    onClick={() =>
                      mutate.mutate({
                        path: `/conversations/${selected}/takeover`,
                      })
                    }
                  >
                    Take over
                  </Button>
                ) : (
                  <Button
                    onClick={() =>
                      mutate.mutate({
                        path: `/conversations/${selected}/return-ai`,
                      })
                    }
                  >
                    Return to AI
                  </Button>
                )}
                <Button
                  onClick={() =>
                    mutate.mutate({
                      path: `/conversations/${selected}/status`,
                      body: {
                        status:
                          selectedData.conversation.status === "closed"
                            ? "open"
                            : "closed",
                      },
                    })
                  }
                >
                  {selectedData.conversation.status === "closed"
                    ? "Reopen"
                    : "Resolve"}
                </Button>
                <ActionMenu
                  items={[
                    {
                      label: "Mark unread",
                      onSelect: () =>
                        mutate.mutate({
                          path: `/conversations/${selected}/mark-unread`,
                        }),
                    },
                    {
                      label: "Create linked task",
                      onSelect: () => notify("Open Tasks to create a linked task"),
                    },
                    {
                      label: "Create linked ticket",
                      onSelect: () => notify("Open Tickets to create a linked ticket"),
                    },
                    {
                      label:
                        selectedData.conversation.status === "closed"
                          ? "Reopen"
                          : "Close",
                      onSelect: () =>
                        mutate.mutate({
                          path: `/conversations/${selected}/status`,
                          body: {
                            status:
                              selectedData.conversation.status === "closed"
                                ? "open"
                                : "closed",
                          },
                        }),
                    },
                  ]}
                />
                <button
                  className="panel-toggle"
                  onClick={() => setPanel(!panel)}
                >
                  {panel ? <PanelRightClose /> : <PanelRightOpen />}
                </button>
              </div>
            </header>
            <div className="messages">
              {[
                ...(selectedData.messages || []),
                ...(selectedData.notes || []).map((n: any) => ({
                  ...n,
                  content: n.body,
                  internal: true,
                })),
              ]
                .sort(
                  (a, b) => +new Date(a.created_at) - +new Date(b.created_at),
                )
                .map((m: any) => (
                  <article
                    key={`${m.internal ? "n" : "m"}${m.id}`}
                    className={`message ${m.internal ? "note" : m.direction === "outbound" ? "outbound" : "inbound"} ${m.delivery_status === "failed" ? "failed" : ""}`}
                  >
                    {m.internal && <strong>Internal note</strong>}
                    <p>{m.content}</p>
                    <small>
                      {new Date(m.created_at).toLocaleString()}{" "}
                      {m.delivery_status && `· ${m.delivery_status}`}
                    </small>
                    {m.delivery_status === "failed" && (
                      <div className="delivery-error">
                        <AlertCircle />
                        <div>
                          <b>Message not delivered</b>
                          <span>
                            Check your WhatsApp connection or display-name
                            approval, then retry.
                          </span>
                          <div className="failure-actions">
                            <Button
                              variant="primary"
                              onClick={() =>
                                mutate.mutate({
                                  path: `/conversations/${selected}/reply`,
                                  body: { message: m.content },
                                })
                              }
                            >
                              Retry
                            </Button>
                            <Button onClick={() => setMessage(m.content)}>
                              Edit and resend
                            </Button>
                          </div>
                          <details>
                            <summary>Technical details</summary>
                            {m.error_message ||
                              "No provider details available."}
                          </details>
                        </div>
                      </div>
                    )}
                  </article>
                ))}
            </div>
            <footer className={`composer ${noteMode ? "note-mode" : ""}`}>
              <div className="composer-mode">
                {noteMode ? (
                  <>
                    <FileText /> Internal note — visible only to your team
                  </>
                ) : (
                  <>
                    <MessageCircle /> Reply to customer
                  </>
                )}
              </div>
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") send();
                }}
                placeholder={
                  noteMode
                    ? "Add context for your team…"
                    : "Write a helpful reply…"
                }
              />
              <div className="composer-actions">
                <Button
                  onClick={() => setNoteMode(!noteMode)}
                  icon={noteMode ? <X /> : <FileText />}
                >
                  {noteMode ? "Cancel note" : "Internal note"}
                </Button>
                <Button
                  icon={<Sparkles />}
                  onClick={async () => {
                    const result = await post<{ suggestion: string }>(
                      `/conversations/${selected}/suggest`,
                    );
                    setMessage(result.suggestion);
                  }}
                >
                  AI suggest
                </Button>
                <span>Ctrl/⌘ + Enter</span>
                <Button
                  variant="primary"
                  disabled={!message.trim() || mutate.isPending}
                  onClick={send}
                  icon={<Send />}
                >
                  {noteMode ? "Add note" : "Send"}
                </Button>
              </div>
            </footer>
          </>
        )}
      </section>
      {selectedData && (
        <aside className="contact-panel">
          <header>
            <div>
              <span className="avatar large">
                {(
                  selectedData.contact?.display_name ||
                  selectedData.conversation.customer_name ||
                  "C"
                )
                  .slice(0, 2)
                  .toUpperCase()}
              </span>
              <h3>
                {selectedData.contact?.display_name ||
                  selectedData.conversation.customer_name ||
                  "Incomplete contact"}
              </h3>
              <p>{selectedData.contact?.company || "No company added"}</p>
            </div>
          </header>
          <section>
            <h4>Contact details</h4>
            <dl>
              <dt>Phone</dt>
              <dd>
                {formatPhone(
                  selectedData.contact?.primary_phone ||
                    selectedData.conversation.phone,
                )}
              </dd>
              <dt>Email</dt>
              <dd>{selectedData.contact?.primary_email || "Not provided"}</dd>
              <dt>Last contacted</dt>
              <dd>{relativeTime(selectedData.contact?.last_contacted_at)}</dd>
              <dt>Owner</dt>
              <dd>
                {team.data?.find(
                  (x) => x.id === selectedData.conversation.assignee_id,
                )?.display_name || "Unassigned"}
              </dd>
            </dl>
          </section>
          <section>
            <h4>Quick actions</h4>
            <div className="quick-actions">
              <Button icon={<KanbanSquare />}>Task</Button>
              <Button icon={<TicketCheck />}>Ticket</Button>
              <Button icon={<CalendarDays />}>Appointment</Button>
            </div>
          </section>
          <section>
            <h4>Notes</h4>
            <p className="muted-copy">
              {selectedData.contact?.notes || "No contact notes yet."}
            </p>
          </section>
        </aside>
      )}
    </section>
  );
}

function DataPage({
  endpoint,
  icon,
  emptyTitle,
  emptyText,
  columns,
  createLabel,
  onCreate,
  render,
}: {
  endpoint: string;
  icon: any;
  emptyTitle: string;
  emptyText: string;
  columns: string[];
  createLabel?: string;
  onCreate?: () => void;
  render: (item: Entity) => ReactNode;
}) {
  const [search, setSearch] = useState("");
  const query = useQuery({
    queryKey: [endpoint],
    queryFn: () => api<Entity[]>(`/${endpoint}`),
  });
  const items = (query.data || []).filter((item) =>
    JSON.stringify(item).toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <section className="module-card">
      <div className="module-toolbar">
        <div className="search-field">
          <Search />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Search ${endpoint}`}
          />
        </div>
        <Button icon={<Filter />}>Filters</Button>
        {createLabel && (
          <Button variant="primary" icon={<Plus />} onClick={onCreate}>
            {createLabel}
          </Button>
        )}
      </div>
      {query.isLoading ? (
        <SkeletonRows />
      ) : items.length ? (
        <div className="data-table">
          <div className="table-head">
            {columns.map((c) => (
              <span key={c}>{c}</span>
            ))}
          </div>
          {items.map(render)}
        </div>
      ) : (
        <EmptyState
          icon={icon}
          title={emptyTitle}
          text={emptyText}
          action={
            createLabel && (
              <Button variant="primary" icon={<Plus />} onClick={onCreate}>
                {createLabel}
              </Button>
            )
          }
        />
      )}
    </section>
  );
}

function CreateForm({
  kind,
  onDone,
}: {
  kind: "contact" | "task" | "ticket" | "knowledge";
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const [data, setData] = useState<Record<string, string>>({
    priority: "normal",
    status: "open",
    category: "general",
  });
  const [dirty, setDirty] = useState(false);
  const endpoint =
    kind === "contact"
      ? "contacts"
      : kind === "task"
        ? "tasks"
        : kind === "ticket"
          ? "tickets"
          : "knowledge";
  const required =
    kind === "contact"
      ? "display_name"
      : kind === "task"
        ? "title"
        : kind === "ticket"
          ? "subject"
          : "title";
  const save = useMutation({
    mutationFn: () => post(`/${endpoint}`, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [endpoint] });
      qc.invalidateQueries({ queryKey: ["nav-counts"] });
      notify(`${kind[0].toUpperCase() + kind.slice(1)} created`);
      setDirty(false);
      onDone();
    },
    onError: (e: Error) => notify(e.message, "error"),
  });
  const field = (key: string, label: string, type = "text") => (
    <label>
      {label}
      <input
        type={type}
        value={data[key] || ""}
        onChange={(e) => {
          setDirty(true);
          setData({ ...data, [key]: e.target.value });
        }}
      />
    </label>
  );
  return (
    <form
      className="drawer-form"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
      data-dirty={dirty}
    >
      {field(
        required,
        kind === "ticket"
          ? "Subject"
          : kind === "task"
            ? "Task title"
            : kind === "knowledge"
              ? "Article title"
              : "Contact name",
      )}
      {kind === "contact" ? (
        <>
          {field("primary_phone", "Phone number", "tel")}
          {field("primary_email", "Email", "email")}
          {field("company", "Company")}
        </>
      ) : (
        <>
          <label>
            Description
            <textarea
              rows={5}
              value={data.description || data.body || ""}
              onChange={(e) => {
                setDirty(true);
                setData({
                  ...data,
                  [kind === "knowledge" ? "body" : "description"]:
                    e.target.value,
                });
              }}
            />
          </label>
          {kind !== "knowledge" && (
            <>
              <label>
                Priority
                <select
                  value={data.priority}
                  onChange={(e) =>
                    setData({ ...data, priority: e.target.value })
                  }
                >
                  <option>low</option>
                  <option>normal</option>
                  <option>high</option>
                  <option>urgent</option>
                </select>
              </label>
              {kind === "task" &&
                field("due_at", "Due date and time", "datetime-local")}
              {field("assignee_id", "Assignee ID", "number")}
              {field("contact_id", "Related contact ID", "number")}
            </>
          )}
          {kind === "knowledge" && field("category", "Category")}
        </>
      )}
      <footer>
        <Button type="button" onClick={onDone}>
          Cancel
        </Button>
        <Button
          variant="primary"
          disabled={!data[required]?.trim() || save.isPending}
        >
          {save.isPending ? <LoaderCircle className="spin" /> : "Save"}
        </Button>
      </footer>
    </form>
  );
}
function EntityPage({
  kind,
  user,
}: {
  kind: "contact" | "task" | "ticket";
  user?: User;
}) {
  const [open, setOpen] = useState(false);
  const config = {
    contact: {
      endpoint: "contacts",
      icon: ContactRound,
      title: "No contacts yet",
      text: "Contacts are created automatically from conversations, or you can add one manually.",
      label: "New contact",
      columns: [
        "Contact",
        "Channel",
        "Phone",
        "Last contact",
        "Owner",
        "Status",
      ],
    },
    task: {
      endpoint: "tasks",
      icon: KanbanSquare,
      title: "No tasks yet",
      text: "Create tasks to track customer follow-ups and internal work.",
      label: "New task",
      columns: [
        "Task",
        "Priority",
        "Status",
        "Assignee",
        "Due",
        "Related contact",
      ],
    },
    ticket: {
      endpoint: "tickets",
      icon: TicketCheck,
      title: "No tickets yet",
      text: "Escalated customer issues and support requests will appear here.",
      label: "New ticket",
      columns: [
        "Ticket",
        "Priority",
        "Status",
        "Assignee",
        "Customer",
        "Updated",
      ],
    },
  }[kind];
  const render = (x: Entity) =>
    kind === "contact" ? (
      <div className="table-row" key={x.id}>
        <span className="identity">
          <span className="avatar">
            {(x.display_name || "C").slice(0, 2).toUpperCase()}
          </span>
          <b>{x.display_name || "Incomplete contact"}</b>
        </span>
        <span>
          <Badge tone="success">{x.channel || "Customer"}</Badge>
        </span>
        <span>{formatPhone(x.primary_phone)}</span>
        <span>{relativeTime(x.last_contacted_at)}</span>
        <span>{x.owner_name || "Unassigned"}</span>
        <span>
          <Badge tone={x.display_name ? "success" : "warning"}>
            {x.display_name ? "Complete" : "Needs details"}
          </Badge>
        </span>
      </div>
    ) : (
      <div className="table-row" key={x.id}>
        <span>
          <b>{x.title || x.subject}</b>
          <small>{x.description}</small>
        </span>
        <span>
          <Badge
            tone={
              ["high", "urgent"].includes(x.priority) ? "danger" : "neutral"
            }
          >
            {x.priority}
          </Badge>
        </span>
        <span>
          <Badge
            tone={["done", "resolved"].includes(x.status) ? "success" : "warm"}
          >
            {x.status}
          </Badge>
        </span>
        <span>{x.assignee_name || "Unassigned"}</span>
        <span>
          {x.due_at
            ? new Date(x.due_at).toLocaleDateString()
            : x.contact_name || "—"}
        </span>
        <span>{relativeTime(x.updated_at)}</span>
      </div>
    );
  const canCreate = kind === "contact" || user?.role !== "viewer";
  return (
    <>
      <DataPage
        endpoint={config.endpoint}
        icon={config.icon}
        emptyTitle={config.title}
        emptyText={config.text}
        createLabel={canCreate ? config.label : undefined}
        onCreate={() => setOpen(true)}
        columns={config.columns}
        render={render}
      />
      <Drawer
        title={config.label}
        open={open}
        dirty={false}
        onClose={() => setOpen(false)}
      >
        <CreateForm kind={kind} onDone={() => setOpen(false)} />
      </Drawer>
    </>
  );
}
function ContactsPage() {
  return <EntityPage kind="contact" />;
}
function TasksPage({ user }: { user: User }) {
  return <EntityPage kind="task" user={user} />;
}
function TicketsPage() {
  return <EntityPage kind="ticket" />;
}

function AppointmentsPage() {
  const [view, setView] = useState("list");
  const query = useQuery({
    queryKey: ["appointments"],
    queryFn: () => api<Entity[]>("/appointments"),
  });
  return (
    <section className="module-card">
      <div className="module-toolbar">
        <div className="segmented">
          {["calendar", "week", "list"].map((v) => (
            <button
              key={v}
              className={view === v ? "active" : ""}
              onClick={() => setView(v)}
            >
              {v}
            </button>
          ))}
        </div>
        <Button variant="primary" icon={<Plus />}>
          New appointment
        </Button>
      </div>
      {query.isLoading ? (
        <Loading />
      ) : !query.data?.length ? (
        <EmptyState
          icon={CalendarDays}
          title="No appointments scheduled"
          text="Booked consultations will appear here with their calendar sync status."
        />
      ) : (
        <div className="appointment-list">
          {query.data.map((a) => (
            <article key={a.id}>
              <time>
                <b>
                  {new Date(a.starts_at).toLocaleDateString("en", {
                    day: "2-digit",
                  })}
                </b>
                <span>
                  {new Date(a.starts_at).toLocaleDateString("en", {
                    month: "short",
                  })}
                </span>
              </time>
              <div>
                <h3>{a.service_name || a.customer_name || "Consultation"}</h3>
                <p>
                  {new Date(a.starts_at).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}{" "}
                  · {a.timezone} · {a.customer_name || formatPhone(a.phone)}
                </p>
              </div>
              <Badge tone={a.google_event_id ? "success" : "warning"}>
                {a.google_event_id ? "Google synced" : "Not synced"}
              </Badge>
              <Button>Reschedule</Button>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function KnowledgePage({ user }: { user: User }) {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ["knowledge"] });
  return (
    <DataPage
      endpoint="knowledge"
      icon={BookOpen}
      emptyTitle="Build your knowledge base"
      emptyText="Published articles help the AI deliver accurate, consistent answers."
      createLabel={
        ["manager", "admin"].includes(user.role) ? "New article" : undefined
      }
      columns={[
        "Article",
        "Category",
        "State",
        "Last updated",
        "Usage",
        "Actions",
      ]}
      render={(a) => (
        <div className="table-row" key={a.id}>
          <span>
            <b>{a.title}</b>
            <small>{String(a.body || "").slice(0, 90)}</small>
          </span>
          <span>
            <Badge>{a.category || "General"}</Badge>
          </span>
          <span>
            <Badge tone={a.active ? "success" : "neutral"}>
              {a.active ? "Published" : "Draft"}
            </Badge>
          </span>
          <span>{relativeTime(a.updated_at)}</span>
          <span>{a.usage_count || 0} answers</span>
          <span>
            <ActionMenu items={[
              { label: a.active ? "Unpublish" : "Publish", onSelect: () => patch(`/knowledge/${a.id}`, { active: !a.active }).then(refresh) },
              { label: "Duplicate", onSelect: () => post("/knowledge", { title: `Copy of ${a.title}`, body: a.body, category: a.category }).then(refresh) },
              { label: "View usage", onSelect: () => notify(`${a.usage_count || 0} AI answers used this article`) },
              { label: "Delete", destructive: true, onSelect: () => { if (window.confirm(`Delete “${a.title}”? This cannot be undone.`)) remove(`/knowledge/${a.id}`).then(refresh); } },
            ]} />
          </span>
        </div>
      )}
    />
  );
}

function AutomationsPage() {
  const query = useQuery({
    queryKey: ["automations"],
    queryFn: () => api<Entity[]>("/automations"),
  });
  const templates = [
    [
      "After-hours reply",
      "Message received",
      "Send a helpful after-hours response",
    ],
    [
      "Human handoff",
      "Customer requests a person",
      "Assign to the support team",
    ],
    [
      "Booking follow-up",
      "Appointment booked",
      "Confirm and create a preparation task",
    ],
  ];
  return (
    <>
      <section className="automation-hero">
        <div>
          <Badge tone="info">Workflow studio</Badge>
          <h2>Let the routine work run itself.</h2>
          <p>
            Connect triggers, conditions, and actions with guardrails and a
            complete run history.
          </p>
        </div>
        <Button variant="primary" icon={<Plus />}>
          Create automation
        </Button>
      </section>
      <div className="template-grid">
        {templates.map(([title, trigger, action]) => (
          <article key={title}>
            <Workflow />
            <h3>{title}</h3>
            <div>
              <span>{trigger}</span>
              <ChevronRight />
              <span>{action}</span>
            </div>
            <Button>Use template</Button>
          </article>
        ))}
      </div>
      <section className="module-card">
        <div className="section-title">
          <div>
            <h2>Your automations</h2>
            <p>Monitor active workflows and recent runs.</p>
          </div>
        </div>
        {query.isLoading ? (
          <Loading />
        ) : !query.data?.length ? (
          <EmptyState
            icon={Workflow}
            title="No automations running"
            text="Start from a template or build your first workflow from scratch."
          />
        ) : (
          query.data.map((a) => (
            <article className="automation-row" key={a.id}>
              <span className="automation-icon">
                <Workflow />
              </span>
              <div>
                <h3>{a.name}</h3>
                <p>
                  {a.trigger_type} →{" "}
                  {Array.isArray(a.actions) ? a.actions.length : 0} actions
                </p>
              </div>
              <Badge tone={a.active ? "success" : "neutral"}>
                {a.active ? "Active" : "Off"}
              </Badge>
              <Button>View runs</Button>
            </article>
          ))
        )}
      </section>
    </>
  );
}

function ReportsPage() {
  const query = useQuery({
    queryKey: ["reports"],
    queryFn: () => api<Entity>("/reports/summary"),
  });
  const metrics = query.data
    ? Object.entries(query.data).filter(([, v]) => typeof v === "number")
    : [];
  return (
    <>
      <div className="report-controls">
        <div>
          <Button icon={<CalendarDays />}>Last 30 days</Button>
          <span>Compared with previous period</span>
        </div>
        <Button icon={<FileText />}>Export CSV</Button>
      </div>
      {query.isLoading ? (
        <Loading />
      ) : (
        <div className="metrics-grid">
          {metrics.map(([key, value], i) => (
            <article key={key}>
              <span className={`metric-icon tone-${i % 4}`}>
                {i % 3 === 0 ? (
                  <MessageCircle />
                ) : i % 3 === 1 ? (
                  <Clock3 />
                ) : (
                  <Activity />
                )}
              </span>
              <p>{key.replaceAll("_", " ")}</p>
              <strong>{String(value)}</strong>
              <small>
                <Check /> Live workspace data
              </small>
            </article>
          ))}
        </div>
      )}
      <section className="module-card chart-placeholder">
        <div className="section-title">
          <div>
            <h2>Conversation volume</h2>
            <p>Daily customer activity across every channel.</p>
          </div>
        </div>
        <div className="bars">
          {[40, 62, 48, 78, 55, 86, 70, 92, 65, 76, 88, 60].map((h, i) => (
            <i key={i} style={{ height: `${h}%` }} />
          ))}
        </div>
      </section>
    </>
  );
}

function TeamPage() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ["team"] });
  return (
    <DataPage
      endpoint="team"
      icon={UsersRound}
      emptyTitle="Invite your team"
      emptyText="Add colleagues and give them the right workspace role."
      createLabel="Invite member"
      columns={["Member", "Role", "Status", "Email", "Joined", "Actions"]}
      render={(m) => (
        <div className="table-row" key={m.id}>
          <span className="identity">
            <span className="avatar">
              {(m.display_name || "U").slice(0, 2).toUpperCase()}
            </span>
            <b>{m.display_name}</b>
          </span>
          <span>
            <Badge tone="warm">{m.role}</Badge>
          </span>
          <span>
            <Badge tone={m.active ? "success" : "neutral"}>
              {m.active ? "Active" : "Inactive"}
            </Badge>
          </span>
          <span>{m.email}</span>
          <span>{relativeTime(m.created_at)}</span>
          <span>
            <ActionMenu items={[
              { label: "Make agent", onSelect: () => patch(`/team/${m.id}`, { role: "agent" }).then(refresh) },
              { label: "Make manager", onSelect: () => patch(`/team/${m.id}`, { role: "manager" }).then(refresh) },
              { label: m.active ? "Deactivate" : "Reactivate", destructive: !!m.active, onSelect: () => { if (!m.active || window.confirm(`Deactivate ${m.display_name}?`)) patch(`/team/${m.id}`, { active: !m.active }).then(refresh); } },
            ]} />
          </span>
        </div>
      )}
    />
  );
}

function IntegrationsPage({ user }: { user: User }) {
  const qc = useQueryClient();
  const status = useQuery({
    queryKey: ["integration-status"],
    queryFn: () => api<any>("/status"),
  });
  const wa = useQuery({
    queryKey: ["whatsapp"],
    queryFn: () => api<any>("/whatsapp"),
  });
  const [token, setToken] = useState("");
  const [phone, setPhone] = useState("");
  const [verify, setVerify] = useState("");
  const save = useMutation({
    mutationFn: () =>
      post("/whatsapp/cloud", {
        token: token || undefined,
        phoneNumberId: phone || undefined,
        verifyToken: verify || undefined,
      }),
    onSuccess: () => {
      setToken("");
      setVerify("");
      qc.invalidateQueries({ queryKey: ["whatsapp"] });
    },
  });
  const canManage = ["manager", "admin"].includes(user.role);
  return (
    <div className="integration-grid">
      <IntegrationCard
        icon={MessageCircle}
        title="WhatsApp Cloud API"
        subtitle="Meta's official business messaging platform"
        connected={!!wa.data?.cloud?.configured}
      >
        <div className="health-list">
          <Health ok={!!wa.data?.cloud?.hasToken} label="Access token saved" />
          <Health
            ok={!!wa.data?.cloud?.phoneNumberId}
            label="Phone number connected"
          />
          <Health
            ok={!!wa.data?.cloud?.configured}
            label="Configuration complete"
          />
        </div>
        {canManage && (
          <div className="secure-form">
            <label>
              Replace access token
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder={
                  wa.data?.cloud?.hasToken ? "••••••••••••••••" : "Enter token"
                }
                autoComplete="new-password"
              />
            </label>
            <label>
              Phone number ID
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder={
                  wa.data?.cloud?.phoneNumberId || "Enter phone number ID"
                }
              />
            </label>
            <label>
              Replace verify token
              <input
                type="password"
                value={verify}
                onChange={(e) => setVerify(e.target.value)}
                placeholder="••••••••••••••••"
                autoComplete="new-password"
              />
            </label>
            <div className="form-actions">
              <Button
                onClick={() => save.mutate()}
                variant="primary"
                disabled={save.isPending}
              >
                Save securely
              </Button>
              <Button>Test connection</Button>
            </div>
            <p>
              <ShieldCheck /> Stored values are never returned to this browser.
            </p>
          </div>
        )}
      </IntegrationCard>
      <IntegrationCard
        icon={Laptop}
        title="WhatsApp Web"
        subtitle="Personal-device connection through Baileys"
        connected={!!wa.data?.connected}
      >
        <div className="health-list">
          <Health
            ok={!!wa.data?.connected}
            label={
              wa.data?.connected ? "Device connected" : "Waiting for connection"
            }
          />
          <Health
            ok={!!wa.data?.phone}
            label={
              wa.data?.phone ? formatPhone(wa.data.phone) : "No linked number"
            }
          />
        </div>
        {canManage && (
          <div className="form-actions">
            <Button
              variant="primary"
              onClick={() =>
                post("/whatsapp/connect").then(() =>
                  qc.invalidateQueries({ queryKey: ["whatsapp"] }),
                )
              }
            >
              Connect / refresh QR
            </Button>
            <Button
              variant="danger"
              onClick={() =>
                post("/whatsapp/logout").then(() =>
                  qc.invalidateQueries({ queryKey: ["whatsapp"] }),
                )
              }
            >
              Disconnect
            </Button>
          </div>
        )}
      </IntegrationCard>
      <IntegrationCard
        icon={CalendarDays}
        title="Google Workspace"
        subtitle="Calendar scheduling and email operations"
        connected={!!status.data?.google?.connected}
      >
        <div className="health-list">
          <Health
            ok={!!status.data?.google?.connected}
            label={status.data?.google?.email || "Google account not connected"}
          />
          <Health
            ok={!!status.data?.google?.connected}
            label="Calendar synchronization"
          />
        </div>
        {canManage && (
          <div className="form-actions">
            <Button
              variant="primary"
              onClick={async () => {
                const data = await api<{ url: string }>("/google/connect");
                location.href = data.url;
              }}
            >
              Connect Google
            </Button>
            <Button>Test connection</Button>
          </div>
        )}
      </IntegrationCard>
    </div>
  );
}
function Health({ ok, label }: { ok: boolean; label: string }) {
  return (
    <div>
      <span className={ok ? "ok" : "pending"}>
        {ok ? <Check /> : <Clock3 />}
      </span>
      <p>{label}</p>
      <Badge tone={ok ? "success" : "warning"}>
        {ok ? "Ready" : "Needs attention"}
      </Badge>
    </div>
  );
}
function IntegrationCard({
  icon: Icon,
  title,
  subtitle,
  connected,
  children,
}: {
  icon: any;
  title: string;
  subtitle: string;
  connected: boolean;
  children: ReactNode;
}) {
  return (
    <article className="integration-card">
      <header>
        <span className="integration-icon">
          <Icon />
        </span>
        <div>
          <h2>{title}</h2>
          <p>{subtitle}</p>
        </div>
        <Badge tone={connected ? "success" : "warning"}>
          {connected ? "Connected" : "Not configured"}
        </Badge>
      </header>
      {children}
    </article>
  );
}

function SettingsPage({ user }: { user: User }) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["config"],
    queryFn: () => api<Record<string, string>>("/config"),
  });
  const [values, setValues] = useState<Record<string, string>>({});
  const [tab, setTab] = useState("General");
  useEffect(() => {
    if (query.data) setValues(query.data);
  }, [query.data]);
  const save = useMutation({
    mutationFn: () => patch("/config", values),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["config"] }),
  });
  const tabs = [
    "General",
    "AI receptionist",
    "Business hours",
    "Handoff",
    "Notifications",
    "Privacy & security",
  ];
  const fields: Record<string, [string, string, string][]> = {
    General: [
      ["business_name", "Business name", "Bokas Tech"],
      ["service_area", "Service area", "Botswana and remote clients"],
      ["timezone", "Timezone", "Africa/Gaborone"],
    ],
    "AI receptionist": [
      ["ai_receptionist_name", "Receptionist name", "Bokas Tech AI"],
      ["greeting", "Customer greeting", "Welcome message"],
    ],
    "Business hours": [
      ["business_hours", "Weekly schedule", "Mon-Fri 8AM-5PM"],
    ],
    Handoff: [["handoff_keywords", "Handoff keywords", "human, agent, person"]],
    Notifications: [
      ["owner_notification_enabled", "Owner notifications", "true"],
    ],
    "Privacy & security": [],
  };
  return (
    <section className="settings-layout">
      <nav>
        {tabs.map((t) => (
          <button
            key={t}
            className={tab === t ? "active" : ""}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </nav>
      <div className="settings-card">
        <header>
          <h2>{tab}</h2>
          <p>Manage {tab.toLowerCase()} preferences for the workspace.</p>
        </header>
        {tab === "Privacy & security" ? (
          <div className="security-list">
            <Health ok label="Secure HTTP-only sessions" />
            <Health ok label="Role-based access controls" />
            <Health ok label="Sensitive activity audit trail" />
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate();
            }}
          >
            {fields[tab].map(([key, label, placeholder]) => (
              <label key={key}>
                {label}
                {key === "greeting" ? (
                  <textarea
                    rows={5}
                    value={values[key] || ""}
                    onChange={(e) =>
                      setValues({ ...values, [key]: e.target.value })
                    }
                    placeholder={placeholder}
                  />
                ) : (
                  <input
                    value={values[key] || ""}
                    onChange={(e) =>
                      setValues({ ...values, [key]: e.target.value })
                    }
                    placeholder={placeholder}
                  />
                )}
              </label>
            ))}
            {["manager", "admin"].includes(user.role) && (
              <Button variant="primary" disabled={save.isPending}>
                Save changes
              </Button>
            )}
          </form>
        )}
      </div>
    </section>
  );
}

function WebChatPage() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["webchat"],
    queryFn: () => api<any>("/web-chat"),
  });
  const [message, setMessage] = useState("");
  const send = useMutation({
    mutationFn: () => post("/web-chat", { message }),
    onSuccess: () => {
      setMessage("");
      qc.invalidateQueries({ queryKey: ["webchat"] });
    },
  });
  return (
    <section className="webchat-card">
      <header>
        <span className="integration-icon">
          <AppWindow />
        </span>
        <div>
          <h2>Customer experience preview</h2>
          <p>
            Messages use the authenticated platform channel and your live AI
            configuration.
          </p>
        </div>
        <Badge tone="success">Test environment</Badge>
      </header>
      <div className="messages preview">
        {query.data?.messages?.map((m: any) => (
          <article className={`message ${m.direction}`} key={m.id}>
            <p>{m.content}</p>
            <small>{relativeTime(m.created_at)}</small>
          </article>
        )) || (
          <EmptyState
            icon={MessageCircle}
            title="Start a test conversation"
            text="Send a message below to preview the customer experience."
          />
        )}
      </div>
      <footer className="composer">
        <textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Type a customer message…"
        />
        <div className="composer-actions">
          <Button
            onClick={() =>
              post("/web-chat", { reset: true }).then(() =>
                qc.invalidateQueries({ queryKey: ["webchat"] }),
              )
            }
          >
            Reset
          </Button>
          <Button
            variant="primary"
            icon={<Send />}
            onClick={() => send.mutate()}
            disabled={!message.trim()}
          >
            Send test message
          </Button>
        </div>
      </footer>
    </section>
  );
}

export default function App() {
  const [user, setUser] = useState<User | null>();
  const navigate = useNavigate();
  useEffect(() => {
    api<{ user: User }>("/me")
      .then((x) => setUser(x.user))
      .catch(() => setUser(null));
  }, []);
  if (user === undefined) return <Loading />;
  if (!user) return <Login onSuccess={setUser} />;
  return (
    <Shell
      user={user}
      onLogout={() =>
        post("/logout").finally(() => {
          setUser(null);
          navigate("/inbox");
        })
      }
    />
  );
}
