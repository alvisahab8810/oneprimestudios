import { useState, useEffect, useCallback } from "react";
import axios from "axios";
import Sidebar from "@/components/admin-panel/Sidebar";
import Link from "next/link";
import { FaHistory, FaBoxOpen, FaPlusCircle, FaEdit, FaTrashAlt, FaToggleOn, FaUser, FaTimes } from "react-icons/fa";

const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2,"0")} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}
function fmtTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  let h = d.getHours(), m = d.getMinutes(), ampm = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${String(h).padStart(2,"0")}:${String(m).padStart(2,"0")} ${ampm}`;
}

const ACTION_META = {
  order_status_updated: { label: "Order Status Updated", color: "#3b82f6", bg: "#eff6ff", icon: "📦" },
  partner_approved:     { label: "Partner Approved",     color: "#16a34a", bg: "#f0fdf4", icon: "✅" },
  partner_revoked:      { label: "Partner Revoked",      color: "#dc2626", bg: "#fef2f2", icon: "🚫" },
  product_added:        { label: "Product Added",        color: "#7c3aed", bg: "#f5f3ff", icon: "➕" },
  product_updated:      { label: "Product Updated",      color: "#d97706", bg: "#fffbeb", icon: "✏️" },
  product_deleted:      { label: "Product Deleted",      color: "#dc2626", bg: "#fef2f2", icon: "🗑️" },
  product_status_changed: { label: "Product Status Changed", color: "#0f766e", bg: "#f0fdfa", icon: "🔄" },
  ops_user_created:     { label: "OPS User Created",     color: "#0891b2", bg: "#ecfeff", icon: "👤" },
  ops_user_reinvited:   { label: "OPS User Re-invited",  color: "#0891b2", bg: "#ecfeff", icon: "✉️" },
  ops_user_password_reset: { label: "OPS Password Reset", color: "#d97706", bg: "#fffbeb", icon: "🔁" },
  ops_user_updated:     { label: "OPS User Updated",     color: "#7c3aed", bg: "#f5f3ff", icon: "⚙️" },
  ops_user_deleted:     { label: "OPS User Deleted",     color: "#dc2626", bg: "#fef2f2", icon: "🗑️" },
  invoice_created:      { label: "Invoice Created",      color: "#059669", bg: "#ecfdf5", icon: "🧾" },
  admin_login:          { label: "User Login",           color: "#2563eb", bg: "#eff6ff", icon: "🔑" },
  admin_logout:         { label: "User Logout",          color: "#6b7280", bg: "#f3f4f6", icon: "🚪" },
};

const ACTION_OPTIONS = [
  { value: "", label: "All Actions" },
  ...Object.entries(ACTION_META).map(([value, { label }]) => ({ value, label })),
];

function ActionBadge({ action }) {
  const m = ACTION_META[action] || { label: action, color: "#6b7280", bg: "#f3f4f6", icon: "•" };
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: 4,
      padding: "3px 10px", borderRadius: 99, fontSize: 12, fontWeight: 600,
      color: m.color, background: m.bg, border: `1px solid ${m.color}33`,
      whiteSpace: "nowrap",
    }}>
      {m.icon} {m.label}
    </span>
  );
}

const LIMIT = 50;

const PRODUCT_CARDS = [
  { action: "product_added",          label: "Added",          Icon: FaPlusCircle, color: "#7c3aed", bg: "#f5f3ff" },
  { action: "product_updated",        label: "Edited",         Icon: FaEdit,       color: "#d97706", bg: "#fffbeb" },
  { action: "product_deleted",        label: "Deleted",        Icon: FaTrashAlt,   color: "#dc2626", bg: "#fef2f2" },
  { action: "product_status_changed", label: "Status changed", Icon: FaToggleOn,   color: "#0f766e", bg: "#f0fdfa" },
];

const cardBox = { background: "#fff", borderRadius: 12, border: "1px solid #e2e8f0" };
const thStyle = {
  padding: "10px 14px", textAlign: "left", fontSize: 12, fontWeight: 700, color: "#475569",
  textTransform: "uppercase", letterSpacing: "0.05em", whiteSpace: "nowrap",
};
const numCell = { padding: "10px 14px", fontSize: 14, fontWeight: 600, textAlign: "right", fontVariantNumeric: "tabular-nums" };

// Field-level details for product edits (old value -> new value)
function ChangeList({ changes }) {
  if (!Array.isArray(changes) || !changes.length) return null;
  return (
    <ul style={{ margin: "6px 0 0", padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 3 }}>
      {changes.map((c, i) => (
        <li key={i} style={{ fontSize: 12.5, color: "#475569" }}>
          <strong style={{ color: "#1e293b" }}>{c.label}:</strong>{" "}
          {c.from !== undefined ? (
            <>
              <span style={{ textDecoration: "line-through", color: "#94a3b8" }}>{c.from}</span>
              {" → "}
              <span style={{ color: "#0f766e", fontWeight: 600 }}>{c.to}</span>
            </>
          ) : (
            <span style={{ color: "#64748b" }}>changed</span>
          )}
        </li>
      ))}
    </ul>
  );
}

export default function ActivityLogPage() {
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const today = new Date().toISOString().slice(0, 10);
  const [logs,     setLogs]     = useState([]);
  const [total,    setTotal]    = useState(0);
  const [loading,  setLoading]  = useState(false);
  const [page,     setPage]     = useState(1);
  const [dateFrom, setDateFrom] = useState(today);
  const [dateTo,   setDateTo]   = useState(today);
  const [action,   setAction]   = useState("");
  const [orderId,  setOrderId]  = useState("");
  const [orderIdDebounced, setOrderIdDebounced] = useState("");
  const [entity,   setEntity]   = useState("");
  const [user,     setUser]     = useState(null); // { adminId, adminName }
  const [stats,    setStats]    = useState(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError,   setStatsError]   = useState("");

  useEffect(() => {
    const t = setTimeout(() => setOrderIdDebounced(orderId.trim()), 400);
    return () => clearTimeout(t);
  }, [orderId]);

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    try {
      const params = { page, limit: LIMIT };
      // Searching by Order ID should work on its own, across all dates — the date
      // range is only applied when there's no Order ID typed in.
      if (orderIdDebounced) {
        params.orderId = orderIdDebounced;
      } else {
        if (dateFrom) params.dateFrom = dateFrom;
        if (dateTo)   params.dateTo   = dateTo;
      }
      if (action)   params.action   = action;
      if (entity)   params.entity   = entity;
      if (user?.adminId) params.adminId = user.adminId;
      const { data } = await axios.get("/api/admin/activity-log", { params, withCredentials: true });
      setLogs(data.logs || []);
      setTotal(data.total || 0);
    } catch (err) {
      console.error("Activity log fetch error:", err);
    } finally {
      setLoading(false);
    }
  }, [page, dateFrom, dateTo, action, entity, user, orderIdDebounced]);

  useEffect(() => { fetchLogs(); }, [fetchLogs]);

  // Product activity numbers for the selected date range
  useEffect(() => {
    let cancelled = false;
    setStatsLoading(true);
    setStatsError("");
    axios
      .get("/api/admin/product-activity", { params: { dateFrom, dateTo }, withCredentials: true })
      .then(({ data }) => { if (!cancelled) setStats(data); })
      .catch((err) => { if (!cancelled) setStatsError(err?.response?.data?.message || "Could not load product activity."); })
      .finally(() => { if (!cancelled) setStatsLoading(false); });
    return () => { cancelled = true; };
  }, [dateFrom, dateTo]);

  function showProductAction(a) {
    setOrderId("");
    setEntity("product");
    setAction(a);
    setPage(1);
  }

  function showUser(u) {
    setOrderId("");
    setEntity("product");
    setAction("");
    setUser(u.adminId ? { adminId: u.adminId, adminName: u.adminName } : null);
    setPage(1);
  }

  const totalPages = Math.ceil(total / LIMIT);

  function clearFilters() {
    setDateFrom(today);
    setDateTo(today);
    setAction("");
    setOrderId("");
    setEntity("");
    setUser(null);
    setPage(1);
  }

  return (
    <div className="d-flex">
      <Sidebar sidebarOpen={sidebarOpen} />

      <div className="main-area">
        <div className="container-fluid p-4">

          {/* Header */}
          <div className="d-flex justify-content-between align-items-center mb-4">
            <h1 className="dashboard-main-h">
              <FaHistory className="me-2" /> Activity Log
            </h1>
            <span style={{
              background: "#1e293b", color: "#fff",
              borderRadius: 8, padding: "6px 16px", fontSize: 14, fontWeight: 600,
            }}>
              {total} record{total !== 1 ? "s" : ""}
            </span>
          </div>

          {/* Filters */}
          <div style={{
            background: "#fff", borderRadius: 12, border: "1px solid #e2e8f0",
            padding: "16px 20px", marginBottom: 24,
            display: "flex", gap: 14, flexWrap: "wrap", alignItems: "flex-end",
          }}>
            <div>
              <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>
                From Date
              </label>
              <input
                type="date"
                value={dateFrom}
                disabled={!!orderIdDebounced}
                onChange={e => { setDateFrom(e.target.value); setPage(1); }}
                style={{
                  padding: "8px 12px", border: "1px solid #cbd5e1", borderRadius: 8,
                  fontSize: 14, outline: "none",
                  background: orderIdDebounced ? "#f1f5f9" : "#fff",
                  color: orderIdDebounced ? "#94a3b8" : "inherit",
                }}
              />
            </div>
            <div>
              <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>
                To Date
              </label>
              <input
                type="date"
                value={dateTo}
                disabled={!!orderIdDebounced}
                onChange={e => { setDateTo(e.target.value); setPage(1); }}
                style={{
                  padding: "8px 12px", border: "1px solid #cbd5e1", borderRadius: 8,
                  fontSize: 14, outline: "none",
                  background: orderIdDebounced ? "#f1f5f9" : "#fff",
                  color: orderIdDebounced ? "#94a3b8" : "inherit",
                }}
              />
            </div>
            <div>
              <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>
                Order ID
              </label>
              <input
                type="text"
                placeholder="e.g. ORD-20260725-4544"
                value={orderId}
                onChange={e => { setOrderId(e.target.value); setPage(1); }}
                style={{
                  padding: "8px 12px", border: "1px solid #cbd5e1", borderRadius: 8,
                  fontSize: 14, outline: "none", minWidth: 200,
                }}
              />
              {orderIdDebounced && (
                <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 4 }}>
                  Searching all dates for this Order ID
                </div>
              )}
            </div>
            <div>
              <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>
                Action Type
              </label>
              <select
                value={action}
                onChange={e => { setAction(e.target.value); setPage(1); }}
                style={{
                  padding: "8px 12px", border: "1px solid #cbd5e1", borderRadius: 8,
                  fontSize: 14, outline: "none", background: "#fff",
                }}
              >
                {ACTION_OPTIONS.map(o => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>
                Module
              </label>
              <select
                value={entity}
                onChange={e => { setEntity(e.target.value); setPage(1); }}
                style={{
                  padding: "8px 12px", border: "1px solid #cbd5e1", borderRadius: 8,
                  fontSize: 14, outline: "none", background: "#fff",
                }}
              >
                <option value="">All modules</option>
                <option value="product">Products</option>
                <option value="order">Orders</option>
                <option value="user">Users</option>
              </select>
            </div>
            {user && (
              <div style={{ display: "flex", alignItems: "center", gap: 6, alignSelf: "flex-end", padding: "7px 10px", borderRadius: 8, background: "#eff6ff", border: "1px solid #bfdbfe", fontSize: 13, color: "#1e40af", fontWeight: 600 }}>
                <FaUser size={12} /> {user.adminName}
                <button
                  type="button"
                  aria-label="Remove user filter"
                  onClick={() => { setUser(null); setPage(1); }}
                  style={{ background: "none", border: "none", color: "#1e40af", cursor: "pointer", padding: 0, display: "flex" }}
                >
                  <FaTimes size={12} />
                </button>
              </div>
            )}
            <button
              onClick={clearFilters}
              style={{
                padding: "8px 16px", border: "1px solid #e2e8f0", borderRadius: 8,
                background: "#f1f5f9", color: "#475569", fontSize: 14, cursor: "pointer",
              }}
            >
              Reset to Today
            </button>
          </div>

          {/* Product activity summary */}
          <div style={{ ...cardBox, padding: "18px 20px", marginBottom: 24 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
              <h2 style={{ fontSize: 16, fontWeight: 700, color: "#1e293b", margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
                <FaBoxOpen /> Product activity
              </h2>
              <span style={{ fontSize: 12.5, color: "#64748b" }}>
                {dateFrom || dateTo
                  ? `${dateFrom ? fmtDate(dateFrom) : "Start"} – ${dateTo ? fmtDate(dateTo) : "Today"}`
                  : "All dates"}
              </span>
            </div>

            {statsError ? (
              <p style={{ color: "#dc2626", fontSize: 14, margin: 0 }}>{statsError}</p>
            ) : !stats ? (
              <p style={{ color: "#94a3b8", fontSize: 14, margin: 0 }}>{statsLoading ? "Loading…" : ""}</p>
            ) : (
              <>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12, marginBottom: 18, opacity: statsLoading ? 0.6 : 1 }}>
                  <div style={{ borderRadius: 10, padding: "12px 14px", background: "#f8fafc", border: "1px solid #e2e8f0" }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: "#64748b" }}>Products in catalogue</div>
                    <div style={{ fontSize: 24, fontWeight: 700, color: "#1e293b", fontVariantNumeric: "tabular-nums" }}>{stats.catalogue.total}</div>
                    <div style={{ fontSize: 12, color: "#64748b" }}>{stats.catalogue.published} published · {stats.catalogue.draft} draft</div>
                  </div>
                  {PRODUCT_CARDS.map(({ action: a, label, Icon, color, bg }) => (
                    <button
                      key={a}
                      type="button"
                      onClick={() => showProductAction(a)}
                      title={`Show ${label.toLowerCase()} products below`}
                      style={{
                        textAlign: "left", borderRadius: 10, padding: "12px 14px", cursor: "pointer",
                        background: bg, border: action === a && entity === "product" ? `2px solid ${color}` : `1px solid ${color}33`,
                      }}
                    >
                      <div style={{ fontSize: 12, fontWeight: 600, color, display: "flex", alignItems: "center", gap: 6 }}><Icon /> {label}</div>
                      <div style={{ fontSize: 24, fontWeight: 700, color: "#1e293b", fontVariantNumeric: "tabular-nums" }}>{stats.totals[a] || 0}</div>
                      <div style={{ fontSize: 12, color: "#64748b" }}>in this period</div>
                    </button>
                  ))}
                </div>

                <h3 style={{ fontSize: 13, fontWeight: 700, color: "#475569", textTransform: "uppercase", letterSpacing: "0.05em", margin: "0 0 8px" }}>
                  By user
                </h3>
                {stats.byUser.length === 0 ? (
                  <p style={{ color: "#94a3b8", fontSize: 14, margin: 0 }}>No product changes in this period.</p>
                ) : (
                  <div style={{ overflowX: "auto" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 680 }}>
                      <thead>
                        <tr style={{ background: "#f8fafc", borderBottom: "2px solid #e2e8f0" }}>
                          <th style={thStyle}>User</th>
                          <th style={{ ...thStyle, textAlign: "right" }}>Added</th>
                          <th style={{ ...thStyle, textAlign: "right" }}>Edited</th>
                          <th style={{ ...thStyle, textAlign: "right" }}>Deleted</th>
                          <th style={{ ...thStyle, textAlign: "right" }}>Status changes</th>
                          <th style={{ ...thStyle, textAlign: "right" }}>Total</th>
                          <th style={thStyle}>Last activity</th>
                          <th style={thStyle}></th>
                        </tr>
                      </thead>
                      <tbody>
                        {stats.byUser.map((u) => (
                          <tr key={u.adminId || u.adminName} style={{ borderBottom: "1px solid #f1f5f9" }}>
                            <td style={{ padding: "10px 14px" }}>
                              <div style={{ fontSize: 13, fontWeight: 600, color: "#1e293b" }}>{u.adminName}</div>
                              {u.adminEmail && <div style={{ fontSize: 12, color: "#94a3b8" }}>{u.adminEmail}</div>}
                            </td>
                            <td style={{ ...numCell, color: "#7c3aed" }}>{u.added}</td>
                            <td style={{ ...numCell, color: "#d97706" }}>{u.updated}</td>
                            <td style={{ ...numCell, color: "#dc2626" }}>{u.deleted}</td>
                            <td style={{ ...numCell, color: "#0f766e" }}>{u.statusChanged}</td>
                            <td style={{ ...numCell, color: "#1e293b" }}>{u.total}</td>
                            <td style={{ padding: "10px 14px", fontSize: 12.5, color: "#475569", whiteSpace: "nowrap" }}>
                              {fmtDate(u.lastAt)} {fmtTime(u.lastAt)}
                            </td>
                            <td style={{ padding: "10px 14px", textAlign: "right" }}>
                              {u.adminId && (
                                <button
                                  type="button"
                                  onClick={() => showUser(u)}
                                  className="btn btn-outline-secondary btn-sm"
                                  style={{ whiteSpace: "nowrap" }}
                                >
                                  View details
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Table */}
          <div style={{
            background: "#fff", borderRadius: 12, border: "1px solid #e2e8f0",
            overflow: "hidden",
          }}>
            {loading ? (
              <div style={{ padding: 60, textAlign: "center", color: "#94a3b8", fontSize: 15 }}>
                Loading...
              </div>
            ) : logs.length === 0 ? (
              <div style={{ padding: 60, textAlign: "center" }}>
                <div style={{ fontSize: 40, marginBottom: 10 }}>📋</div>
                <p style={{ color: "#64748b", fontSize: 15 }}>No activity found for the selected filters.</p>
              </div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead>
                    <tr style={{ background: "#f8fafc", borderBottom: "2px solid #e2e8f0" }}>
                      {["Date & Time", "Action", "Description", "Done By"].map(h => (
                        <th key={h} style={{
                          padding: "12px 16px", textAlign: "left", fontSize: 12,
                          fontWeight: 700, color: "#475569", textTransform: "uppercase",
                          letterSpacing: "0.05em", whiteSpace: "nowrap",
                        }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {logs.map((log, idx) => (
                      <tr key={log._id} style={{
                        borderBottom: "1px solid #f1f5f9",
                        background: idx % 2 === 0 ? "#fff" : "#fafafa",
                      }}>
                        <td style={{ padding: "12px 16px", minWidth: 130 }}>
                          <div style={{ fontSize: 13, fontWeight: 600, color: "#1e293b" }}>
                            {fmtDate(log.createdAt)}
                          </div>
                          <div style={{ fontSize: 12, color: "#94a3b8", marginTop: 2 }}>
                            {fmtTime(log.createdAt)}
                          </div>
                        </td>
                        <td style={{ padding: "12px 16px", whiteSpace: "nowrap" }}>
                          <ActionBadge action={log.action} />
                        </td>
                        <td style={{ padding: "12px 16px", fontSize: 14, color: "#334155", minWidth: 260 }}>
                          <div>{log.description}</div>
                          {log.entity === "product" && log.entityId && log.action !== "product_deleted" && (
                            <Link
                              href={`/dashboard/admin/edit-product/${log.entityId}`}
                              style={{ fontSize: 12, color: "#2563eb", textDecoration: "none" }}
                            >
                              Open product →
                            </Link>
                          )}
                          <ChangeList changes={log.meta?.changes} />
                        </td>
                        <td style={{ padding: "12px 16px" }}>
                          <div style={{ fontSize: 13, fontWeight: 600, color: "#1e293b" }}>
                            {log.adminName || "Unknown"}
                          </div>
                          {log.adminEmail && (
                            <div style={{ fontSize: 12, color: "#94a3b8", marginTop: 2 }}>
                              {log.adminEmail}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div style={{ display: "flex", justifyContent: "center", gap: 8, marginTop: 20 }}>
              <button
                disabled={page <= 1}
                onClick={() => setPage(p => p - 1)}
                className="btn btn-outline-secondary btn-sm"
              >
                Prev
              </button>
              <span style={{ padding: "4px 12px", fontSize: 14, color: "#475569" }}>
                Page {page} of {totalPages}
              </span>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage(p => p + 1)}
                className="btn btn-outline-secondary btn-sm"
              >
                Next
              </button>
            </div>
          )}

        </div>
      </div>
    </div>
  );
}
