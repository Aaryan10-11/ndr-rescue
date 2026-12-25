/** The list on the dashboard: every chat, with the ones that need a person on top. */
import { useEffect, useState } from 'react';
import { api, rememberCustomerLink, useLive, type ApiError } from './api.ts';
import { Icon } from './icons.tsx';
import { LANGUAGE, REASON, shortName, shortTime, STATUS } from './labels.ts';
import { DeleteChat, FormDialog, Status } from './parts.tsx';
import type { List, Row } from './types.ts';

const NO_FILTERS = { status: '', reason: '', brand: '', language: '', search: '' };
const WRITER: Record<string, string> = { customer: 'Customer: ', human: 'Desk: ', agent: 'Agent: ' };

export function Queue({ onChange }: { onChange: () => void }) {
  const [filters, setFilters] = useState(NO_FILTERS), [page, setPage] = useState(1), [search, setSearch] = useState('');
  const [deleting, setDeleting] = useState<Row | null>(null), [problem, setProblem] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => { setFilters((old) => ({ ...old, search: search.trim() })); setPage(1); }, 250);
    return () => clearTimeout(timer);
  }, [search]);
  const query = new URLSearchParams(Object.entries({ ...filters, page: String(page) }).filter(([, value]) => value));
  const { data, error, reload } = useLive<List>(`/api/console/conversations?${query}`, 5000);
  // Keeps the filter choices steady while a new filter loads.
  const [options, setOptions] = useState<Pick<List, 'brands' | 'counts'>>({ brands: [], counts: {} });
  useEffect(() => { if (data) setOptions(data); }, [data]);

  const choose = (name: keyof typeof NO_FILTERS, value: string) => { setFilters({ ...filters, [name]: value }); setPage(1); };
  const pick = (name: keyof typeof NO_FILTERS, label: string, choices: [string, string][]) => (
    <select aria-label={label} value={filters[name]} onChange={(e) => choose(name, e.target.value)}>
      <option value="">{label}</option>
      {choices.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
    </select>
  );
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  // Deleted chats are only in their own tab.
  const everything = Object.entries(options.counts).reduce((sum, [status, n]) => (status === 'removed' ? sum : sum + n), 0);
  const filtered = Object.values(filters).some(Boolean);

  const changed = () => { void reload(); onChange(); };
  const restore = async (row: Row) => {
    try { await api(`/api/console/conversations/${row.id}/restore`, {}); setProblem(''); } catch (e) { setProblem((e as ApiError).message); }
    changed();
  };

  return (
    <section className="queue-section" aria-label="Queue">
      <div className="queue-head">
        <h2>Queue</h2>
        <div className="filters">
          <input type="search" placeholder="Search AWB or name" aria-label="Search AWB or name" value={search} onChange={(e) => setSearch(e.target.value)} maxLength={80} />
          {pick('reason', 'All reasons', Object.entries(REASON))}
          {pick('brand', 'All brands', options.brands.map((brand) => [brand, brand]))}
          {pick('language', 'All languages', Object.entries(LANGUAGE))}
        </div>
      </div>
      <div className="status-tabs" role="group" aria-label="Status">
        <button aria-pressed={!filters.status} onClick={() => choose('status', '')}>All <span>{everything}</span></button>
        {Object.keys(STATUS).filter((key) => options.counts[key] || filters.status === key).map((key) => (
          <button key={key} aria-pressed={filters.status === key} onClick={() => choose('status', key)}>{STATUS[key]} <span>{options.counts[key] ?? 0}</span></button>
        ))}
      </div>
      {(error || problem) && <p className="error" role="alert">{error?.message ?? problem}</p>}
      {!data && !error && <p className="soft">Loading…</p>}
      {data && !data.rows.length && (
        <p className="card soft">{filtered
          ? <>Nothing matches these filters. <button className="link" onClick={() => { setFilters(NO_FILTERS); setSearch(''); setPage(1); }}>Clear filters</button></>
          : 'No chats yet. They appear here when the agent writes to a customer. Create a test failure to try it.'}</p>
      )}
      {data && data.rows.length > 0 && (
        <div className="card table queue">
          <table>
            <thead><tr><th>Shipment</th><th>Reason</th><th>Last message</th><th>Language</th><th>Status</th><th className="right">Last activity</th><th><span className="hidden">Delete</span></th></tr></thead>
            <tbody>{data.rows.map((row) => <QueueRow key={row.id} row={row} onDelete={() => setDeleting(row)} onRestore={() => void restore(row)} />)}</tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="pager">
          <button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {page} of {pages}</span>
          <button disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
      {deleting && <DeleteChat id={deleting.id} awb={deleting.awb} name={shortName(deleting.name)} onDone={changed} onClose={() => setDeleting(null)} />}
    </section>
  );
}

function QueueRow({ row, onDelete, onRestore }: { row: Row; onDelete: () => void; onRestore: () => void }) {
  return (
    <tr>
      <td><a href={`#/c/${row.id}`}>{row.awb}</a><span className="soft">{shortName(row.name)}, {row.city}</span></td>
      <td>{REASON[row.reason] ?? row.reason}<span className="soft">{row.brand}</span></td>
      <td className="last"><span dir="auto">{row.last_text ? (WRITER[row.last_by] ?? '') + row.last_text : 'No message sent'}</span></td>
      <td>{LANGUAGE[row.language]}</td>
      <td><Status value={row.status} />{row.needs_human && <span className="soft">{row.needs_human}</span>}</td>
      <td className="right">{shortTime(row.last_at)}</td>
      <td className="row-action">
        {row.status === 'removed'
          ? <button onClick={onRestore} aria-label={`Restore ${row.awb}`}>Restore</button>
          : <button className="icon-button" onClick={onDelete} aria-label={`Delete ${row.awb} from the queue`} title="Delete from the queue"><Icon name="trash" size={18} /></button>}
      </td>
    </tr>
  );
}

export function TestFailure({ onClose }: { onClose: () => void }) {
  const [form, setForm] = useState({ reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'en', customer_name: 'Asha Verma' });
  const change = (name: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [name]: e.target.value });
  const create = async () => {
    try {
      const made = await api<{ id: string; customer_id: string }>('/api/console/test-failures', form);
      rememberCustomerLink(made.id, made.customer_id);
      location.hash = `#/c/${made.id}`;
      return '';
    } catch (e) { return (e as ApiError).message; }
  };
  return (
    <FormDialog title="New test failure" save="Create failure" onSave={create} onClose={onClose}>
      <p className="soft">Creates a failed delivery in the TMS sandbox. The agent writes to the customer straight away. Then press “Open customer chat” to answer as the customer.</p>
      <label>Reason<select value={form.reason_code} onChange={change('reason_code')}>{Object.entries(REASON).map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>
      <label>Customer's language<select value={form.language} onChange={change('language')}><option value="en">English</option><option value="hi">Hindi</option><option value="ta">Tamil</option></select></label>
      <label>Customer name<input value={form.customer_name} onChange={change('customer_name')} maxLength={60} required /></label>
    </FormDialog>
  );
}
