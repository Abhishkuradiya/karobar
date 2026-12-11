import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import api from '../api/axios';
import MessageBanner from '../components/MessageBanner';
import { formatDate, formatMoney, getErrorMessage } from '../utils/format';
import PaginationControls from '../components/PaginationControls';
import { useFeedback } from '../context/FeedbackContext';
import { useVoiceCommandHandler } from '../context/VoiceCommandContext';
import { matchesVoiceReference } from '../utils/voiceReferences';
import { voiceSearchContexts } from '../utils/voiceSearchContexts';
import { readVoiceSearchCommand } from '../utils/voiceSearchCommand';

const emptyMeta = { current_page: 1, last_page: 1, total: 0 };
const paymentLabels = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  bank: 'Bank',
  credit: 'Credit',
};

export default function PurchasesPage() {
  const { confirm } = useFeedback();
  const location = useLocation();
  const navigate = useNavigate();
  const [purchases, setPurchases] = useState([]);
  const [meta, setMeta] = useState(emptyMeta);
  const [filters, setFilters] = useState({ searchInput: '', search: '', fromInput: '', toInput: '', from: '', to: '', payment_method: '' });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(() => location.state?.notice || '');

  useEffect(() => {
    if (!location.state?.notice) return;
    navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
  }, [location.pathname, location.search, location.state, navigate]);

  const fetchPurchases = useCallback(() => api.get('/purchases', {
    params: {
      from: filters.from || undefined,
      to: filters.to || undefined,
      search: filters.search || undefined,
      payment_method: filters.payment_method || undefined,
      page,
      per_page: 15,
    },
  }), [filters.from, filters.payment_method, filters.to, filters.search, page]);

  const applyPurchaseResponse = (response) => {
    setPurchases(response.data.data);
    setMeta(response.data.meta);
  };

  const loadPurchases = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      applyPurchaseResponse(await fetchPurchases());
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Could not load purchases.'));
    } finally {
      setLoading(false);
    }
  }, [fetchPurchases]);

  useEffect(() => {
    let active = true;
    fetchPurchases()
      .then((response) => {
        if (active) applyPurchaseResponse(response);
      })
      .catch((requestError) => {
        if (active) setError(getErrorMessage(requestError, 'Could not load purchases.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [fetchPurchases]);

  const updateFilter = (event) => {
    const { name, value } = event.target;
    setFilters((current) => ({ ...current, [name]: value }));
  };

  const applyFilters = (event) => {
    event.preventDefault();
    setLoading(true);
    setError('');
    setPage(1);
    setFilters((current) => ({
      ...current,
      from: current.fromInput,
      to: current.toInput,
      search: current.searchInput.trim(),
    }));
  };

  const changePage = (nextPage) => {
    setLoading(true);
    setError('');
    setPage(nextPage);
  };

  const voidPurchase = async (purchase) => {
    if (!await confirm({ title: 'Void this purchase?', message: `${purchase.purchase_number} will be reversed with a journal entry.`, confirmLabel: 'Void purchase' })) return;

    setNotice('');
    setError('');
    try {
      await api.delete(`/purchases/${purchase.id}`);
      setNotice(`${purchase.purchase_number} was voided and its journal entry reversed.`);
      await loadPurchases();
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Could not void this purchase.'));
    }
  };

  const handleVoiceCommand = async (intent) => {
    if (intent.intent === 'search-current-page') {
      const command = readVoiceSearchCommand(intent, ['payment_method', 'from', 'to']);
      if (!command) {
        setError('I could not match that request to the purchases register search fields.');
        return;
      }
      setLoading(true);
      setError('');
      setPage(1);
      setFilters((current) => ({
        ...current,
        searchInput: command.search,
        search: command.search,
        payment_method: command.filters.payment_method || '',
        fromInput: command.filters.from || '',
        toInput: command.filters.to || '',
        from: command.filters.from || '',
        to: command.filters.to || '',
      }));
      return;
    }
    if (intent.intent === 'view-purchases') {
      navigate('/purchases');
      return;
    }
    if (intent.intent === 'new-purchase') {
      navigate('/purchases/new');
      return;
    }
    if (intent.intent !== 'edit-purchase') return;
    if (!intent.reference) {
      setError('Please say the purchase number, for example “edit purchase PUR0001”.');
      return;
    }
    try {
      const response = await api.get('/purchases', { params: { search: intent.reference, per_page: 50 } });
      const match = response.data.data?.find((purchase) => matchesVoiceReference(purchase.purchase_number, intent.reference));
      if (!match) {
        setError(`Purchase ${intent.reference} was not found in this business.`);
        return;
      }
      navigate(`/purchases/${match.id}/edit`);
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Could not find that purchase.'));
    }
  };
  useVoiceCommandHandler(handleVoiceCommand, voiceSearchContexts.purchases);

  return (
    <section className="page-stack">
      <div className="page-heading">
        <div>
          <span className="eyebrow">SUPPLIER BILLS & INPUT TAX</span>
          <h1>Purchases</h1>
          <p>Record supplier bills and keep GST, payments and payables in sync.</p>
        </div>
        <div className="page-actions"><Link className="btn btn-primary" to="/purchases/new"><i className="bx bx-plus me-1" /> New purchase</Link></div>
      </div>

      <MessageBanner message={notice} onDismiss={() => setNotice('')} />
      <MessageBanner message={error} type="error" onDismiss={() => setError('')} />

      <div className="purchase-filter-row">
        <form className="sales-filter-form" onSubmit={applyFilters}>
            <label className="search-box purchase-search-box">
              <i className="bx bx-search" />
              <input aria-label="Search purchases" name="searchInput" value={filters.searchInput} onChange={updateFilter} placeholder="Search purchase, supplier or item" />
            </label>
            <label className="compact-field">
            <span>From</span>
            <input aria-label="From date" type="date" name="fromInput" value={filters.fromInput} onChange={updateFilter} />
          </label>
          <label className="compact-field">
            <span>To</span>
            <input aria-label="To date" type="date" name="toInput" value={filters.toInput} onChange={updateFilter} />
          </label>
          <label className="compact-field">
            <span>Payment</span>
            <select aria-label="Filter purchases by payment mode" name="payment_method" value={filters.payment_method} onChange={updateFilter}>
              <option value="">All modes</option>
              {Object.entries(paymentLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <button type="submit" className="btn btn-outline-secondary btn-sm">Apply</button>
        </form>
        <span className="muted-copy">{meta.total} recorded {meta.total === 1 ? 'purchase' : 'purchases'}</span>
      </div>

      <section className="data-card">
        {loading ? (
          <div className="loading-state"><span className="spinner-border spinner-border-sm text-primary" /> Loading purchases…</div>
        ) : purchases.length === 0 ? (
          <div className="empty-state">
            <span className="empty-state-icon"><i className="bx bx-file" /></span>
            <h3>{filters.search || filters.from || filters.to || filters.payment_method ? 'No purchases match these filters' : 'No purchases yet'}</h3>
            <p>Record supplier bills — input GST and supplier balances update automatically.</p>
            {!filters.search && !filters.from && !filters.to && !filters.payment_method && <Link className="btn btn-primary" to="/purchases/new">Record your first purchase</Link>}
          </div>
        ) : (
          <>
            <div className="table-responsive">
              <table className="business-table">
                <thead>
                  <tr>
                    <th>S.No.</th><th>Purchase</th>
                    <th>Date</th>
                    <th>Supplier / bill</th>
                    <th>Paid by</th>
                    <th className="text-end">Total</th>
                    <th className="text-end">Due</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {purchases.map((purchase, index) => (
                    <tr key={purchase.id}>
                      <td>{(page - 1) * (meta.per_page || 15) + index + 1}</td>
                      <td>
                        <Link className="table-primary-link" to={`/purchases/${purchase.id}/edit`}>{purchase.purchase_number}</Link>
                        <small className="table-subtext">{purchase.items.length} {purchase.items.length === 1 ? 'item' : 'items'}</small>
                      </td>
                      <td>{formatDate(purchase.purchase_date)}</td>
                      <td>
                        <span>{purchase.supplier?.name || purchase.supplier_name_snapshot}</span>
                        <small className="table-subtext">{purchase.supplier_bill_number || 'No supplier bill number'}</small>
                      </td>
                      <td><span className={`payment-badge payment-${purchase.payment_method}`}>{paymentLabels[purchase.payment_method]}</span></td>
                      <td className="text-end fw-semibold">{formatMoney(purchase.total)}</td>
                      <td className="text-end">
                        {Number(purchase.balance_due) > 0
                          ? <span className="due-amount">{formatMoney(purchase.balance_due)}</span>
                          : <span className="settled-label">Paid</span>}
                      </td>
                      <td>
                        <div className="table-actions">
                          <Link className="icon-button" to={`/purchases/${purchase.id}/edit`} aria-label={`Edit ${purchase.purchase_number}`} title="Edit purchase">
                            <i className="bx bx-edit-alt" />
                          </Link>
                          <button type="button" className="icon-button danger-icon" onClick={() => voidPurchase(purchase)} aria-label={`Void ${purchase.purchase_number}`} title="Void purchase">
                            <i className="bx bx-trash" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationControls page={page} meta={meta} onChange={changePage} />
          </>
        )}
      </section>
    </section>
  );
}
