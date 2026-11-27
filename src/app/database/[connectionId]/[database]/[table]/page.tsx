"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Header from "@/components/layout/Header";
import FieldInput, { type Column } from "@/components/database/FieldInput";
import { formatCellValue, safeDecode } from "@/lib/utils";
import { isDateColumn } from "@/lib/dates";
import { ArrowLeft, Search, ChevronLeft, ChevronRight, Pencil, Trash2, Plus, X, Check, AlertCircle } from "lucide-react";

function isGenerated(column: Column) {
  return /(VIRTUAL|STORED) GENERATED/i.test(column.extra);
}

// Binary values cannot be edited safely as text
function isBinary(value: unknown) {
  return (value as { type?: unknown } | null | undefined)?.type === "Buffer";
}

export default function TablePage({ params }: { params: { connectionId: string; database: string; table: string } }) {
  const router = useRouter();
  const database = safeDecode(params.database);
  const table = safeDecode(params.table);
  const [columns, setColumns] = useState<Column[]>([]);
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [primaryKeys, setPrimaryKeys] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<{ name: string; email: string } | null>(null);
  const [view, setView] = useState({
    page: 1,
    perPage: 50,
    search: "",
    sortColumn: "",
    sortDirection: "asc" as "asc" | "desc",
  });
  const { page, perPage, sortColumn, sortDirection } = view;
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [search, setSearch] = useState("");
  const latestRequest = useRef(0);
  const [showInsert, setShowInsert] = useState(false);
  const [editingRow, setEditingRow] = useState<Record<string, unknown> | null>(null);
  const [originalRow, setOriginalRow] = useState<Record<string, unknown> | null>(null);
  const [insertData, setInsertData] = useState<Record<string, string | null>>({});
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetchUser();
  }, []);

  useEffect(() => {
    loadData();
  }, [view]);

  async function fetchUser() {
    const res = await fetch("/api/auth/session");
    if (res.ok) {
      const data = await res.json();
      setUser(data.user);
    } else {
      router.push("/login");
    }
  }

  async function errorFrom(res: Response, fallback: string): Promise<string> {
    const body = await res.json().catch(() => null);
    return body?.error || fallback;
  }

  function rowsUrl() {
    const url = new URL(`/api/database/rows`, window.location.origin);
    url.searchParams.set("connectionId", params.connectionId);
    url.searchParams.set("database", database);
    url.searchParams.set("table", table);
    return url;
  }

  async function loadData() {
    const request = ++latestRequest.current;
    setLoading(true);
    setError("");
    const url = rowsUrl();
    url.searchParams.set("page", view.page.toString());
    url.searchParams.set("perPage", view.perPage.toString());
    if (view.search) url.searchParams.set("search", view.search);
    if (view.sortColumn) {
      url.searchParams.set("sortColumn", view.sortColumn);
      url.searchParams.set("sortDirection", view.sortDirection);
    }

    try {
      const res = await fetch(url.toString());
      // A newer request has started, so this answer is out of date
      if (request !== latestRequest.current) return;
      if (res.ok) {
        const data = await res.json();
        // E.g. the only row on the last page was deleted
        if (data.totalPages > 0 && view.page > data.totalPages) {
          setView({ ...view, page: data.totalPages });
          return;
        }
        setColumns(data.columns);
        setRows(data.rows);
        setPrimaryKeys(data.primaryKeys);
        setTotal(data.total);
        setTotalPages(data.totalPages);
      } else {
        setError(await errorFrom(res, "Failed to load data"));
      }
    } catch {
      setError("Failed to load data");
    }
    setLoading(false);
  }

  function runSearch() {
    setView(current => ({ ...current, search, page: 1 }));
  }

  function setPage(next: number) {
    setView(current => ({ ...current, page: next }));
  }

  function handleSort(col: string) {
    setView(current => ({
      ...current,
      page: 1,
      sortColumn: col,
      sortDirection: current.sortColumn === col && current.sortDirection === "asc" ? "desc" : "asc",
    }));
  }

  function rowKey(row: Record<string, unknown>) {
    return Object.fromEntries(primaryKeys.map(name => [name, row[name]]));
  }

  async function handleDelete(row: Record<string, unknown>) {
    if (primaryKeys.length === 0) {
      alert("No primary key found. Cannot delete row safely.");
      return;
    }
    if (!confirm("Delete this record?")) return;

    const url = rowsUrl();
    url.searchParams.set("key", JSON.stringify(rowKey(row)));

    const res = await fetch(url.toString(), { method: "DELETE" });
    if (res.ok) {
      loadData();
    } else {
      setError(await errorFrom(res, "Delete failed"));
    }
  }

  async function saveRow(method: "POST" | "PUT", body: Record<string, unknown>, fallback: string) {
    setSaving(true);
    setFormError("");
    try {
      const res = await fetch("/api/database/rows", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          connectionId: parseInt(params.connectionId),
          database,
          table,
          ...body,
        }),
      });
      if (res.ok) return true;
      setFormError(await errorFrom(res, fallback));
    } catch {
      setFormError(fallback);
    } finally {
      setSaving(false);
    }
    return false;
  }

  function isEmptyDate(name: string, value: unknown) {
    return value === "" && columns.some(c => c.name === name && isDateColumn(c.type));
  }

  // A half-filled picker reports an empty value, so ask the browser about it
  function hasIncompletePicker() {
    const pickers = document.querySelectorAll<HTMLInputElement>('input[type="date"], input[type="datetime-local"]');
    const incomplete = Array.from(pickers).find(input => input.validity.badInput);
    if (incomplete) setFormError(`${incomplete.getAttribute("aria-label")} is incomplete. Fill in every part of it.`);
    return Boolean(incomplete);
  }

  async function handleInsert() {
    if (hasIncompletePicker()) return;
    // An empty date field means "use the default"
    const data = Object.fromEntries(Object.entries(insertData).filter(([name, value]) => !isEmptyDate(name, value)));
    if (await saveRow("POST", { data }, "Insert failed")) {
      closeInsert();
      loadData();
    }
  }

  async function handleUpdate() {
    if (!editingRow || !originalRow || hasIncompletePicker()) return;

    // Send only what changed, so untouched dates, binary and generated columns are not rewritten
    const changes = Object.fromEntries(
      Object.entries(editingRow).filter(([name, value]) => value !== originalRow[name])
    );
    if (Object.keys(changes).length === 0) {
      setEditingRow(null);
      return;
    }

    const emptyDate = Object.keys(changes).find(name => isEmptyDate(name, changes[name]));
    if (emptyDate) {
      setFormError(`${emptyDate} is empty or incomplete. Enter a full value or tick NULL if the column allows it.`);
      return;
    }

    if (await saveRow("PUT", { data: changes, key: rowKey(originalRow) }, "Update failed")) {
      setEditingRow(null);
      loadData();
    }
  }

  function openInsert() {
    setFormError("");
    setShowInsert(true);
  }

  function closeInsert() {
    setShowInsert(false);
    setInsertData({});
  }

  function startEdit(row: Record<string, unknown>) {
    if (primaryKeys.length === 0) {
      alert("No primary key found. Cannot edit row safely.");
      return;
    }
    setFormError("");
    setOriginalRow(row);
    setEditingRow({ ...row });
  }

  function setInsertValue(name: string, value: string | null | undefined) {
    setInsertData(current => {
      const next = { ...current };
      if (value === undefined) delete next[name];
      else next[name] = value;
      return next;
    });
  }

  function setEditValue(name: string, value: string | null | undefined) {
    setEditingRow(current => {
      if (!current) return current;
      // Going back to the stored value keeps its original type, so it is not counted as a change
      const stored = originalRow?.[name];
      const unchanged = stored !== null && value === formatCellValue(stored);
      return { ...current, [name]: unchanged ? stored : value ?? null };
    });
  }

  if (!user) return null;

  const visibleColumns = columns.slice(0, 15);

  return (
    <div className="min-h-screen bg-slate-50">
      <Header user={user} />
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="flex items-center gap-2 mb-2 text-sm text-slate-500">
          <button onClick={() => router.push(`/database/${params.connectionId}`)} className="hover:text-primary-600">Databases</button>
          <span>/</span>
          <button onClick={() => router.push(`/database/${params.connectionId}/${params.database}`)} className="hover:text-primary-600">{database}</button>
          <span>/</span>
          <span className="font-medium text-slate-900">{table}</span>
        </div>

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
          <h1 className="text-2xl font-bold text-slate-900">{table}</h1>
          <div className="flex items-center gap-2">
            <button onClick={() => router.push(`/database/${params.connectionId}/${params.database}/${params.table}/structure`)} className="btn-secondary text-sm">Structure</button>
            <button onClick={() => router.push(`/database/${params.connectionId}/${params.database}/${params.table}/sql`)} className="btn-secondary text-sm">SQL</button>
            <button onClick={openInsert} className="btn-primary text-sm flex items-center gap-1"><Plus className="w-4 h-4" /> Insert</button>
          </div>
        </div>

        {error && (
          <div className="mb-4 p-3 bg-red-50 text-red-700 rounded-md text-sm flex items-center gap-2">
            <AlertCircle className="w-4 h-4" /> {error}
          </div>
        )}

        <div className="flex flex-col md:flex-row items-start md:items-center gap-3 mb-4">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search across all columns..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              onKeyDown={e => e.key === "Enter" && runSearch()}
              className="input-field pl-9"
            />
          </div>
          <button onClick={runSearch} className="btn-secondary text-sm">Search</button>
          <select value={perPage} onChange={e => setView(current => ({ ...current, perPage: parseInt(e.target.value), page: 1 }))} className="input-field w-auto py-1.5">
            <option value={25}>25</option>
            <option value={50}>50</option>
            <option value={100}>100</option>
            <option value={250}>250</option>
          </select>
        </div>

        {loading ? (
          <div className="text-center py-12">Loading...</div>
        ) : (
          <>
            <div className="card overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2 w-10"></th>
                    {visibleColumns.map(col => (
                      <th
                        key={col.name}
                        onClick={() => handleSort(col.name)}
                        className="px-3 py-2 font-medium text-slate-700 cursor-pointer hover:bg-slate-100 whitespace-nowrap"
                      >
                        <div className="flex items-center gap-1">
                          {col.name}
                          {sortColumn === col.name && (sortDirection === "asc" ? " ↑" : " ↓")}
                        </div>
                      </th>
                    ))}
                    {columns.length > visibleColumns.length && <th className="px-3 py-2 text-slate-400">...</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {rows.map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-50">
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-1">
                          <button onClick={() => startEdit(row)} className="p-1 text-slate-400 hover:text-primary-600"><Pencil className="w-3 h-3" /></button>
                          <button onClick={() => handleDelete(row)} className="p-1 text-slate-400 hover:text-red-600"><Trash2 className="w-3 h-3" /></button>
                        </div>
                      </td>
                      {visibleColumns.map(col => (
                        <td key={col.name} className="px-3 py-2 text-slate-700 whitespace-nowrap max-w-[200px] truncate">
                          {row[col.name] === null ? <span className="text-slate-400 italic">NULL</span> : formatCellValue(row[col.name])}
                        </td>
                      ))}
                      {columns.length > visibleColumns.length && <td className="px-3 py-2 text-slate-400">...</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between mt-4 text-sm">
              <p className="text-slate-600">Page {page} of {Math.max(1, totalPages)} • {total.toLocaleString()} total rows</p>
              <div className="flex items-center gap-2">
                <button onClick={() => setPage(Math.max(1, page - 1))} disabled={page === 1} className="p-2 border rounded-md disabled:opacity-30"><ChevronLeft className="w-4 h-4" /></button>
                <button onClick={() => setPage(Math.min(totalPages, page + 1))} disabled={page >= totalPages} className="p-2 border rounded-md disabled:opacity-30"><ChevronRight className="w-4 h-4" /></button>
              </div>
            </div>
          </>
        )}

        {showInsert && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
            <div className="card w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-semibold">Insert Row</h2>
                <button onClick={closeInsert} className="text-slate-400 hover:text-slate-600"><X className="w-5 h-5" /></button>
              </div>
              <div className="space-y-3">
                {columns.map(col => (
                  <div key={col.name}>
                    <label className="block text-sm font-medium text-slate-700 mb-1">
                      {col.name} <span className="text-slate-400 font-normal">{col.type}{col.nullable === "NO" && !col.default && !col.extra.includes("auto_increment") ? " *" : ""}</span>
                    </label>
                    <FieldInput
                      column={col}
                      allowDefault
                      placeholder={col.extra.includes("auto_increment") ? "Auto increment" : col.default || ""}
                      disabled={col.extra.includes("auto_increment") || isGenerated(col)}
                      value={insertData[col.name]}
                      onChange={value => setInsertValue(col.name, value)}
                    />
                  </div>
                ))}
              </div>
              {formError && <div role="alert" className="mt-4 p-3 bg-red-50 text-red-700 rounded-md text-sm">{formError}</div>}
              <div className="flex justify-end gap-3 mt-6">
                <button onClick={closeInsert} className="btn-secondary">Cancel</button>
                <button onClick={handleInsert} disabled={saving} className="btn-primary disabled:opacity-50 flex items-center gap-2"><Check className="w-4 h-4" /> Insert</button>
              </div>
            </div>
          </div>
        )}

        {editingRow && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
            <div className="card w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-semibold">Edit Row</h2>
                <button onClick={() => setEditingRow(null)} className="text-slate-400 hover:text-slate-600"><X className="w-5 h-5" /></button>
              </div>
              <div className="space-y-3">
                {columns.map(col => (
                  <div key={col.name}>
                    <label className="block text-sm font-medium text-slate-700 mb-1">
                      {col.name} <span className="text-slate-400 font-normal">{col.type}</span>
                    </label>
                    <FieldInput
                      column={col}
                      disabled={primaryKeys.includes(col.name) || isGenerated(col) || isBinary(originalRow?.[col.name])}
                      value={editingRow[col.name] === null ? null : formatCellValue(editingRow[col.name])}
                      restoreValue={formatCellValue(originalRow?.[col.name])}
                      onChange={value => setEditValue(col.name, value)}
                    />
                  </div>
                ))}
              </div>
              {formError && <div role="alert" className="mt-4 p-3 bg-red-50 text-red-700 rounded-md text-sm">{formError}</div>}
              <div className="flex justify-end gap-3 mt-6">
                <button onClick={() => setEditingRow(null)} className="btn-secondary">Cancel</button>
                <button onClick={handleUpdate} disabled={saving} className="btn-primary disabled:opacity-50 flex items-center gap-2"><Check className="w-4 h-4" /> Update</button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}