import { FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ContactRound,
  KanbanSquare,
  LoaderCircle,
  Plus,
  Search,
  TicketCheck,
  X,
} from "lucide-react";
import ActionMenu from "./ActionMenu";
import { api, formatPhone, patch, post, relativeTime, User } from "./api";

type Kind = "contact" | "task" | "ticket";
type Row = Record<string, any>;
const dispatch = (message: string, tone = "success") =>
  window.dispatchEvent(
    new CustomEvent("app-toast", { detail: { message, tone } }),
  );

export default function OperationalEntities({
  kind,
  user,
}: {
  kind: Kind;
  user: User;
}) {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Row | null>(null);
  const endpoint =
    kind === "contact" ? "contacts" : kind === "task" ? "tasks" : "tickets";
  const list = useQuery({
    queryKey: [endpoint],
    queryFn: () => api<Row[]>(`/${endpoint}`),
  });
  const team = useQuery({
    queryKey: ["team"],
    queryFn: () => api<Row[]>("/team"),
  });
  const contacts = useQuery({
    queryKey: ["contacts"],
    queryFn: () => api<Row[]>("/contacts"),
    enabled: kind !== "contact",
  });
  const items = (list.data || []).filter((x) =>
    JSON.stringify(x).toLowerCase().includes(search.toLowerCase()),
  );
  const canEdit = user.role !== "viewer";
  const done = () => {
    setOpen(false);
    setSelected(null);
    qc.invalidateQueries({ queryKey: [endpoint] });
    qc.invalidateQueries({ queryKey: ["nav-counts"] });
  };
  const update = async (row: Row, body: Row) => {
    await patch(`/${endpoint}/${row.id}`, body);
    dispatch(`${kind} updated`);
    done();
  };
  const menu = (row: Row) => [
    { label: "View details", onSelect: () => setSelected(row) },
    {
      label: "Edit",
      onSelect: () => {
        setSelected(row);
        setOpen(true);
      },
      disabled: !canEdit,
    },
    ...(kind === "contact"
      ? [
          {
            label: "Start conversation",
            onSelect: () => dispatch("Open Inbox to start a conversation"),
          },
          {
            label: "Create task",
            onSelect: () => dispatch("Create a task and select this contact"),
          },
        ]
      : [
          {
            label: kind === "task" ? "Mark complete" : "Resolve",
            onSelect: () =>
              update(row, { status: kind === "task" ? "done" : "resolved" }),
            disabled: !canEdit,
          },
          {
            label: "Duplicate",
            onSelect: () => {
              setSelected({
                ...row,
                id: undefined,
                [kind === "task" ? "title" : "subject"]:
                  `Copy of ${row.title || row.subject}`,
              });
              setOpen(true);
            },
            disabled: !canEdit,
          },
        ]),
  ];
  const title =
    kind === "contact" ? "Contacts" : kind === "task" ? "Tasks" : "Tickets";
  const Icon =
    kind === "contact"
      ? ContactRound
      : kind === "task"
        ? KanbanSquare
        : TicketCheck;
  return (
    <>
      <section className="module-card entity-module">
        <div className="module-toolbar">
          <div className="search-field">
            <Search />
            <input
              placeholder={`Search ${title.toLowerCase()}`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {canEdit && (
            <button
              className="button primary"
              onClick={() => {
                setSelected(null);
                setOpen(true);
              }}
            >
              <Plus />
              New {kind}
            </button>
          )}
        </div>
        {list.isLoading ? (
          <div className="skeleton-list">
            <i />
            <i />
            <i />
          </div>
        ) : !items.length ? (
          <div className="empty-state">
            <span className="empty-icon">
              <Icon />
            </span>
            <h3>No {title.toLowerCase()} yet</h3>
            <p>
              {kind === "contact"
                ? "Contacts are created from conversations or can be added manually."
                : `Create ${title.toLowerCase()} to keep customer work moving.`}
            </p>
          </div>
        ) : (
          <div className="data-table">
            <div className="table-head">
              <span>{kind === "contact" ? "Contact" : title.slice(0, -1)}</span>
              <span>{kind === "contact" ? "Phone" : "Priority"}</span>
              <span>Status</span>
              <span>{kind === "contact" ? "Last contact" : "Assignee"}</span>
              <span>{kind === "contact" ? "Company" : "Related contact"}</span>
              <span>Actions</span>
            </div>
            {items.map((row) => (
              <div
                className="table-row clickable"
                key={row.id}
                tabIndex={0}
                onClick={() => setSelected(row)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") setSelected(row);
                }}
              >
                <span>
                  <b>
                    {row.display_name ||
                      row.title ||
                      row.subject ||
                      "Incomplete contact"}
                  </b>
                  <small>{row.primary_email || row.description}</small>
                </span>
                <span>
                  {kind === "contact" ? (
                    formatPhone(row.primary_phone)
                  ) : (
                    <span className="badge">
                      <i />
                      {row.priority || "normal"}
                    </span>
                  )}
                </span>
                <span>
                  <span
                    className={`badge ${["done", "resolved"].includes(row.status) ? "success" : kind === "contact" ? "success" : "warm"}`}
                  >
                    <i />
                    {kind === "contact"
                      ? row.display_name
                        ? "Complete"
                        : "Needs details"
                      : row.status || "open"}
                  </span>
                </span>
                <span>
                  {kind === "contact"
                    ? relativeTime(row.last_contacted_at)
                    : team.data?.find((x) => x.id === row.assignee_id)
                        ?.display_name || "Unassigned"}
                </span>
                <span>
                  {kind === "contact"
                    ? row.company || "—"
                    : contacts.data?.find((x) => x.id === row.contact_id)
                        ?.display_name || "—"}
                </span>
                <span>
                  <ActionMenu items={menu(row)} />
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
      {(open || selected) && (
        <>
          <button
            className="drawer-backdrop"
            aria-label="Close"
            onClick={() => {
              setOpen(false);
              setSelected(null);
            }}
          />
          <aside className="drawer">
            <header>
              <div>
                <span className="eyebrow">
                  {open ? (selected?.id ? "Edit" : "Create") : "Record details"}
                </span>
                <h2>
                  {selected?.display_name ||
                    selected?.title ||
                    selected?.subject ||
                    `New ${kind}`}
                </h2>
              </div>
              <button
                onClick={() => {
                  setOpen(false);
                  setSelected(null);
                }}
              >
                <X />
              </button>
            </header>
            {open ? (
              <EntityForm
                kind={kind}
                initial={selected}
                team={team.data || []}
                contacts={contacts.data || []}
                onDone={done}
              />
            ) : (
              <Detail
                kind={kind}
                row={selected!}
                team={team.data || []}
                contacts={contacts.data || []}
                onEdit={() => setOpen(true)}
              />
            )}
          </aside>
        </>
      )}
    </>
  );
}

function EntityForm({
  kind,
  initial,
  team,
  contacts,
  onDone,
}: {
  kind: Kind;
  initial: Row | null;
  team: Row[];
  contacts: Row[];
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const [data, setData] = useState<Row>({
    priority: "normal",
    status: "open",
    ...(initial || {}),
  });
  const endpoint =
    kind === "contact" ? "contacts" : kind === "task" ? "tasks" : "tickets";
  const key =
    kind === "contact" ? "display_name" : kind === "task" ? "title" : "subject";
  const save = useMutation({
    mutationFn: () =>
      data.id
        ? patch(`/${endpoint}/${data.id}`, data)
        : post(`/${endpoint}`, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [endpoint] });
      dispatch(`${kind} saved`);
      onDone();
    },
    onError: (e: Error) => dispatch(e.message, "error"),
  });
  const set = (key: string, value: any) =>
    setData({ ...data, [key]: value || undefined });
  return (
    <form
      className="drawer-form"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <label>
        {kind === "contact"
          ? "Contact name"
          : kind === "task"
            ? "Task title"
            : "Ticket subject"}
        <input
          value={data[key] || ""}
          onChange={(e) => set(key, e.target.value)}
          required
        />
      </label>
      {kind === "contact" ? (
        <>
          <label>
            Phone
            <input
              type="tel"
              value={data.primary_phone || ""}
              onChange={(e) => set("primary_phone", e.target.value)}
            />
          </label>
          <label>
            Email
            <input
              type="email"
              value={data.primary_email || ""}
              onChange={(e) => set("primary_email", e.target.value)}
            />
          </label>
          <label>
            Company
            <input
              value={data.company || ""}
              onChange={(e) => set("company", e.target.value)}
            />
          </label>
          <label>
            Notes
            <textarea
              rows={5}
              value={data.notes || ""}
              onChange={(e) => set("notes", e.target.value)}
            />
          </label>
        </>
      ) : (
        <>
          <label>
            Description
            <textarea
              rows={4}
              value={data.description || ""}
              onChange={(e) => set("description", e.target.value)}
            />
          </label>
          <label>
            Related contact
            <select
              value={data.contact_id || ""}
              onChange={(e) => set("contact_id", Number(e.target.value))}
            >
              <option value="">No related contact</option>
              {contacts.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.display_name || "Incomplete contact"} ·{" "}
                  {formatPhone(x.primary_phone)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Assignee
            <select
              value={data.assignee_id || ""}
              onChange={(e) => set("assignee_id", Number(e.target.value))}
            >
              <option value="">Unassigned</option>
              {team
                .filter((x) => x.active !== false)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.display_name} · {x.role}
                  </option>
                ))}
            </select>
          </label>
          <div className="form-columns">
            <label>
              Priority
              <select
                value={data.priority}
                onChange={(e) => set("priority", e.target.value)}
              >
                <option>low</option>
                <option>normal</option>
                <option>high</option>
                <option>urgent</option>
              </select>
            </label>
            <label>
              Status
              <select
                value={data.status}
                onChange={(e) => set("status", e.target.value)}
              >
                {(kind === "task"
                  ? ["open", "in_progress", "done", "cancelled"]
                  : ["open", "pending", "resolved", "closed"]
                ).map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
          </div>
          {kind === "task" && (
            <>
              <label>
                Due date and time
                <input
                  type="datetime-local"
                  value={data.due_at?.slice?.(0, 16) || ""}
                  onChange={(e) => set("due_at", e.target.value)}
                />
              </label>
              <label>
                Reminder
                <select
                  value={data.reminder || ""}
                  onChange={(e) => set("reminder", e.target.value)}
                >
                  <option value="">No reminder</option>
                  <option value="15m">15 minutes before</option>
                  <option value="1h">1 hour before</option>
                  <option value="1d">1 day before</option>
                </select>
              </label>
            </>
          )}
          {kind === "ticket" && (
            <>
              <label>
                Category
                <select
                  value={data.category || "support"}
                  onChange={(e) => set("category", e.target.value)}
                >
                  <option>support</option>
                  <option>billing</option>
                  <option>technical</option>
                  <option>sales</option>
                </select>
              </label>
              <label>
                Source channel
                <select
                  value={data.source_channel || "whatsapp"}
                  onChange={(e) => set("source_channel", e.target.value)}
                >
                  <option>whatsapp</option>
                  <option>email</option>
                  <option>platform</option>
                </select>
              </label>
            </>
          )}
        </>
      )}
      <footer>
        <button type="button" className="button" onClick={onDone}>
          Cancel
        </button>
        <button
          className="button primary"
          disabled={!String(data[key] || "").trim() || save.isPending}
        >
          {save.isPending ? <LoaderCircle className="spin" /> : "Save"}
        </button>
      </footer>
    </form>
  );
}

function Detail({
  kind,
  row,
  team,
  contacts,
  onEdit,
}: {
  kind: Kind;
  row: Row;
  team: Row[];
  contacts: Row[];
  onEdit: () => void;
}) {
  return (
    <div className="detail-drawer">
      <dl>
        {Object.entries(
          kind === "contact"
            ? {
                Phone: formatPhone(row.primary_phone),
                Email: row.primary_email || "Not provided",
                Company: row.company || "Not provided",
                "Last contacted": relativeTime(row.last_contacted_at),
                Notes: row.notes || "No notes",
              }
            : {
                Status: row.status || "open",
                Priority: row.priority || "normal",
                Assignee:
                  team.find((x) => x.id === row.assignee_id)?.display_name ||
                  "Unassigned",
                "Related contact":
                  contacts.find((x) => x.id === row.contact_id)?.display_name ||
                  "None",
                Description: row.description || "No description",
              },
        ).map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <button className="button primary" onClick={onEdit}>
        Edit {kind}
      </button>
    </div>
  );
}
