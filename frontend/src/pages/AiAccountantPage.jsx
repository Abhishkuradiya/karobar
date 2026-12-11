import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import api from '../api/axios';
import { resolveVoiceCommand } from '../api/voiceCommand';
import { createBrowserSpeechRecognition } from '../utils/browserSpeechRecognition';
import { voiceCommandRoutes } from '../utils/voiceCommandRoutes';
import { useFeedback } from '../context/FeedbackContext';
import { getErrorMessage } from '../utils/format';
import { indiaStates } from '../utils/indiaStates';
import { prepareClientAttachment } from '../utils/documentAttachment';
import MessageBanner from '../components/MessageBanner';
import '../business.css';
import './ai-accountant.css';

const MAX_CHAT_HISTORY = 100;
const CHAT_HISTORY_WARNING_THRESHOLD = 90;

function localTodayDate() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

const prompts = [
  'Aaj ka update batao', 'Koi galti ya suggestion?', 'Kaun sabse late paise deta hai?',
  'Month-end checklist batao', 'Sharma ko 25 hazaar ka maal becha, cash liya',
  'Aaj ki sale kitni hui?', 'Is mahine ka profit kitna hai?', 'Show my balance sheet',
];
const expenseCategories = ['rent', 'electricity', 'salary', 'fuel', 'transport', 'internet', 'office_expenses', 'repairs', 'advertising', 'travel', 'bank_charges', 'miscellaneous', 'insurance', 'telephone', 'maintenance', 'professional_fees', 'packaging', 'taxes_licenses', 'other'];
const navigationRequestPattern = /\b(?:open|navigate|go(?:\s+to)?|take me to|page|form|screen|module|section|kholo|khol(?:\s+do|\s+na)?)\b|(?:खोल|दिखाओ|दिखाना|दिखा|जाओ|पेज|फॉर्म|स्क्रीन|मॉड्यूल|सेक्शन)/iu;
const navigationTargetPattern = /\b(?:page|form|screen|module|section)\b|(?:पेज|फॉर्म|स्क्रीन|मॉड्यूल|सेक्शन)/iu;
const transactionRequestPattern = /\b(?:bech[a-z]*|sold|sell[a-z]*|kharid[a-z]*|purchase|bought|buy[a-z]*|expense|kharcha)\b|(?:बेच|खरीद|खर्च)\p{L}*/iu;

function validateProposal(action) {
  const payload = action?.payload || {};
  if (action.type === 'product') {
    if (!String(payload.name || '').trim()) return 'Enter a product or service name.';
    if (!payload.category_id) return 'Select a category for this product or service.';
    if (!['pcs', 'kg', 'g', 'l', 'ml', 'm', 'box', 'set', 'hr', 'day'].includes(payload.unit_code)) return 'Select a valid unit.';
    if (![0, 0.25, 3, 5, 12, 18, 28, 40].includes(Number(payload.gst_rate))) return 'Select a supported GST rate.';
    if (Number(payload.opening_quantity || 0) > 0 && Number(payload.opening_unit_cost || 0) < 0) return 'Enter a valid opening unit cost.';
    return '';
  }
  if (action.type === 'customer' || action.type === 'supplier') {
    if (!String(payload.name || '').trim()) return `${action.type === 'customer' ? 'Customer' : 'Supplier'} name is required.`;
    if (payload.mobile && !/^\d{10}$/.test(String(payload.mobile))) return 'Enter a valid 10-digit mobile number.';
    if (payload.email && !/^\S+@\S+\.\S+$/.test(String(payload.email))) return 'Enter a valid email address.';
    if (payload.gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(String(payload.gstin).toUpperCase())) return 'Enter a valid 15-character GSTIN.';
    if (action.type === 'supplier' && payload.udyam_number && !/^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/.test(String(payload.udyam_number).toUpperCase())) return 'Enter a valid Udyam number (e.g. UDYAM-MH-01-0001234).';
    if (Number(payload.credit_days) < 0) return 'Credit days cannot be negative.';
    return '';
  }
  if (!payload.payment_method) return 'Select a payment mode.';
  if (payload.payment_method === 'bank' && !payload.bank_account_id) return 'Select the bank account used for this entry.';
  if (action.type === 'sale' && payload.payment_method === 'credit' && !payload.customer_id) return 'Select a customer for a credit sale.';
  if (action.type === 'sale' && payload.customer_name && !payload.customer_id) return 'Select the mentioned customer or add them before confirming the sale.';
  if (action.type === 'purchase' && payload.payment_method === 'credit' && !payload.supplier_id) return 'Select a supplier for a credit purchase.';
  if (action.type === 'purchase' && payload.supplier_name && !payload.supplier_id) return 'Select the mentioned supplier or add them before confirming the purchase.';
  if (action.type === 'purchase' && payload.reverse_charge && payload.prices_include_gst) return 'Prices cannot include GST when reverse charge is enabled.';
  if (action.type === 'expense') {
    if (!expenseCategories.includes(payload.category)) return 'Select a valid expense category.';
    if (payload.amount === '' || Number(payload.amount) <= 0) return 'Enter the expense amount.';
    return '';
  }
  if (!(payload.sale_date || payload.purchase_date)) return 'Select the transaction date.';
  if (!Array.isArray(payload.items) || payload.items.length === 0) return 'Add at least one item.';
  for (const item of payload.items) {
    if (!String(item.description || '').trim()) return 'Enter a name for every item.';
    if (Number(item.quantity) <= 0) return 'Quantity must be greater than zero.';
    if (item.unit_rate === '' || item.unit_rate === null || item.unit_rate === undefined || Number(item.unit_rate) < 0) return 'Enter the price/rate for every item. The AI will never guess a price.';
    if (Number(item.discount) < 0 || Number(item.discount) > Number(item.quantity) * Number(item.unit_rate)) return 'Discount cannot exceed the item value.';
  }
  return '';
}

