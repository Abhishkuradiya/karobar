import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import SupplierFormDrawer from '../components/SupplierFormDrawer';
import api from '../api/axios';
import { formatMoney, getErrorMessage } from '../utils/format';
import { useFeedback } from '../context/FeedbackContext';
import { useVoiceCommandHandler } from '../context/VoiceCommandContext';
import { voiceSearchContexts } from '../utils/voiceSearchContexts';
import { readVoiceSearchCommand } from '../utils/voiceSearchCommand';
import MessageBanner from '../components/MessageBanner';

const emptyMeta = { current_page: 1, last_page: 1, total: 0 };
const msmeLabels = {
  not_known: 'Not MSME / not known',
  micro: 'Micro',
  small: 'Small',
  medium: 'Medium',
};

export default function SuppliersPage() {
  const { confirm } = useFeedback();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [suppliers, setSuppliers] = useState([]);
  const [meta, setMeta] = useState(emptyMeta);
  const [summary, setSummary] = useState({ count: 0, outstanding: 0 });
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [drawer, setDrawer] = useState(null);

  useEffect(() => {
    if (searchParams.get('voice') !== 'new') return;
    setDrawer({ supplier: null });
    setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams]);

  const fetchSuppliers = useCallback(() => api.get('/suppliers', {
    params: { search: search || undefined, page, per_page: 15 },
  }), [page, search]);

  const applySupplierResponse = (response) => {
    setSuppliers(response.data.data);
    setMeta(response.data.meta);
    setSummary(response.data.summary);
  };

  const loadSuppliers = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      applySupplierResponse(await fetchSuppliers());
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Could not load suppliers.'));
    } finally {
      setLoading(false);
    }
  }, [fetchSuppliers]);

  useEffect(() => {
    let active = true;
    fetchSuppliers()
      .then((response) => {
        if (active) applySupplierResponse(response);
      })
      .catch((requestError) => {
        if (active) setError(getErrorMessage(requestError, 'Could not load suppliers.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [fetchSuppliers]);

  const submitSearch = (event) => {
    event.preventDefault();
    setLoading(true);
    setError('');
    setPage(1);
    setSearch(searchInput.trim());
  };

  const changePage = (nextPage) => {
    setLoading(true);
    setError('');
    setPage(nextPage);
  };

  const handleSaved = async (supplier) => {
    setDrawer(null);
    setNotice(`${supplier.name} ${drawer?.supplier ? 'was updated' : 'was added'} successfully.`);
    await loadSuppliers();
  };

  const deleteSupplier = async (supplier) => {
    if (!await confirm({ title: 'Delete this supplier?', message: `${supplier.name} will be removed. Past purchases will retain the supplier details.`, confirmLabel: 'Delete supplier' })) return;

    setNotice('');
    setError('');
    try {
      await api.delete(`/suppliers/${supplier.id}`);
      setNotice(`${supplier.name} was deleted.`);
      await loadSuppliers();
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Could not delete this supplier.'));
    }
  };

  const handleVoiceCommand = async (intent) => {
    if (intent.intent === 'search-current-page') {
      const command = readVoiceSearchCommand(intent);
      if (!command) {
        setError('I could not match that request to supplier name, mobile, email, or GSTIN.');
        return;
      }
      setLoading(true);
      setError('');
      setPage(1);
      setSearchInput(command.search);
      setSearch(command.search);
      return;
    }
    if (intent.intent === 'view-suppliers') { navigate('/suppliers'); return; }
    if (intent.intent === 'new-supplier') { setDrawer({ supplier: null }); return; }
    if (intent.intent === 'edit-supplier') {
      const reference = String(intent.reference || '').trim();
      if (!reference) {
        setError('Please say the supplier name or mobile number to edit.');
        return;
      }
      try {
        const response = await api.get('/suppliers', { params: { search: reference, per_page: 50 } });
        const normalizedReference = reference.toLowerCase();
        const match = response.data.data?.find((supplier) => supplier.name.toLowerCase().includes(normalizedReference)
          || String(supplier.mobile || '').includes(reference)
          || String(supplier.gstin || '').toLowerCase().includes(normalizedReference));
        if (match) setDrawer({ supplier: match });
        else setError(`Supplier “${reference}” was not found in this business.`);
      } catch (requestError) {
        setError(getErrorMessage(requestError, 'Could not find that supplier.'));
      }
    }
  };
  useVoiceCommandHandler(handleVoiceCommand, voiceSearchContexts.suppliers);

  return (
    <section className="page-stack">
      <div className="page-heading">
        <div>
          <span className="eyebrow">YOUR SUPPLIER REGISTER</span>
          <h1>Suppliers</h1>
          <p>Manage supplier details, payment terms and balances due.</p>
        </div>
        <div className="page-actions"><button type="button" className="btn btn-primary" onClick={() => setDrawer({ supplier: null })}>
          <i className="bx bx-plus me-1" /> Add supplier
        </button></div>
      </div>

      <MessageBanner message={notice} onDismiss={() => setNotice('')} />
      <MessageBanner message={error} type="error" onDismiss={() => setError('')} />

      <div className="summary-grid summary-grid-two">
        <article className="summary-card">
          <span className="summary-icon summary-icon-violet"><i className="bx bx-group" /></span>
          <div><small>Active suppliers</small><strong>{summary.count}</strong></div>
        </article>
        <article className="summary-card">
          <span className="summary-icon summary-icon-amber"><i className="bx bx-wallet" /></span>
          <div><small>You&apos;ll pay</small><strong>{formatMoney(summary.outstanding)}</strong></div>
        </article>
      </div>

      <section className="data-card">
        <div className="data-card-toolbar">
          <div>
            <h2>Supplier list</h2>
            <span className="muted-copy">{meta.total} supplier{meta.total === 1 ? '' : 's'}</span>
          </div>
          <form className="search-form" onSubmit={submitSearch}>
            <label className="sr-only" htmlFor="supplier-search">Search suppliers</label>
            <i className="bx bx-search" />
            <input id="supplier-search" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Search supplier, mobile or GSTIN" />
            <button type="submit" className="btn btn-outline-secondary btn-sm">Search</button>
          </form>
        </div>

        {loading ? (
          <div className="loading-state"><span className="spinner-border spinner-border-sm text-primary" /> Loading suppliers…</div>
        ) : suppliers.length === 0 ? (
          <div className="empty-state">
            <span className="empty-state-icon"><i className="bx bx-group" /></span>
            <h3>{search ? 'No matching suppliers' : 'No suppliers yet'}</h3>
            <p>Add the suppliers you buy from. Their balances update with every purchase and payment.</p>
            {!search && <button type="button" className="btn btn-primary" onClick={() => setDrawer({ supplier: null })}>Add your first supplier</button>}
          </div>
        ) : (
          <>
            <div className="table-responsive">
              <table className="business-table">
                <thead>
                  <tr>
                    <th>S.No.</th><th>Supplier</th>
                    <th>Mobile</th>
                    <th>GSTIN / State</th>
                    <th>MSME (Udyam)</th>
                    <th>Credit terms</th>
                    <th className="text-end">Outstanding</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {suppliers.map((supplier, index) => (
                    <tr key={supplier.id}>
                      <td>{(page - 1) * (meta.per_page || 15) + index + 1}</td>
                      <td>
                        <strong>{supplier.name}</strong>
                        {supplier.email && <small className="table-subtext">{supplier.email}</small>}
                      </td>
                      <td>{supplier.mobile || '—'}</td>
                      <td>
                        <span>{supplier.gstin || 'No GSTIN'}</span>
                        <small className="table-subtext">{supplier.state || 'Same as business / not known'}</small>
                      </td>
                      <td>
                        <span>{msmeLabels[supplier.msme_type] || msmeLabels.not_known}</span>
                        {supplier.udyam_number && <small className="table-subtext">{supplier.udyam_number}</small>}
                      </td>
                      <td>
                        <span>{supplier.credit_days} days</span>
                        <small className="table-subtext">{supplier.purchases_count} purchases</small>
                      </td>
                      <td className="text-end fw-semibold">{formatMoney(supplier.outstanding_balance)}</td>
                      <td>
                        <div className="table-actions">
                          <button type="button" className="icon-button" onClick={() => setDrawer({ supplier })} aria-label={`Edit ${supplier.name}`} title="Edit supplier">
                            <i className="bx bx-edit-alt" />
                          </button>
                          <button type="button" className="icon-button danger-icon" onClick={() => deleteSupplier(supplier)} aria-label={`Delete ${supplier.name}`} title="Delete supplier">
                            <i className="bx bx-trash" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="pagination-bar">
              <span>Page {meta.current_page} of {meta.last_page}</span>
              <div>
                <button type="button" className="btn btn-outline-secondary btn-sm" disabled={page <= 1} onClick={() => changePage(page - 1)}>Previous</button>
                <button type="button" className="btn btn-outline-secondary btn-sm ms-2" disabled={page >= meta.last_page} onClick={() => changePage(page + 1)}>Next</button>
              </div>
            </div>
          </>
        )}
      </section>

      {drawer && (
        <SupplierFormDrawer
          key={drawer.supplier?.id ?? 'new'}
          supplier={drawer.supplier}
          onClose={() => setDrawer(null)}
          onSaved={handleSaved}
        />
      )}
    </section>
  );
}