function CustomerResolution({ action, lookups, customerMatches, onChange, onCustomerAdded }) {
  const payload = action.payload || {};
  const customerQuery = String(payload.customer_name || '').trim();
  const matchingCustomers = customerMatches || lookups.customers.filter((item) => customerQuery && item.name.toLowerCase().includes(customerQuery.toLowerCase()));
  const [newCustomer, setNewCustomer] = useState({
    name: customerQuery,
    mobile: String(payload.customer_mobile || ''),
    gstin: String(payload.customer_gstin || ''),
    email: String(payload.customer_email || ''),
    state: String(payload.customer_state || ''),
    address: String(payload.customer_address || ''),
  });
  const [addingCustomer, setAddingCustomer] = useState(false);
  const [customerError, setCustomerError] = useState('');
  if (action.type !== 'sale' || !customerQuery || payload.customer_id) return null;
  const addCustomer = async (event) => {
    event.preventDefault();
    const name = newCustomer.name.trim();
    const mobile = newCustomer.mobile.replace(/\D/g, '').slice(-10);
    const gstin = newCustomer.gstin.trim().toUpperCase();
    const email = newCustomer.email.trim();
    const state = newCustomer.state.trim();
    const address = newCustomer.address.trim();
    if (!name) { setCustomerError('Customer name is required.'); return; }
    if (newCustomer.mobile.trim() && !/^\d{10}$/.test(mobile)) { setCustomerError('Enter a valid 10-digit mobile number.'); return; }
    if (gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) { setCustomerError('Enter a valid 15-character GSTIN.'); return; }
    if (email && !/^\S+@\S+\.\S+$/.test(email)) { setCustomerError('Enter a valid email address.'); return; }
    setAddingCustomer(true); setCustomerError('');
    try {
      const { data } = await api.post('/customers', {
        name,
        mobile: mobile || null,
        gstin: gstin || null,
        credit_days: 0,
        credit_limit: null,
        state: state || null,
        email: email || null,
        address: address || null,
      });
      onCustomerAdded(data);
    } catch (error) { setCustomerError(getErrorMessage(error, 'Could not add this customer.')); }
    finally { setAddingCustomer(false); }
  };
  return <section className="ai-customer-resolution ai-customer-resolution-top"><div className="ai-customer-resolution-heading"><strong>Customer mentioned: {customerQuery}</strong><small>{matchingCustomers.length ? 'Select the correct customer or add a new one.' : 'No matching customer found. Add them before confirming the sale.'}</small></div>{matchingCustomers.length > 0 && <div className="ai-customer-matches">{matchingCustomers.map((customer) => <button type="button" key={customer.id} onClick={() => onChange({ ...action, payload: { ...payload, customer_id: customer.id, customer_name: customer.name } })}><span>{customer.name}</span><small>{customer.mobile || 'No mobile saved'}{customer.gstin ? ` · ${customer.gstin}` : ''}</small><i className="bx bx-chevron-right" /></button>)}</div>}<form className="ai-add-customer-form" onSubmit={addCustomer}><label>Customer name<input value={newCustomer.name} onChange={(event) => setNewCustomer((current) => ({ ...current, name: event.target.value }))} placeholder="Customer name" required /></label><label>Mobile<input inputMode="numeric" maxLength="10" value={newCustomer.mobile} onChange={(event) => setNewCustomer((current) => ({ ...current, mobile: event.target.value.replace(/\D/g, '').slice(0, 10) }))} placeholder="10-digit mobile" /></label><label>GSTIN<input value={newCustomer.gstin} maxLength="15" onChange={(event) => setNewCustomer((current) => ({ ...current, gstin: event.target.value.toUpperCase() }))} placeholder="15-character GSTIN" /></label><label>Email<input type="email" value={newCustomer.email} onChange={(event) => setNewCustomer((current) => ({ ...current, email: event.target.value }))} placeholder="Email address" /></label><label>State<select value={newCustomer.state} onChange={(event) => setNewCustomer((current) => ({ ...current, state: event.target.value }))}><option value="">Same as business / not known</option>{indiaStates.map((stateName) => <option key={stateName} value={stateName}>{stateName}</option>)}</select></label><label>Address<input value={newCustomer.address} onChange={(event) => setNewCustomer((current) => ({ ...current, address: event.target.value }))} placeholder="Address" /></label><button type="submit" className="secondary-button" disabled={addingCustomer}>{addingCustomer ? 'Adding…' : 'Add customer'}</button></form>{payload.payment_method !== 'credit' && <button type="button" className="ai-skip-party" onClick={() => onChange({ ...action, payload: { ...payload, customer_id: null, customer_name: null } })}>Record as walk-in customer instead</button>}{customerError && <small className="ai-validation-error">{customerError}</small>}</section>;
}

function SupplierResolution({ action, lookups, supplierMatches, onChange, onSupplierAdded }) {
  const payload = action.payload || {};
  const supplierQuery = String(payload.supplier_name || '').trim();
  const matchingSuppliers = supplierMatches || lookups.suppliers.filter((item) => supplierQuery && item.name.toLowerCase().includes(supplierQuery.toLowerCase()));
  const [newSupplier, setNewSupplier] = useState({
    name: supplierQuery,
    mobile: String(payload.supplier_mobile || ''),
    gstin: String(payload.supplier_gstin || ''),
    email: String(payload.supplier_email || ''),
    state: String(payload.supplier_state || ''),
    address: String(payload.supplier_address || ''),
  });
  const [addingSupplier, setAddingSupplier] = useState(false);
  const [supplierError, setSupplierError] = useState('');
  if (action.type !== 'purchase' || !supplierQuery || payload.supplier_id) return null;
  const addSupplier = async (event) => {
    event.preventDefault();
    const name = newSupplier.name.trim();
    const mobile = newSupplier.mobile.replace(/\D/g, '').slice(-10);
    const gstin = newSupplier.gstin.trim().toUpperCase();
    const email = newSupplier.email.trim();
    const state = newSupplier.state.trim();
    const address = newSupplier.address.trim();
    if (!name) { setSupplierError('Supplier name is required.'); return; }
    if (newSupplier.mobile.trim() && !/^\d{10}$/.test(mobile)) { setSupplierError('Enter a valid 10-digit mobile number.'); return; }
    if (gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) { setSupplierError('Enter a valid 15-character GSTIN.'); return; }
    if (email && !/^\S+@\S+\.\S+$/.test(email)) { setSupplierError('Enter a valid email address.'); return; }
    setAddingSupplier(true); setSupplierError('');
    try {
      const { data } = await api.post('/suppliers', {
        name,
        mobile: mobile || null,
        credit_days: 0,
        msme_type: 'not_known',
        udyam_number: null,
        gstin: gstin || null,
        state: state || null,
        email: email || null,
        address: address || null,
      });
      onSupplierAdded(data);
    } catch (error) { setSupplierError(getErrorMessage(error, 'Could not add this supplier.')); }
    finally { setAddingSupplier(false); }
  };
  return <section className="ai-customer-resolution ai-customer-resolution-top"><div className="ai-customer-resolution-heading"><strong>Supplier mentioned: {supplierQuery}</strong><small>{matchingSuppliers.length ? 'Select the correct supplier or add a new one.' : 'No matching supplier found. Add them before confirming the purchase.'}</small></div>{matchingSuppliers.length > 0 && <div className="ai-customer-matches">{matchingSuppliers.map((supplier) => <button type="button" key={supplier.id} onClick={() => onChange({ ...action, payload: { ...payload, supplier_id: supplier.id, supplier_name: supplier.name } })}><span>{supplier.name}</span><small>{supplier.mobile || 'No mobile saved'}{supplier.gstin ? ` · ${supplier.gstin}` : ''}</small><i className="bx bx-chevron-right" /></button>)}</div>}<form className="ai-add-customer-form" onSubmit={addSupplier}><label>Supplier name<input value={newSupplier.name} onChange={(event) => setNewSupplier((current) => ({ ...current, name: event.target.value }))} placeholder="Supplier name" required /></label><label>Mobile<input inputMode="numeric" maxLength="10" value={newSupplier.mobile} onChange={(event) => setNewSupplier((current) => ({ ...current, mobile: event.target.value.replace(/\D/g, '').slice(0, 10) }))} placeholder="10-digit mobile" /></label><label>GSTIN<input value={newSupplier.gstin} maxLength="15" onChange={(event) => setNewSupplier((current) => ({ ...current, gstin: event.target.value.toUpperCase() }))} placeholder="15-character GSTIN" /></label><label>Email<input type="email" value={newSupplier.email} onChange={(event) => setNewSupplier((current) => ({ ...current, email: event.target.value }))} placeholder="Email address" /></label><label>State<select value={newSupplier.state} onChange={(event) => setNewSupplier((current) => ({ ...current, state: event.target.value }))}><option value="">Same as business / not known</option>{indiaStates.map((stateName) => <option key={stateName} value={stateName}>{stateName}</option>)}</select></label><label>Address<input value={newSupplier.address} onChange={(event) => setNewSupplier((current) => ({ ...current, address: event.target.value }))} placeholder="Address" /></label><button type="submit" className="secondary-button" disabled={addingSupplier}>{addingSupplier ? 'Adding…' : 'Add supplier'}</button></form>{payload.payment_method !== 'credit' && <button type="button" className="ai-skip-party" onClick={() => onChange({ ...action, payload: { ...payload, supplier_id: null, supplier_name: null } })}>Continue without saving supplier</button>}{supplierError && <small className="ai-validation-error">{supplierError}</small>}</section>;
}

function ProposalCard({ action, onChange, onConfirm, onCancel, busy, lookups }) {
  const payload = action.payload || {};
  const isProduct = action.type === 'product';
  const isExpense = action.type === 'expense';
  const dateKey = action.type === 'sale' ? 'sale_date' : action.type === 'purchase' ? 'purchase_date' : 'expense_date';
  const items = Array.isArray(payload.items) && payload.items.length ? payload.items : [{ description: '', quantity: '', unit_rate: '', gst_rate: 0, discount: 0 }];
  const update = (key, value) => onChange({ ...action, payload: { ...payload, [key]: value } });
  const updateItem = (index, key, value) => onChange({ ...action, payload: { ...payload, items: items.map((item, itemIndex) => itemIndex === index ? { ...item, [key]: value } : item) } });
  const updateProduct = (index, productId) => { const product = lookups.products.find((item) => String(item.id) === String(productId)); onChange({ ...action, payload: { ...payload, items: items.map((item, itemIndex) => itemIndex === index ? { ...item, product_id: productId, ...(product ? { description: product.name, unit_rate: action.type === 'purchase' ? product.purchase_price : product.selling_price, gst_rate: product.gst_rate, hsn_sac: product.hsn_sac || '' } : {}) } : item) } }); };
  const addItem = () => onChange({ ...action, payload: { ...payload, items: [...items, { description: '', quantity: 1, unit_rate: '', gst_rate: 0, discount: 0 }] } });
  const removeItem = (index) => onChange({ ...action, payload: { ...payload, items: items.filter((_, itemIndex) => itemIndex !== index) } });
  const total = isExpense
    ? Number(payload.amount || 0) * (1 + Number(payload.gst_rate || 0) / 100)
    : items.reduce((sum, item) => {
      const gross = (Number(item.quantity) || 0) * (Number(item.unit_rate ?? item.unit_price) || 0);
      const afterDiscount = Math.max(0, gross - (Number(item.discount) || 0));
      const gstRate = Number(item.gst_rate) || 0;
      const lineTotal = (payload.prices_include_gst || (action.type === 'sale' && payload.export_under_lut))
        ? afterDiscount
        : afterDiscount + (afterDiscount * gstRate / 100);
      return sum + lineTotal;
    }, 0);

  if (isProduct) return <div className="ai-proposal-card ai-product-proposal"><div className="ai-proposal-heading"><div><span className="eyebrow">PRODUCT · NEEDS REVIEW</span><strong>Add product or service</strong></div><i className="bx bx-cube" /></div><div className="ai-product-form-grid"><label className="ai-wide-field">Product or service name<input required value={payload.name || ''} onChange={(event) => update('name', event.target.value)} placeholder="e.g. Washing machine" /></label><label>SKU<input value={payload.sku || ''} onChange={(event) => update('sku', event.target.value.toUpperCase())} placeholder="Auto: SKU0000001" /></label><label>Barcode<input value={payload.barcode || ''} onChange={(event) => update('barcode', event.target.value)} /></label><label>HSN / SAC<input value={payload.hsn_sac || ''} onChange={(event) => update('hsn_sac', event.target.value)} /></label><label>Category<select required value={payload.category_id || ''} onChange={(event) => update('category_id', event.target.value ? Number(event.target.value) : null)}><option value="">Select category</option>{(lookups.categories || []).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label><label>Unit<select value={payload.unit_code || 'pcs'} onChange={(event) => update('unit_code', event.target.value)}>{[['pcs', 'Pieces'], ['kg', 'Kilograms'], ['g', 'Grams'], ['l', 'Litres'], ['ml', 'Millilitres'], ['m', 'Metres'], ['box', 'Boxes'], ['set', 'Sets'], ['hr', 'Hours'], ['day', 'Days']].map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label><label>GST rate<select value={payload.gst_rate ?? 0} onChange={(event) => update('gst_rate', Number(event.target.value))}>{[0, 0.25, 3, 5, 12, 18, 28, 40].map((rate) => <option key={rate} value={rate}>{rate}%</option>)}</select></label><label>Purchase price<input type="number" min="0" step="0.01" value={payload.purchase_price ?? ''} onChange={(event) => update('purchase_price', event.target.value)} /></label><label>Selling price<input type="number" min="0" step="0.01" value={payload.selling_price ?? ''} onChange={(event) => update('selling_price', event.target.value)} /></label><label>Low-stock alert<input type="number" min="0" step="0.001" value={payload.low_stock_threshold ?? ''} onChange={(event) => update('low_stock_threshold', event.target.value)} /></label></div><div className="ai-options-row"><label><input type="checkbox" checked={payload.is_service !== false && Boolean(payload.is_service)} onChange={(event) => onChange({ ...action, payload: { ...payload, is_service: event.target.checked, track_stock: event.target.checked ? false : payload.track_stock } })} /> This is a service</label><label><input type="checkbox" checked={Boolean(payload.track_stock) && !payload.is_service} disabled={Boolean(payload.is_service)} onChange={(event) => update('track_stock', event.target.checked)} /> Track stock</label><label><input type="checkbox" checked={Boolean(payload.batch_tracking)} onChange={(event) => update('batch_tracking', event.target.checked)} /> Track batches</label></div>{payload.track_stock && !payload.is_service && <div className="ai-opening-stock"><strong>Opening stock</strong><div className="ai-product-form-grid"><label>Quantity on hand<input type="number" min="0" step="0.001" value={payload.opening_quantity ?? ''} onChange={(event) => update('opening_quantity', event.target.value)} /></label><label>Unit cost<input type="number" min="0" step="0.01" value={payload.opening_unit_cost ?? ''} onChange={(event) => update('opening_unit_cost', event.target.value)} /></label><label>Batch number<input value={payload.opening_batch_number || ''} onChange={(event) => update('opening_batch_number', event.target.value)} /></label><label>Expiry date<input type="date" value={payload.opening_expiry_date || ''} onChange={(event) => update('opening_expiry_date', event.target.value)} /></label></div></div>}<div className="ai-proposal-footer"><span>Unknown fields can be completed before saving.</span><div><button type="button" className="secondary-button" onClick={onCancel}>× Cancel</button><button type="button" className="primary-button" onClick={onConfirm} disabled={busy}>✓ Save product</button></div></div></div>;

  if (action.type === 'customer' || action.type === 'supplier') {
    const isCustomer = action.type === 'customer';
    const msmeValue = ['not_known', 'micro', 'small', 'medium'].includes(payload.msme_type) ? payload.msme_type : 'not_known';
    return <div className="ai-proposal-card ai-contact-proposal"><div className="ai-proposal-heading"><div><span className="eyebrow">{action.type.toUpperCase()} · NEEDS REVIEW</span><strong>{action.operation === 'update' ? 'Update' : 'Add'} {isCustomer ? 'customer' : 'supplier'}</strong></div><i className={`bx ${isCustomer ? 'bx-user-plus' : 'bx-store'}`} /></div><div className="ai-product-form-grid"><label className="ai-wide-field">{isCustomer ? 'Customer' : 'Supplier'} name<input required value={payload.name || ''} onChange={(event) => update('name', event.target.value)} placeholder={`Enter ${isCustomer ? 'customer' : 'supplier'} name`} /></label><label>Mobile<input inputMode="numeric" maxLength="10" value={payload.mobile || ''} onChange={(event) => update('mobile', event.target.value.replace(/\D/g, '').slice(0, 10))} placeholder="10-digit mobile" /></label><label>Email<input type="email" value={payload.email || ''} onChange={(event) => update('email', event.target.value)} placeholder="Email address" /></label><label>Credit days<input type="number" min="0" max={!isCustomer && ['micro', 'small'].includes(msmeValue) ? '45' : '3650'} value={payload.credit_days ?? 0} onChange={(event) => update('credit_days', event.target.value)} /></label>{isCustomer && <label>Credit limit (₹)<input type="number" min="0" step="0.01" value={payload.credit_limit ?? ''} onChange={(event) => update('credit_limit', event.target.value)} placeholder="No limit" /></label>}<label>GSTIN<input maxLength="15" value={payload.gstin || ''} onChange={(event) => update('gstin', event.target.value.toUpperCase())} placeholder="15-character GSTIN" /></label>{!isCustomer && <><label>MSME type<select value={msmeValue} onChange={(event) => update('msme_type', event.target.value)}><option value="not_known">Not MSME / not known</option><option value="micro">Micro</option><option value="small">Small</option><option value="medium">Medium</option></select></label><label>Udyam number<input maxLength="30" value={payload.udyam_number || ''} onChange={(event) => update('udyam_number', event.target.value.toUpperCase())} placeholder="UDYAM-XX-00-0000000" /></label></>}<label>State<select value={payload.state || ''} onChange={(event) => update('state', event.target.value)}><option value="">Same as business / not known</option>{indiaStates.map((stateName) => <option key={stateName} value={stateName}>{stateName}</option>)}</select></label><label className="ai-wide-field">Address<input value={payload.address || ''} onChange={(event) => update('address', event.target.value)} placeholder="Address" /></label></div><div className="ai-proposal-footer"><span>Review the details before saving.</span><div><button type="button" className="secondary-button" onClick={onCancel}>× Cancel</button><button type="button" className="primary-button" onClick={onConfirm} disabled={busy}>✓ Save {isCustomer ? 'customer' : 'supplier'}</button></div></div></div>;
  }

  return <div className="ai-proposal-card">
    <div className="ai-proposal-heading"><div><span className="eyebrow">{action.type.toUpperCase()} · NEEDS REVIEW</span><strong>{action.type === 'sale' ? 'Sale' : action.type === 'purchase' ? 'Purchase' : 'Expense'} · {isExpense ? (payload.category || 'Uncategorised') : (action.type === 'sale' ? (payload.customer_name || 'Walk-in customer') : (payload.supplier_name || 'No supplier'))}</strong></div><i className="bx bx-edit-alt" /></div>
    <div className="ai-proposal-grid">
      <label>Date<input type="date" value={payload[dateKey] || localTodayDate()} onChange={(event) => update(dateKey, event.target.value)} /></label>
      {!isExpense && <label>{action.type === 'sale' ? 'Customer' : 'Supplier'}{action.type === 'sale' ? <select value={payload.customer_id || ''} onChange={(event) => { const selected = lookups.customers.find((item) => String(item.id) === event.target.value); onChange({ ...action, payload: { ...payload, customer_id: event.target.value ? Number(event.target.value) : null, customer_name: selected?.name || payload.customer_name || null } }); }}><option value="">Walk-in customer</option>{lookups.customers.map((item) => <option key={item.id} value={item.id}>{item.name}{item.mobile ? ` · ${item.mobile}` : ''}</option>)}</select> : <select value={payload.supplier_id || ''} onChange={(event) => { const selected = lookups.suppliers.find((item) => String(item.id) === event.target.value); onChange({ ...action, payload: { ...payload, supplier_id: event.target.value ? Number(event.target.value) : null, supplier_name: selected?.name || payload.supplier_name || null } }); }}><option value="">Select supplier</option>{lookups.suppliers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>}</label>}
      {action.type === 'purchase' && <><label>Supplier bill no.<input value={payload.supplier_bill_number || ''} onChange={(event) => update('supplier_bill_number', event.target.value)} placeholder="Supplier bill number" /></label><label>Bill date<input type="date" value={payload.supplier_bill_date || ''} onChange={(event) => update('supplier_bill_date', event.target.value)} /></label></>}
    </div>
    <div className="ai-payment-row"><span>Payment mode</span><div>{(isExpense ? ['cash', 'upi', 'bank', 'card', 'unpaid'] : ['cash', 'upi', 'card', 'bank', 'credit']).map((method) => <button type="button" className={payload.payment_method === method ? 'selected' : ''} key={method} onClick={() => update('payment_method', method)}>{method === 'credit' ? 'Credit (udhaar)' : method.charAt(0).toUpperCase() + method.slice(1)}</button>)}</div></div>
    {payload.payment_method === 'bank' && <label className="ai-bank-field">Bank account<select value={payload.bank_account_id || ''} onChange={(event) => update('bank_account_id', event.target.value ? Number(event.target.value) : null)}><option value="">Select bank account</option>{lookups.bankAccounts.map((item) => <option key={item.id} value={item.id}>{item.name}{item.bank_name ? ` · ${item.bank_name}` : ''}</option>)}</select></label>}
    {isExpense ? <div className="ai-expense-fields"><label>Category<select value={payload.category || 'other'} onChange={(event) => update('category', event.target.value)}>{expenseCategories.map((category) => <option key={category} value={category}>{category.replaceAll('_', ' ')}</option>)}</select></label><label>Supplier<select value={payload.supplier_id || ''} onChange={(event) => update('supplier_id', event.target.value ? Number(event.target.value) : null)}><option value="">No supplier</option>{lookups.suppliers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>Amount (₹)<input type="number" min="0" step="0.01" value={payload.amount ?? ''} onChange={(event) => update('amount', event.target.value)} /></label><label>GST %<select value={payload.gst_rate ?? 0} onChange={(event) => update('gst_rate', Number(event.target.value))}><option value="0">0%</option><option value="5">5%</option><option value="12">12%</option><option value="18">18%</option><option value="28">28%</option></select></label><label className="ai-wide-field">Note<input value={payload.note || ''} onChange={(event) => update('note', event.target.value)} placeholder="Add a note" /></label></div> : <div className="ai-items-box">{items.map((item, index) => <div className="ai-item-group" key={index}><label className="ai-product-select">Product from inventory<select value={item.product_id || ''} onChange={(event) => updateProduct(index, event.target.value)}><option value="">Choose product or enter below</option>{lookups.products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></label><div className="ai-item-row"><label>Item name<input value={item.description || ''} onChange={(event) => updateItem(index, 'description', event.target.value)} placeholder="e.g. Washing machine" /></label><label>Quantity<input type="number" min="0" step="0.001" value={item.quantity ?? ''} onChange={(event) => updateItem(index, 'quantity', event.target.value)} /></label><label>Unit rate (₹)<input type="number" min="0" step="0.01" value={item.unit_rate ?? item.unit_price ?? ''} onChange={(event) => updateItem(index, 'unit_rate', event.target.value)} placeholder="Enter price" /></label><button type="button" onClick={() => removeItem(index)} disabled={items.length === 1} aria-label="Remove item">×</button></div><div className="ai-item-extra"><label>GST %<select value={item.gst_rate ?? 0} onChange={(event) => updateItem(index, 'gst_rate', Number(event.target.value))}>{[0, 0.25, 3, 5, 12, 18, 28, 40].map((rate) => <option key={rate} value={rate}>{rate}%</option>)}</select></label><label>Discount<input type="number" min="0" step="0.01" value={item.discount ?? 0} onChange={(event) => updateItem(index, 'discount', event.target.value)} /></label><label>HSN/SAC<input value={item.hsn_sac || ''} onChange={(event) => updateItem(index, 'hsn_sac', event.target.value)} /></label>{action.type === 'purchase' && lookups.products.find((product) => String(product.id) === String(item.product_id))?.batch_tracking && <><label>Batch no.<input value={item.batch_number || ''} onChange={(event) => updateItem(index, 'batch_number', event.target.value)} /></label><label>Expiry<input type="date" value={item.expiry_date || ''} onChange={(event) => updateItem(index, 'expiry_date', event.target.value)} /></label></>}</div></div>)}<button type="button" className="ai-add-item" onClick={addItem}>＋ Add item</button></div>}
    <div className="ai-options-row">{!isExpense && <label><input type="checkbox" checked={Boolean(payload.prices_include_gst)} disabled={action.type === 'purchase' && Boolean(payload.reverse_charge)} onChange={(event) => update('prices_include_gst', event.target.checked)} /> Prices include GST</label>}{action.type === 'sale' && <label><input type="checkbox" checked={Boolean(payload.export_under_lut)} onChange={(event) => update('export_under_lut', event.target.checked)} /> Export under LUT</label>}{(action.type === 'purchase' || (isExpense && Number(payload.gst_rate) > 0)) && <label><input type="checkbox" checked={Boolean(payload.claim_input_tax_credit)} onChange={(event) => update('claim_input_tax_credit', event.target.checked)} /> Claim input GST</label>}{action.type === 'purchase' && <label><input type="checkbox" checked={Boolean(payload.reverse_charge)} onChange={(event) => onChange({ ...action, payload: { ...payload, reverse_charge: event.target.checked, prices_include_gst: event.target.checked ? false : payload.prices_include_gst } })} /> Reverse charge</label>}</div>
    {!isExpense && <label className="ai-notes-field">Notes<input value={payload.notes || ''} onChange={(event) => update('notes', event.target.value)} placeholder="Add a note" /></label>}
    <div className="ai-proposal-footer"><span>{total > 0 ? `Estimated total ₹${total.toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : 'Needs: amount, payment mode'}</span><div><button type="button" className="secondary-button" onClick={onCancel}>× Cancel</button><button type="button" className="primary-button" onClick={onConfirm} disabled={busy || total <= 0}>✓ Confirm</button></div></div>
  </div>;
}
export default function AiAccountantPage() {
  const navigate = useNavigate();
  const { activeBusiness } = useAuth();
  const { confirm: confirmDialog } = useFeedback();
  const [settings, setSettings] = useState(null);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsError, setSettingsError] = useState('');
  const [conversations, setConversations] = useState([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [conversationId, setConversationId] = useState(null);
  const [lookups, setLookups] = useState({ customers: [], suppliers: [], products: [], bankAccounts: [], categories: [] });
  const [customerMatches, setCustomerMatches] = useState([]);
  const [supplierMatches, setSupplierMatches] = useState(null);
  const [input, setInput] = useState('');
  const [hearing, setHearing] = useState('');
  const [attachment, setAttachment] = useState(null);
  const [preparingAttachment, setPreparingAttachment] = useState(false);
  const [messages, setMessages] = useState([]);
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [proposalError, setProposalError] = useState('');
  const fileRef = useRef(null);
  const recognitionRef = useRef(null);
  const recognitionInstanceRef = useRef(null);
  const discardTranscriptRef = useRef(false);
  const voiceInputRef = useRef(false);
  const busyRef = useRef(false);
  const hearingRef = useRef('');
  const mountedRef = useRef(true);
  const sendLatestRef = useRef(null);

  useEffect(() => {
    setMessages([]); setPending(null); setConversationId(null); setError(''); setWarning('');
    setSettingsLoading(true);
    setSettingsError('');
    Promise.all([api.get('/ai-accountant/settings'), api.get('/ai-accountant/conversations'), api.get('/customers', { params: { per_page: 50 } }), api.get('/suppliers', { params: { per_page: 50 } }), api.get('/inventory/products', { params: { per_page: 50 } }), api.get('/inventory/categories'), api.get('/banking/accounts')]).then(([settingsResponse, conversationsResponse, customersResponse, suppliersResponse, productsResponse, categoriesResponse, banksResponse]) => { setSettings(settingsResponse.data); setConversations(conversationsResponse.data.data || []); setLookups({ customers: customersResponse.data.data || [], suppliers: suppliersResponse.data.data || [], products: productsResponse.data.data || [], categories: categoriesResponse.data.data || [], bankAccounts: banksResponse.data.data || [] }); }).catch((requestError) => setSettingsError(getErrorMessage(requestError, 'Could not load the AI Accountant. Please try again.'))).finally(() => setSettingsLoading(false));
  }, [activeBusiness?.id]);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; recognitionRef.current?.abort(); };
  }, []);
  useEffect(() => {
    const query = pending?.type === 'sale' ? String(pending.payload?.customer_name || '').trim() : '';
    if (!query) { setCustomerMatches([]); return undefined; }
    let active = true;
    api.get('/customers', { params: { search: query, per_page: 50 } }).then(({ data }) => { if (active) setCustomerMatches(data.data || []); }).catch(() => { if (active) setCustomerMatches([]); });
    return () => { active = false; };
  }, [pending?.type, pending?.payload?.customer_name]);
  useEffect(() => {
    const query = pending?.type === 'purchase' ? String(pending.payload?.supplier_name || '').trim() : '';
    if (!query) { setSupplierMatches(null); return undefined; }
    let active = true;
    api.get('/suppliers', { params: { search: query, per_page: 50 } })
      .then(({ data }) => { if (active) setSupplierMatches(data.data || []); })
      .catch((requestError) => { if (active) { setSupplierMatches(null); setError(getErrorMessage(requestError, 'Could not search suppliers.')); } });
    return () => { active = false; };
  }, [pending?.type, pending?.payload?.supplier_name]);

  const startNewChat = () => {
    if (recognitionRef.current) {
      discardTranscriptRef.current = true;
      recognitionRef.current.abort();
      recognitionRef.current = null;
      recognitionInstanceRef.current = null;
    } else {
      discardTranscriptRef.current = false;
      setStopping(false);
    }
    setListening(false);
    setInput('');
    voiceInputRef.current = false;
    hearingRef.current = '';
    setHearing('');
    setConversationId(null); setMessages([]); setPending(null); setProposalError(''); setError(''); setWarning(''); setHistoryOpen(false);
  };
  const openConversation = async (id) => { try { const { data } = await api.get(`/ai-accountant/conversations/${id}`); const loaded = data.messages || []; setConversationId(data.id); setMessages(loaded.map((message) => ({ role: message.role, content: message.content, action: message.action }))); const lastAction = [...loaded].reverse().find((message) => message.role === 'assistant' && message.action)?.action; setPending(lastAction || null); setHistoryOpen(false); } catch { setError('Could not open this conversation.'); } };
  const deleteConversation = async (id) => { if (!await confirmDialog({ title: 'Delete chat history?', message: 'This conversation will be permanently removed.', confirmLabel: 'Delete chat' })) return; try { await api.delete(`/ai-accountant/conversations/${id}`); setConversations((items) => items.filter((item) => item.id !== id)); if (conversationId === id) startNewChat(); } catch { setError('Could not delete this conversation.'); } };

  const send = async (value = input, { forceModel = false } = {}) => {
    const rawMessage = value.trim();
    const activeAttachment = attachment;
    if ((!rawMessage && !activeAttachment) || busy || busyRef.current || preparingAttachment) return;
    if (!activeAttachment
      && navigationRequestPattern.test(rawMessage)
      && (!transactionRequestPattern.test(rawMessage) || navigationTargetPattern.test(rawMessage))) {
      busyRef.current = true;
      setBusy(true);
      setError('');
      try {
        const intent = await resolveVoiceCommand(rawMessage);
        const route = voiceCommandRoutes[intent.intent];
        if (route) {
          navigate(route);
          return;
        }
        setError(intent.intent === 'unknown'
          ? 'I could not find that page or form. Try naming a page or form available in your account.'
          : 'That page or form cannot be opened from this command.');
        return;
      } catch (requestError) {
        setError(requestError?.response?.data?.message || 'Voice command service is unavailable. Please try again.');
        return;
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    }
    const displayMessage = activeAttachment
      ? `${rawMessage ? `${rawMessage}\n` : ''}[Document attached: ${activeAttachment.name}]`
      : rawMessage;
    const apiMessage = rawMessage || `Extract all transaction details from the attached document (${activeAttachment.name}) and prepare the matching entry.`;
    busyRef.current = true;
    setError(''); setProposalError(''); setWarning('');
    if (activeAttachment) setPending(null);
    setBusy(true);
    const trimmedHistory = messages.slice(-MAX_CHAT_HISTORY);
    if (messages.length >= MAX_CHAT_HISTORY) {
      setWarning(`This conversation has reached the ${MAX_CHAT_HISTORY}-message active window. The latest ${MAX_CHAT_HISTORY} messages stay in context, or start a New chat for a fresh session.`);
    } else if (messages.length >= CHAT_HISTORY_WARNING_THRESHOLD) {
      setWarning(`This conversation now has ${messages.length} of ${MAX_CHAT_HISTORY} active history messages. Consider starting a New chat soon for best accuracy.`);
    } else {
      setWarning('');
    }
    setMessages((items) => [...items, { role: 'user', content: displayMessage }]);
    try {
      const requestPayload = {
        message: apiMessage,
        history: trimmedHistory,
        pending_action: activeAttachment ? null : pending,
        conversation_id: conversationId,
        ...(forceModel ? { force_model: true } : {}),
      };
      if (activeAttachment?.kind === 'image') {
        requestPayload.image = activeAttachment.data;
      } else if (activeAttachment?.kind === 'document') {
        requestPayload.document = {
          name: activeAttachment.name,
          mime_type: activeAttachment.mimeType,
          ...(activeAttachment.data ? { data: activeAttachment.data } : {}),
          ...(activeAttachment.text ? { text: activeAttachment.text } : {}),
          ...(activeAttachment.pageImages?.length ? { page_images: activeAttachment.pageImages } : {}),
        };
      }
      const { data } = await api.post('/ai-accountant/chat', requestPayload);
      setAttachment(null);
      setConversationId(data.conversation_id || conversationId);
      setMessages((items) => [...items, { role: 'assistant', content: data.message, kind: data.kind, action: data.action, suggestions: data.suggestions || [] }]);
      if (data.action) setPending(data.action);
      api.get('/ai-accountant/conversations').then(({ data: historyData }) => setConversations(historyData.data || [])).catch(() => {});
    } catch (err) {
      if (err?.response?.data?.errors?.history?.length) {
        setWarning(err.response.data.errors.history[0]);
      } else {
        setError(getErrorMessage(err, 'The AI service could not respond. Your books were not changed.'));
      }
    }
    finally { busyRef.current = false; setBusy(false); }
  };

  useEffect(() => {
    sendLatestRef.current = send;
  });

  const confirm = async () => {
    if (!pending) return;
    if (busyRef.current) return;
    const validationError = validateProposal(pending);
    if (validationError) { setProposalError(validationError); return; }
    busyRef.current = true;
    setBusy(true); setError(''); setProposalError('');
    try { const { data } = await api.post('/ai-accountant/confirm', { action: pending }); setMessages((items) => [...items, { role: 'assistant', content: data.message || 'Entry posted successfully.' }]); setPending(null); }
    catch (err) { setError(err.response?.data?.message || 'The entry needs more details before it can be posted.'); }
    finally { busyRef.current = false; setBusy(false); }
  };

  const updatePending = (action) => { setPending(action); setProposalError(''); };
  const handleCustomerAdded = (customer) => { setLookups((current) => ({ ...current, customers: [...current.customers.filter((item) => item.id !== customer.id), customer].sort((a, b) => a.name.localeCompare(b.name)) })); setPending((current) => current ? { ...current, payload: { ...current.payload, customer_id: customer.id, customer_name: customer.name } } : current); };
  const handleSupplierAdded = (supplier) => { setLookups((current) => ({ ...current, suppliers: [...current.suppliers.filter((item) => item.id !== supplier.id), supplier].sort((a, b) => a.name.localeCompare(b.name)) })); setPending((current) => current ? { ...current, payload: { ...current.payload, supplier_id: supplier.id, supplier_name: supplier.name } } : current); };

  const toggleMic = () => {
    if (recognitionRef.current || listening || stopping) {
      if (!stopping) recognitionRef.current?.stop();
      return;
    }

    setError('');
    discardTranscriptRef.current = false;
    hearingRef.current = '';
    setHearing('');
    setInput('');
    voiceInputRef.current = false;

    const recognition = createBrowserSpeechRecognition({
      continuous: true,
      onTranscript: (transcript) => {
        if (!mountedRef.current || !recognitionInstanceRef.current || !recognition.is(recognitionInstanceRef.current)) return;
        setError('');
        hearingRef.current = transcript || '';
        setHearing(transcript || '');
        if (transcript) {
          voiceInputRef.current = true;
          setInput(transcript);
        }
      },
      onStopping: () => { if (mountedRef.current) setStopping(true); },
      onError: (recognitionError) => {
        if (!mountedRef.current) return;
        if (recognitionError === 'aborted') return;
        recognitionRef.current = null;
        recognitionInstanceRef.current = null;
        setListening(false);
        setStopping(false);
        setHearing('');
        setError(recognitionError === 'not-allowed'
          ? 'Microphone permission is blocked. Allow microphone access and try again.'
          : 'Voice input stopped. Please try again or type instead.');
      },
      onEnd: (transcript) => {
        if (!mountedRef.current) return;
        const instanceId = recognitionInstanceRef.current;
        if (!instanceId || !recognition.is(instanceId)) return; // ignore stale callbacks
        recognitionRef.current = null;
        recognitionInstanceRef.current = null;
        setListening(false);
        setStopping(false);
        const finalText = (transcript || hearingRef.current || '').trim();
        hearingRef.current = '';
        setHearing('');
        if (!finalText) { setError('No speech was detected. Please try again.'); return; }
        if (discardTranscriptRef.current) {
          discardTranscriptRef.current = false;
          return;
        }
        setError('');
        voiceInputRef.current = false;
        setInput('');
        void sendLatestRef.current?.(finalText, { forceModel: true });
      },
    });

    if (!recognition) {
      setError('Voice input requires a supported browser such as Chrome or Edge. You can still type your message.');
      return;
    }
    try {
      recognitionRef.current = recognition;
      recognitionInstanceRef.current = recognition.id;
      recognition.start();
      setListening(true);
      setStopping(false);
      setHearing('');
    } catch {
      recognitionRef.current = null;
      recognitionInstanceRef.current = null;
      setListening(false);
      setStopping(false);
      setError('Could not start voice input. Please try again.');
    }
  };

  const submitInput = () => {
    if ((!input.trim() && !attachment) || busy || busyRef.current || preparingAttachment) return;
    const forceModel = voiceInputRef.current;
    voiceInputRef.current = false;
    const message = input;
    setInput('');
    void send(message, { forceModel });
  };

  const attachDocument = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    setPreparingAttachment(true);
    try {
      const prepared = await prepareClientAttachment(file);
      setAttachment(prepared);
    } catch (attachError) {
      setError(attachError?.message || 'Could not read the selected document.');
    } finally {
      setPreparingAttachment(false);
    }
  };

  return <div className="ai-accountant-page">
    <div className="ai-accountant-heading"><div><span className="eyebrow">KAROBAR ASSISTANT</span><h1>AI Accountant</h1><p>Speak or type in your language. You confirm before anything is posted.</p></div><div className="ai-heading-actions"><button type="button" className="secondary-button" onClick={() => setHistoryOpen(true)}><i className="bx bx-history" /> History</button><button type="button" className="secondary-button" onClick={startNewChat}><i className="bx bx-plus" /> New chat</button><div className="ai-round-actions"><button className={`ai-input-mic${listening || stopping ? ' is-listening' : ''}`} type="button" onClick={toggleMic} title={stopping ? 'Retry stopping microphone' : listening ? 'Stop listening' : 'Start voice input'} aria-label={stopping ? 'Retry stopping microphone' : listening ? 'Stop listening' : 'Start voice input'} aria-pressed={listening || stopping}><i className={`bx ${stopping ? 'bx-loader-alt bx-spin' : listening ? 'bx-stop-circle' : 'bx-microphone'}`} /></button></div></div></div>
    {historyOpen && <div className="ai-history-panel"><div className="ai-history-header"><div><span className="eyebrow">SAVED CONVERSATIONS</span><strong>Your AI Accountant history</strong></div><button type="button" onClick={() => setHistoryOpen(false)}>×</button></div>{conversations.length === 0 ? <p className="ai-history-empty">No saved chats yet.</p> : conversations.map((conversation) => <div className="ai-history-row" key={conversation.id}><button type="button" onClick={() => openConversation(conversation.id)}><strong>{conversation.title}</strong><small>{new Date(conversation.updated_at).toLocaleString()}</small></button><button type="button" className="ai-history-delete" onClick={() => deleteConversation(conversation.id)} title="Delete chat"><i className="bx bx-trash" /></button></div>)}</div>}
    {settingsLoading && <div className="ai-setup-card ai-loading-card"><div><strong>Preparing your AI Accountant</strong><p>Connecting your secure assistant and loading your business context…</p></div><span className="ai-loading-orb" aria-hidden="true"><i className="bx bx-loader-alt bx-spin" /></span></div>}
    {!settingsLoading && settingsError && <div className="ai-setup-card ai-error-card" role="alert"><div><strong>AI Accountant could not load</strong><p>{settingsError}</p></div><button type="button" className="secondary-button" onClick={() => window.location.reload()}>Try again</button></div>}
    {!settingsLoading && !settingsError && !settings?.configured && <div className="ai-setup-card"><div><strong>AI Accountant is not configured</strong><p>Ask your system administrator to configure Omega Plus securely on the server. API credentials are never managed or exposed in this dashboard.</p></div><span className="ai-secure-badge"><i className="bx bx-lock-alt" /> Server-managed</span></div>}
    <section className="ai-conversation-card">
      {messages.length === 0 && <div className="ai-welcome"><button type="button" className={`ai-mic-hero ${listening || stopping ? 'is-listening' : ''}`} onClick={toggleMic} aria-pressed={listening || stopping} aria-label={stopping ? 'Retry stopping microphone' : listening ? 'Stop listening' : 'Start voice input'}><span className="ai-mic-circle"><i className={`bx ${stopping ? 'bx-loader-alt bx-spin' : listening ? 'bx-stop-circle' : 'bx-microphone'}`} /></span><span className={`ai-wave ${listening ? 'is-active' : ''}`} aria-hidden="true">▂▅▃▆▃▇▂▅▃▆▂▅</span><span className="ai-speak-label">{stopping ? 'STOPPING… TAP TO RETRY' : listening ? 'TAP TO STOP' : 'TAP TO SPEAK'}</span></button><h2>Tell me what happened today.</h2><p>Sales, purchases, expenses, payments — or ask anything about your business.</p><div className="ai-prompts"><span>TRY SAYING…</span><div>{prompts.map((prompt) => <button type="button" key={prompt} onClick={() => send(prompt)}>{prompt}</button>)}</div></div></div>}
      <div className="ai-messages">{messages.map((message, index) => <div key={`${message.role}-${index}`} className={`ai-message-wrap ${message.role}`}><div className={`ai-message ${message.role}`}>{message.content}</div>{message.role === 'assistant' && message.suggestions?.length > 0 && <div className="ai-follow-up"><span>Continue with</span>{message.suggestions.map((suggestion) => <button type="button" key={suggestion} onClick={() => send(suggestion)} disabled={busy}>{suggestion}</button>)}</div>}</div>)}{busy && <div className="ai-message assistant ai-thinking"><i className="bx bx-loader-alt bx-spin" /> Understanding…</div>}</div>
      {!busy && pending && <><CustomerResolution key={[pending.payload?.customer_name || '', pending.payload?.customer_mobile || '', pending.payload?.customer_gstin || ''].join('|')} action={pending} lookups={lookups} customerMatches={customerMatches} onChange={updatePending} onCustomerAdded={handleCustomerAdded} /><SupplierResolution key={[pending.payload?.supplier_name || '', pending.payload?.supplier_mobile || '', pending.payload?.supplier_gstin || ''].join('|')} action={pending} lookups={lookups} supplierMatches={supplierMatches} onChange={updatePending} onSupplierAdded={handleSupplierAdded} /><ProposalCard action={pending} onChange={updatePending} onConfirm={confirm} onCancel={() => { setPending(null); setProposalError(''); }} busy={busy} lookups={lookups} /><div className="ai-validation-error" role="alert">{proposalError}</div></>}
    </section>
    <MessageBanner message={warning} type="warning" duration={9000} onDismiss={() => setWarning('')} />
    <MessageBanner message={error} type="error" onDismiss={() => setError('')} />
    <div className="ai-input-bar"><button type="button" className={`ai-input-mic${listening || stopping ? ' is-listening' : ''}`} onClick={toggleMic} title={stopping ? 'Retry stopping microphone' : listening ? 'Stop listening' : 'Start voice input'} aria-label={stopping ? 'Retry stopping microphone' : listening ? 'Stop listening' : 'Start voice input'} aria-pressed={listening || stopping}><i className={`bx ${stopping ? 'bx-loader-alt bx-spin' : listening ? 'bx-stop-circle' : 'bx-microphone'}`} /></button>{listening && hearing && <span className="ai-hearing" aria-live="polite">Hearing: {hearing}</span>}<button type="button" className="ai-camera" onClick={() => fileRef.current?.click()} title="Attach invoice, image, PDF, Excel, Word, CSV, or text document" aria-label="Attach document or image" disabled={preparingAttachment}><i className={`bx ${preparingAttachment ? 'bx-loader-alt bx-spin' : 'bx-paperclip'}`} /></button>{attachment && <span className="ai-attachment-chip"><i className={`bx ${attachment.kind === 'image' ? 'bx-image' : 'bx-file'}`} /><span title={attachment.name}>{attachment.name}</span><button type="button" onClick={() => setAttachment(null)} aria-label="Remove attached document">×</button></span>}<input value={input} onChange={(event) => { setInput(event.target.value); if (!event.target.value) voiceInputRef.current = false; }} onKeyDown={(event) => { if (event.key === 'Enter') submitInput(); }} placeholder={preparingAttachment ? 'Preparing document…' : attachment ? 'Add instructions (optional) or press send…' : 'Type what happened in your business…'} /><button type="button" className="ai-send" onClick={submitInput} disabled={(!input.trim() && !attachment) || busy || preparingAttachment}><i className="bx bx-up-arrow-alt" /></button><input ref={fileRef} type="file" accept="image/*,.avif,.bmp,.svg,.jfif,.tif,.tiff,.heic,.pdf,.xlsx,.xls,.xlsm,.xlsb,.ods,.docx,.odt,.rtf,.csv,.txt,.json,.tsv,.md,.xml,.html,.htm,.log,.eml,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/csv,application/json" hidden onChange={attachDocument} /></div>
  </div>;
}
