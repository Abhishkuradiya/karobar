import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../api/axios';
import MessageBanner from '../components/MessageBanner';
import SupplierFormDrawer from '../components/SupplierFormDrawer';
import VoiceFormAssistant from '../components/VoiceFormAssistant';
import { formatDate, formatMoney, getErrorMessage } from '../utils/format';
import { expenseCategories, quickExpenseCategories, moreExpenseCategories } from '../utils/expenseCategories';
import { extractPdfClientContent } from '../utils/pdfAttachment';
import { prepareClientAttachment } from '../utils/documentAttachment';
import { useFeedback } from '../context/FeedbackContext';
import { useVoiceCommandHandler } from '../context/VoiceCommandContext';
import { voiceSearchContexts } from '../utils/voiceSearchContexts';
import { readVoiceSearchCommand } from '../utils/voiceSearchCommand';

const emptyMeta = { current_page: 1, last_page: 1, total: 0 };
const emptySummary = { needs_review: 0, recorded: 0, recorded_total: 0, ocr_configured: false };
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const ALLOWED_MIME_PREFIXES = ['image/'];

const paymentOptions = [
  { value: 'cash', label: 'Cash', icon: 'bx-money' },
  { value: 'upi', label: 'UPI', icon: 'bx-mobile-alt' },
  { value: 'bank', label: 'Bank', icon: 'bx-building-house' },
  { value: 'card', label: 'Card', icon: 'bx-credit-card' },
  { value: 'unpaid', label: 'Not paid yet', icon: 'bx-time-five' },
];

function localToday() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function formatFileSize(size) {
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function buildReviewForm(bill) {
  const ocr = bill?.extracted_data || null;
  return {
    category: ocr?.category || 'office_expenses',
    amount: ocr?.subtotal !== null && ocr?.subtotal !== undefined ? String(ocr.subtotal) : '',
    gst_rate: ocr?.gst_rate !== null && ocr?.gst_rate !== undefined ? String(ocr.gst_rate) : '0',
    claim_input_tax_credit: Boolean(ocr?.claim_input_tax_credit),
    payment_method: ocr?.payment_method || 'cash',
    bank_account_id: '',
    expense_date: ocr?.invoice_date || localToday(),
    supplier_id: ocr?.supplier_id ? String(ocr.supplier_id) : '',
    note: ocr?.note || '',
  };
}

async function dataUrlToPngFile(dataUrl, originalName) {
  const response = await fetch(dataUrl);
  const blob = await response.blob();
  const baseName = originalName.replace(/\.[^.]+$/, '') || 'scanned-bill';
  const ext = blob.type === 'image/jpeg' ? 'jpg' : 'png';
  return new File([blob], `${baseName}.${ext}`, { type: blob.type || 'image/png' });
}

function ocrProviderLabel(provider) {
  if (provider === 'ai_vision') return 'AI Vision OCR';
  if (provider === 'local_parser') return 'Smart Bill Parser';
  return 'OCR';
}

export default function ScanBillsPage() {
  const { confirm } = useFeedback();
  const navigate = useNavigate();
  const photoInput = useRef(null);
  const uploadInput = useRef(null);
  const videoRef = useRef(null);
  const cameraStreamRef = useRef(null);

  const [bills, setBills] = useState([]);
  const [summary, setSummary] = useState(emptySummary);
  const [meta, setMeta] = useState(emptyMeta);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadStage, setUploadStage] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [rejectionAlert, setRejectionAlert] = useState(null);
  const [preview, setPreview] = useState(null);

  const [suppliers, setSuppliers] = useState([]);
  const [bankAccounts, setBankAccounts] = useState([]);
  const [review, setReview] = useState(null);
  const [reviewForm, setReviewForm] = useState(() => buildReviewForm(null));
  const [reviewZoom, setReviewZoom] = useState(1);
  const [reviewRotation, setReviewRotation] = useState(0);
  const [showRawText, setShowRawText] = useState(false);
  const [savingReview, setSavingReview] = useState(false);
  const [rescanningId, setRescanningId] = useState(null);
  const [reviewError, setReviewError] = useState('');
  const [supplierDraft, setSupplierDraft] = useState(null);
  const reviewFormRef = useRef(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [facingMode, setFacingMode] = useState('environment');

  const fetchBills = useCallback(() => api.get('/scan-bills', {
    params: {
      page,
      per_page: 15,
      status: statusFilter || undefined,
      search: search || undefined,
    },
  }), [page, statusFilter, search]);

  const applyResponse = (response) => {
    setBills(response.data.data || []);
    setMeta(response.data.meta || emptyMeta);
    if (response.data.summary) setSummary(response.data.summary);
  };

  const loadBills = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      applyResponse(await fetchBills());
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Could not load scanned bills.'));
    } finally {
      setLoading(false);
    }
  }, [fetchBills]);

  useEffect(() => {
    let active = true;
    fetchBills()
      .then((response) => {
        if (active) applyResponse(response);
      })
      .catch((requestError) => {
        if (active) setError(getErrorMessage(requestError, 'Could not load scanned bills.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [fetchBills]);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.get('/suppliers', { params: { per_page: 50 } }),
      api.get('/banking/accounts'),
    ])
      .then(([supplierRes, bankRes]) => {
        if (!active) return;
        setSuppliers(supplierRes.data.data || []);
        setBankAccounts(bankRes.data.data || []);
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!rejectionAlert) return undefined;
    const timer = window.setTimeout(() => setRejectionAlert(null), 20000);
    return () => window.clearTimeout(timer);
  }, [rejectionAlert]);

  useEffect(() => () => {
    if (preview?.url) URL.revokeObjectURL(preview.url);
  }, [preview]);

  useEffect(() => () => {
    if (review?.url) URL.revokeObjectURL(review.url);
  }, [review]);

  const stopCamera = useCallback(() => {
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach((track) => track.stop());
      cameraStreamRef.current = null;
    }
  }, []);

  useEffect(() => () => stopCamera(), [stopCamera]);

  const startCameraStream = async (mode) => {
    stopCamera();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: mode }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      cameraStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      return true;
    } catch {
      return false;
    }
  };

  const openCamera = async () => {
    setError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      photoInput.current?.click();
      return;
    }
    setCameraOpen(true);
    const started = await startCameraStream(facingMode);
    if (!started) {
      setCameraOpen(false);
      photoInput.current?.click();
    }
  };

  const closeCamera = () => {
    stopCamera();
    setCameraOpen(false);
  };

  const flipCamera = async () => {
    const nextMode = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextMode);
    await startCameraStream(nextMode);
  };

  const openReviewModal = async (bill) => {
    setError('');
    setReviewError('');
    setShowRawText(false);
    setReviewZoom(1);
    setReviewRotation(0);
    setReviewForm(buildReviewForm(bill));
    try {
      const response = await api.get(`/scan-bills/${bill.id}/file`, { responseType: 'blob' });
      const url = URL.createObjectURL(response.data);
      setReview((previous) => {
        if (previous?.url) URL.revokeObjectURL(previous.url);
        return { bill, url };
      });
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Could not open this bill for review.'));
    }
  };

  const closeReviewModal = () => {
    setReview((previous) => {
      if (previous?.url) URL.revokeObjectURL(previous.url);
      return null;
    });
    setReviewError('');
  };

  const processAndUploadFile = async (file) => {
    if (!file) return;
    if (file.size > MAX_FILE_SIZE) {
      setError('Choose an image or PDF under 10 MB.');
      return;
    }

    const mime = (file.type || '').toLowerCase();
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const isPdf = mime === 'application/pdf' || ext === 'pdf';
    const isImage = ALLOWED_MIME_PREFIXES.some((p) => mime.startsWith(p))
      || ['jpg', 'jpeg', 'png', 'webp', 'avif', 'bmp', 'gif', 'jfif'].includes(ext);

    if (!isPdf && !isImage) {
      setError('Upload a bill photo (JPG, PNG, WebP, AVIF) or PDF document.');
      return;
    }

    setUploading(true);
    setUploadStage('Reading document & running OCR…');
    setError('');
    setNotice('');
    setRejectionAlert(null);

    try {
      let uploadTarget = file;
      let extractedText = '';
      let pageImages = [];

      if (isPdf) {
        const pdfContent = await extractPdfClientContent(file);
        extractedText = pdfContent.text || '';
        pageImages = pdfContent.pageImages || [];
      } else if (!['jpg', 'jpeg', 'png', 'webp'].includes(ext) || !['image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
        const prepared = await prepareClientAttachment(file);
        uploadTarget = await dataUrlToPngFile(prepared.data, file.name);
      }

      const payload = new FormData();
      payload.append('file', uploadTarget);
      if (extractedText) payload.append('extracted_text', extractedText);
      pageImages.forEach((img, index) => {
        payload.append(`page_images[${index}]`, img);
      });

      setUploadStage('Saving bill & extracting GST/vendor details…');
      const { data: createdBill } = await api.post('/scan-bills', payload, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      if (page === 1 && !statusFilter && !search) {
        await loadBills();
      } else {
        setStatusFilter('');
        setSearchInput('');
        setSearch('');
        setPage(1);
      }

      if (createdBill.ocr_status === 'extracted') {
        setNotice(`${createdBill.original_name} scanned with OCR. Review the pre-filled fields below and save.`);
      } else {
        setNotice(`${createdBill.original_name} uploaded privately. Enter or check details below to save.`);
      }
      await openReviewModal(createdBill);
    } catch (requestError) {
      const serverRejection = requestError?.response?.data?.rejection;
      if (serverRejection) {
        setRejectionAlert(serverRejection);
      } else {
        setError(getErrorMessage(requestError, 'Could not scan and upload this bill.'));
      }
    } finally {
      setUploading(false);
      setUploadStage('');
    }
  };

  const uploadFile = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) void processAndUploadFile(file);
  };

  const captureCameraFrame = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    context?.drawImage(video, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    closeCamera();
    if (blob) {
      const captured = new File([blob], `camera-bill-${Date.now()}.jpg`, { type: 'image/jpeg' });
      await processAndUploadFile(captured);
    }
  };

  const rescanBill = async (bill) => {
    setRescanningId(bill.id);
    setReviewError('');
    setError('');
    try {
      let extractedText = '';
      let pageImages = [];
      if (bill.mime_type === 'application/pdf') {
        const fileRes = await api.get(`/scan-bills/${bill.id}/file`, { responseType: 'blob' });
        const pdfContent = await extractPdfClientContent(fileRes.data);
        extractedText = pdfContent.text || '';
        pageImages = pdfContent.pageImages || [];
      }
      const { data: updatedBill } = await api.post(`/scan-bills/${bill.id}/extract`, {
        ...(extractedText ? { extracted_text: extractedText } : {}),
        ...(pageImages.length ? { page_images: pageImages } : {}),
      });
      setBills((current) => current.map((item) => (item.id === updatedBill.id ? updatedBill : item)));
      if (review?.bill?.id === updatedBill.id) {
        setReview((current) => current ? { ...current, bill: updatedBill } : current);
        setReviewForm(buildReviewForm(updatedBill));
      }
      if (updatedBill.ocr_status === 'extracted') {
        setNotice(`OCR refreshed for ${updatedBill.original_name}.`);
      } else if (updatedBill.ocr_error) {
        setReviewError(updatedBill.ocr_error);
      }
    } catch (requestError) {
      const updatedBill = requestError?.response?.data?.bill;
      if (updatedBill) {
        setBills((current) => current.map((item) => (item.id === updatedBill.id ? updatedBill : item)));
        if (review?.bill?.id === updatedBill.id) {
          setReview((current) => current ? { ...current, bill: updatedBill } : current);
        }
      }
      const msg = getErrorMessage(requestError, 'Could not run OCR on this bill.');
      if (review?.bill?.id === bill.id) setReviewError(msg);
      else setError(msg);
    } finally {
      setRescanningId(null);
    }
  };

  const openSupplierReviewDrawer = () => {
    const ocr = review?.bill?.extracted_data || {};
    setReviewError('');
    setSupplierDraft({
      name: ocr.vendor_name || '',
      mobile: ocr.vendor_mobile || '',
      gstin: ocr.vendor_gstin || '',
      state: ocr.vendor_state || '',
      email: ocr.vendor_email || '',
      address: ocr.vendor_address || '',
      credit_days: 0,
      msme_type: 'not_known',
      udyam_number: '',
    });
  };

  const handleSupplierSaved = (newSupplier) => {
    setSuppliers((current) => [newSupplier, ...current.filter((item) => item.id !== newSupplier.id)]);
    setReviewForm((current) => ({ ...current, supplier_id: String(newSupplier.id) }));
    if (review?.bill) {
      const updatedBill = {
        ...review.bill,
        extracted_data: review.bill.extracted_data
          ? { ...review.bill.extracted_data, supplier_id: newSupplier.id }
          : review.bill.extracted_data,
      };
      setReview((current) => (current ? { ...current, bill: updatedBill } : current));
      setBills((list) => list.map((item) => (item.id === updatedBill.id ? updatedBill : item)));
    }
    setSupplierDraft(null);
    setNotice(`Added supplier "${newSupplier.name}" and linked to this bill.`);
  };

  const saveReviewedExpense = async (event) => {
    event.preventDefault();
    if (!review?.bill) return;
    setSavingReview(true);
    setReviewError('');
    try {
      const { data: savedExpense } = await api.post('/expenses', {
        category: reviewForm.category,
        amount: Number(reviewForm.amount),
        gst_rate: Number(reviewForm.gst_rate),
        claim_input_tax_credit: Boolean(reviewForm.claim_input_tax_credit),
        payment_method: reviewForm.payment_method,
        bank_account_id: reviewForm.payment_method === 'bank' && reviewForm.bank_account_id
          ? Number(reviewForm.bank_account_id)
          : null,
        expense_date: reviewForm.expense_date,
        supplier_id: reviewForm.supplier_id ? Number(reviewForm.supplier_id) : null,
        scan_bill_id: review.bill.id,
        note: reviewForm.note.trim() || null,
      });
      closeReviewModal();
      setNotice(`Recorded expense ${savedExpense.expense_number || ''} (${formatMoney(savedExpense.total)}) from ${review.bill.original_name}.`);
      await loadBills();
    } catch (requestError) {
      setReviewError(getErrorMessage(requestError, 'Could not save this expense.'));
    } finally {
      setSavingReview(false);
    }
  };

  const previewBill = async (bill) => {
    setError('');
    try {
      const response = await api.get(`/scan-bills/${bill.id}/file`, { responseType: 'blob' });
      const url = URL.createObjectURL(response.data);
      setPreview((previous) => {
        if (previous?.url) URL.revokeObjectURL(previous.url);
        return { bill, url };
      });
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Could not open this bill.'));
    }
  };

  const deleteBill = async (bill) => {
    const message = bill.status === 'recorded'
      ? `Remove the uploaded file for ${bill.original_name}? Its expense record will remain.`
      : `Delete ${bill.original_name}? This permanently removes the uploaded file.`;
    if (!await confirm({ title: 'Delete scanned bill?', message, confirmLabel: 'Delete bill' })) return;

    setNotice('');
    setError('');
    try {
      await api.delete(`/scan-bills/${bill.id}`);
      setNotice('The uploaded bill file was deleted.');
      await loadBills();
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Could not delete this bill.'));
    }
  };

  const changePage = (nextPage) => {
    setLoading(true);
    setError('');
    setPage(nextPage);
  };

  const applySearch = (event) => {
    event.preventDefault();
    setLoading(true);
    setPage(1);
    setSearch(searchInput.trim());
  };

  const handleVoiceCommand = (intent) => {
    const command = readVoiceSearchCommand(intent, ['status']);
    if (!command) return false;
    const rawStatus = String(command.filters?.status || '').toLowerCase().replace(/\s+/g, '_');
    const nextStatus = command.clear || rawStatus === 'all'
      ? ''
      : rawStatus === 'needs_review' || rawStatus === 'recorded'
        ? rawStatus
        : statusFilter;
    const nextSearch = command.clear ? '' : (command.search || '');
    setLoading(true);
    setPage(1);
    setStatusFilter(nextStatus);
    setSearchInput(nextSearch);
    setSearch(nextSearch);
    return true;
  };
  useVoiceCommandHandler(handleVoiceCommand, voiceSearchContexts.scanBills);

  const handleDrop = (event) => {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) void processAndUploadFile(file);
  };

  const reviewRejected = review?.bill?.ocr_status === 'rejected';
  const reviewOcr = reviewRejected ? null : (review?.bill?.extracted_data || null);
  const reviewAmount = Number(reviewForm.amount) || 0;
  const reviewGstRate = Number(reviewForm.gst_rate) || 0;
  const reviewTax = Math.round(reviewAmount * reviewGstRate) / 100;
  const reviewTotal = reviewAmount + reviewTax;
  const isQuickCat = quickExpenseCategories.some((c) => c.value === reviewForm.category);

  return (
    <section className="page-stack">
      <div className="page-heading">
        <div>
          <span className="eyebrow">SMART OCR &amp; DOCUMENT CAPTURE</span>
          <h1>Scan bills</h1>
          <p>Capture or drop an outward expense bill, vendor receipt, or supplier purchase bill — sales invoices and customer receipts are automatically blocked.</p>
        </div>
      </div>

      <MessageBanner message={notice} duration={9000} onDismiss={() => setNotice('')} />
      <MessageBanner message={error} type="error" duration={15000} onDismiss={() => setError('')} />

      {rejectionAlert && (
        <div className="scan-rejection-alert" role="alert">
          <span className="scan-rejection-icon"><i className="bx bx-shield-x" /></span>
          <div className="scan-rejection-body">
            <div className="scan-rejection-head">
              <strong>{rejectionAlert.title}</strong>
              {rejectionAlert.file_name && (
                <span className="scan-rejection-file" title={rejectionAlert.file_name}>{rejectionAlert.file_name}</span>
              )}
            </div>
            <p className="scan-rejection-reason">{rejectionAlert.reason}</p>
            {rejectionAlert.guidance && (
              <p className="scan-rejection-guidance">
                <i className="bx bx-bulb" /> {rejectionAlert.guidance}
              </p>
            )}
            {rejectionAlert.action_route && rejectionAlert.action_label && (
              <div className="scan-rejection-actions">
                <button
                  type="button"
                  className="btn btn-outline-primary btn-sm"
                  onClick={() => navigate(rejectionAlert.action_route)}
                >
                  <i className="bx bx-right-arrow-alt" /> {rejectionAlert.action_label}
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            className="message-banner-close"
            aria-label="Dismiss rejection notice"
            onClick={() => setRejectionAlert(null)}
          >
            <i className="bx bx-x" />
          </button>
        </div>
      )}

      <div className="summary-grid">
        <article className="summary-card">
          <span className="summary-icon summary-icon-amber"><i className="bx bx-time-five" /></span>
          <div><small>Needs review</small><strong>{loading ? '—' : summary.needs_review}</strong></div>
        </article>
        <article className="summary-card">
          <span className="summary-icon summary-icon-green"><i className="bx bx-check-circle" /></span>
          <div><small>Recorded bills</small><strong>{loading ? '—' : summary.recorded}</strong></div>
        </article>
        <article className="summary-card">
          <span className="summary-icon summary-icon-violet"><i className="bx bx-receipt" /></span>
          <div><small>Recorded expenses value</small><strong>{loading ? '—' : formatMoney(summary.recorded_total)}</strong></div>
        </article>
      </div>

      <section
        className={`scan-upload-card${isDragging ? ' is-dragging' : ''}`}
        onDragOver={(event) => { event.preventDefault(); setIsDragging(true); }}
        onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setIsDragging(false); }}
        onDrop={handleDrop}
      >
        <input ref={photoInput} className="sr-only" type="file" accept="image/jpeg,image/png,image/webp,image/avif" capture="environment" onChange={uploadFile} />
        <input ref={uploadInput} className="sr-only" type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/bmp,application/pdf,.jpg,.jpeg,.png,.webp,.avif,.bmp,.pdf" onChange={uploadFile} />
            <div className="scan-upload-intro">
              <span className="scan-upload-icon"><i className={`bx ${uploading ? 'bx-loader-alt bx-spin' : 'bx-scan'}`} /></span>
              <div>
                <h2>{uploading ? 'Scanning & extracting bill data…' : isDragging ? 'Drop bill photo or PDF here' : 'Add or drop an expense or purchase bill'}</h2>
                <p>{uploadStage || 'Supports outward bills, vendor receipts & supplier invoices only (JPG, PNG, WebP, AVIF, or PDF · max 10 MB).'}</p>
              </div>
            </div>
        <div className="scan-upload-actions">
          <button type="button" className="scan-upload-button is-primary" onClick={openCamera} disabled={uploading}>
            <i className={`bx ${uploading ? 'bx-loader-alt bx-spin' : 'bx-camera'}`} />
            {uploading ? 'Scanning…' : 'Take a photo'}
          </button>
          <button type="button" className="scan-upload-button" onClick={() => uploadInput.current?.click()} disabled={uploading}>
            <i className="bx bx-upload" /> Upload photo or PDF
          </button>
        </div>
        <div className="scan-privacy-note">
          <i className="bx bx-shield-quarter" />
          <span>
            <strong>Private OCR enabled ({summary.ocr_configured ? 'AI Vision + Document Parser' : 'Smart Document Parser'}).</strong> Files remain scoped to your active business and nothing posts until you review and confirm.
          </span>
        </div>
      </section>

      <section className="data-card scan-bills-card">
        <div className="data-card-toolbar scan-bills-toolbar">
          <div>
            <h2>Your bills</h2>
            <span className="muted-copy">{meta.total} {meta.total === 1 ? 'bill' : 'bills'} in view</span>
          </div>
          <div className="scan-toolbar-controls">
            <div className="scan-filter-pills" role="tablist" aria-label="Filter scanned bills">
              {[
                { id: '', label: 'All' },
                { id: 'needs_review', label: 'Needs review' },
                { id: 'recorded', label: 'Recorded' },
              ].map((pill) => (
                <button
                  key={pill.id || 'all'}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === pill.id}
                  className={`scan-filter-pill${statusFilter === pill.id ? ' is-active' : ''}`}
                  onClick={() => { setStatusFilter(pill.id); setPage(1); }}
                >
                  {pill.label}
                </button>
              ))}
            </div>
            <form className="search-form" onSubmit={applySearch}>
              <label className="sr-only" htmlFor="scan-bill-search">Search bills</label>
              <i className="bx bx-search" />
              <input id="scan-bill-search" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Search vendor, bill #, file" />
              <button type="submit" className="btn btn-outline-secondary btn-sm">Search</button>
            </form>
          </div>
        </div>

        {loading ? (
          <div className="loading-state"><span className="spinner-border spinner-border-sm text-primary" /> Loading bills…</div>
        ) : bills.length === 0 ? (
          <div className="empty-state scan-empty-state">
            <span className="empty-state-icon"><i className="bx bx-scan" /></span>
            <h3>{search || statusFilter ? 'No matching scanned bills' : 'No bills uploaded yet'}</h3>
            <p>Upload a receipt or GST bill above to run automatic OCR and pre-fill your expense.</p>
          </div>
        ) : (
          <>
            <div className="scan-bill-list">
              {bills.map((bill) => {
                const ocr = bill.extracted_data;
                const displayVendor = ocr?.vendor_name;
                const displayBillNo = ocr?.invoice_number;
                return (
                  <article className="scan-bill-row" key={bill.id}>
                    <span className={`scan-file-icon${bill.mime_type === 'application/pdf' ? ' is-pdf' : ''}`}>
                      <i className={`bx ${bill.mime_type === 'application/pdf' ? 'bx-file' : 'bx-image'}`} />
                    </span>
                    <div className="scan-bill-copy">
                      <strong title={bill.original_name}>
                        {displayVendor ? `${displayVendor}${displayBillNo ? ` · #${displayBillNo}` : ''}` : bill.original_name}
                      </strong>
                      <small>
                        {displayVendor ? `${bill.original_name} · ` : ''}
                        {formatFileSize(bill.file_size)} <span aria-hidden="true">·</span> Uploaded {formatDate(bill.created_at)}
                        {ocr?.invoice_date ? ` · Bill dated ${formatDate(ocr.invoice_date)}` : ''}
                      </small>
                    </div>
                    <div className="scan-bill-badges">
                      {bill.ocr_status === 'extracted' && (
                        <span className="scan-ocr-chip is-extracted" title={`Extracted via ${ocrProviderLabel(bill.ocr_provider)}`}>
                          <i className="bx bx-sparkles" /> OCR {bill.ocr_confidence ? `${Math.round(bill.ocr_confidence)}%` : 'Ready'}
                        </span>
                      )}
                      {bill.ocr_status === 'rejected' && (
                        <span className="scan-ocr-chip is-failed" title={bill.ocr_error || 'Inflow or non-bill document rejected'}>
                          <i className="bx bx-block" /> Blocked (Inflow)
                        </span>
                      )}
                      {bill.ocr_status === 'failed' && (
                        <span className="scan-ocr-chip is-failed" title={bill.ocr_error || 'OCR could not extract fields'}>
                          <i className="bx bx-error-circle" /> OCR retry
                        </span>
                      )}
                      <span className={`scan-bill-status${bill.status === 'recorded' ? ' is-recorded' : ''}`}>
                        <i className={`bx ${bill.status === 'recorded' ? 'bx-check-circle' : 'bx-time-five'}`} />
                        {bill.status === 'recorded' ? 'Recorded' : 'Needs review'}
                      </span>
                    </div>
                    <span className="scan-bill-total">
                      {bill.expense ? formatMoney(bill.expense.total) : (ocr?.total_amount ? `Est. ${formatMoney(ocr.total_amount)}` : '')}
                    </span>
                    <div className="table-actions scan-bill-actions">
                      {bill.status !== 'recorded' && (
                        <button
                          type="button"
                          className="btn btn-outline-secondary btn-sm"
                          onClick={() => rescanBill(bill)}
                          disabled={rescanningId === bill.id}
                          title="Run OCR extraction again"
                        >
                          <i className={`bx ${rescanningId === bill.id ? 'bx-loader-alt bx-spin' : 'bx-refresh'}`} />
                        </button>
                      )}
                      <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => previewBill(bill)}>Preview</button>
                      {bill.status === 'recorded' && bill.expense ? (
                        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => navigate(`/expenses?expense=${bill.expense.id}`)}>View expense</button>
                      ) : bill.ocr_status === 'rejected' ? null : (
                        <button type="button" className="btn btn-primary btn-sm" onClick={() => openReviewModal(bill)}>
                          {ocr ? 'Review OCR & save' : 'Review & record'}
                        </button>
                      )}
                      <button type="button" className="icon-button danger-icon" onClick={() => deleteBill(bill)} aria-label={`Delete ${bill.original_name}`} title="Delete uploaded file">
                        <i className="bx bx-trash" />
                      </button>
                    </div>
                  </article>
                );
              })}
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

      {cameraOpen && (
        <div className="scan-preview-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeCamera(); }}>
          <section className="scan-camera-dialog" role="dialog" aria-modal="true" aria-labelledby="scan-camera-title">
            <header>
              <div><span className="eyebrow">LIVE CAMERA SCAN</span><h2 id="scan-camera-title">Capture bill or receipt</h2></div>
              <button type="button" className="icon-button" onClick={closeCamera} aria-label="Close camera"><i className="bx bx-x" /></button>
            </header>
            <div className="scan-camera-stage">
              <video ref={videoRef} autoPlay playsInline muted />
            </div>
            <footer className="scan-camera-footer">
              <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => { closeCamera(); photoInput.current?.click(); }}>
                <i className="bx bx-image" /> Choose photo file
              </button>
              <div className="scan-camera-controls">
                <button type="button" className="btn btn-outline-secondary btn-sm" onClick={flipCamera}>
                  <i className="bx bx-refresh" /> Flip camera
                </button>
                <button type="button" className="btn btn-primary" onClick={captureCameraFrame}>
                  <i className="bx bx-camera" /> Capture &amp; scan OCR
                </button>
              </div>
            </footer>
          </section>
        </div>
      )}

      {review && (
        <div className="scan-preview-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeReviewModal(); }}>
          <section className="scan-review-studio" role="dialog" aria-modal="true" aria-labelledby="scan-review-title">
            <header className="scan-review-header">
              <div>
                <span className="eyebrow">OCR BILL REVIEW</span>
                <h2 id="scan-review-title">{review.bill.original_name}</h2>
              </div>
              <div className="scan-review-header-actions">
                <button
                  type="button"
                  className="btn btn-outline-secondary btn-sm"
                  onClick={() => rescanBill(review.bill)}
                  disabled={rescanningId === review.bill.id}
                >
                  <i className={`bx ${rescanningId === review.bill.id ? 'bx-loader-alt bx-spin' : 'bx-refresh'}`} />
                  {rescanningId === review.bill.id ? 'Scanning…' : 'Re-scan OCR'}
                </button>
                {reviewOcr && (
                  <button
                    type="button"
                    className="btn btn-outline-primary btn-sm"
                    onClick={() => {
                      const draft = reviewOcr;
                      closeReviewModal();
                      navigate('/purchases/new', { state: { ocrDraft: draft } });
                    }}
                  >
                    <i className="bx bx-cart-add" /> Convert to purchase
                  </button>
                )}
                <button type="button" className="icon-button" onClick={closeReviewModal} aria-label="Close review"><i className="bx bx-x" /></button>
              </div>
            </header>

            <div className="scan-review-body">
              <div className="scan-review-left">
                {review.bill.mime_type !== 'application/pdf' && (
                  <div className="scan-viewer-toolbar">
                    <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setReviewZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}>−</button>
                    <span>{Math.round(reviewZoom * 100)}%</span>
                    <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setReviewZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}>+</button>
                    <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setReviewRotation((r) => (r + 90) % 360)}><i className="bx bx-rotate-right" /> Rotate</button>
                    {(reviewZoom !== 1 || reviewRotation !== 0) && (
                      <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => { setReviewZoom(1); setReviewRotation(0); }}>Reset</button>
                    )}
                  </div>
                )}

                <div className="scan-review-viewport">
                  {review.bill.mime_type === 'application/pdf'
                    ? <iframe title={`Preview of ${review.bill.original_name}`} src={review.url} />
                    : <img
                      src={review.url}
                      alt={`Scanned bill: ${review.bill.original_name}`}
                      style={{ transform: `scale(${reviewZoom}) rotate(${reviewRotation}deg)` }}
                    />}
                </div>

                <div className="scan-ocr-insights">
                  <div className="scan-ocr-insights-head">
                    <strong>
                      <i className="bx bx-sparkles" />
                      {review.bill.ocr_status === 'extracted'
                        ? `${ocrProviderLabel(review.bill.ocr_provider)} (${Math.round(review.bill.ocr_confidence || 0)}% confidence)`
                        : review.bill.ocr_status === 'rejected'
                          ? 'Inflow / non-bill document rejected'
                          : review.bill.ocr_status === 'failed'
                            ? 'OCR could not extract structured text'
                            : 'OCR ready to run'}
                    </strong>
                    {reviewOcr?.raw_text && (
                      <button type="button" className="scan-raw-toggle" onClick={() => setShowRawText((v) => !v)}>
                        {showRawText ? 'Hide OCR text' : 'View OCR text'}
                      </button>
                    )}
                  </div>
                  {review.bill.ocr_error && <p className="scan-ocr-error-note">{review.bill.ocr_error}</p>}
                  {reviewOcr && (
                    <div className="scan-ocr-meta-chips">
                      {reviewOcr.vendor_name && <span>Vendor: <strong>{reviewOcr.vendor_name}</strong></span>}
                      {reviewOcr.vendor_gstin && <span>GSTIN: <strong>{reviewOcr.vendor_gstin}</strong></span>}
                      {reviewOcr.vendor_mobile && <span>Mobile: <strong>{reviewOcr.vendor_mobile}</strong></span>}
                      {reviewOcr.invoice_number && <span>Bill #: <strong>{reviewOcr.invoice_number}</strong></span>}
                      {reviewOcr.total_amount !== null && reviewOcr.total_amount !== undefined && <span>Bill total: <strong>{formatMoney(reviewOcr.total_amount)}</strong></span>}
                      {Array.isArray(reviewOcr.line_items) && reviewOcr.line_items.length > 0 && <span>Items: <strong>{reviewOcr.line_items.length}</strong></span>}
                    </div>
                  )}
                  {showRawText && reviewOcr?.raw_text && (
                    <pre className="scan-raw-text">{reviewOcr.raw_text}</pre>
                  )}
                </div>
              </div>

              <form ref={reviewFormRef} className="scan-review-form" onSubmit={saveReviewedExpense}>
                <MessageBanner message={reviewError} type="error" onDismiss={() => setReviewError('')} />
                {!reviewRejected && <VoiceFormAssistant formRef={reviewFormRef} />}

                <div className="field-label">
                  <span>Category <span className="required-mark">*</span></span>
                  <div className="expense-category-options">
                    {quickExpenseCategories.map((category) => (
                      <button
                        type="button"
                        key={category.value}
                        className={`expense-category-chip${reviewForm.category === category.value ? ' is-selected' : ''}`}
                        onClick={() => setReviewForm((c) => ({ ...c, category: category.value }))}
                      >
                        <i className={`bx ${category.icon}`} /> {category.label}
                      </button>
                    ))}
                  </div>
                  <select
                    className="expense-more-category"
                    value={isQuickCat ? '' : reviewForm.category}
                    onChange={(event) => { if (event.target.value) setReviewForm((c) => ({ ...c, category: event.target.value })); }}
                  >
                    <option value="">{isQuickCat ? 'More categories…' : 'Choose another category'}</option>
                    {moreExpenseCategories.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </select>
                </div>

                <div className="expense-form-grid">
                  <label className="field-label">
                    <span>Amount (pre-tax ₹) <span className="required-mark">*</span></span>
                    <input
                      type="number"
                      min="0.01"
                      max="999999999999.99"
                      step="0.01"
                      required
                      value={reviewForm.amount}
                      onChange={(event) => setReviewForm((c) => ({ ...c, amount: event.target.value }))}
                      placeholder="0.00"
                    />
                  </label>
                  <label className="field-label">
                    GST %
                    <select
                      value={reviewForm.gst_rate}
                      onChange={(event) => setReviewForm((c) => ({ ...c, gst_rate: event.target.value }))}
                    >
                      {[0, 5, 12, 18, 28].map((rate) => <option key={rate} value={rate}>{rate}%</option>)}
                    </select>
                  </label>
                </div>

                {reviewGstRate > 0 && (
                  <div className="expense-tax-credit">
                    <label>
                      <input
                        type="checkbox"
                        checked={Boolean(reviewForm.claim_input_tax_credit)}
                        onChange={(event) => setReviewForm((c) => ({ ...c, claim_input_tax_credit: event.target.checked }))}
                      />
                      <span>Claim input tax credit</span>
                    </label>
                  </div>
                )}

                <div className="expense-total-preview" aria-live="polite">
                  <span>Expense total <small>{reviewGstRate > 0 ? `Includes ${formatMoney(reviewTax)} GST` : 'No GST added'}</small></span>
                  <strong>{formatMoney(reviewTotal)}</strong>
                </div>

                <fieldset className="expense-payment-fieldset">
                  <legend>Paid by</legend>
                  <div className="expense-payment-options">
                    {paymentOptions.map((option) => (
                      <button
                        type="button"
                        key={option.value}
                        className={`expense-payment-chip${reviewForm.payment_method === option.value ? ' is-selected' : ''}`}
                        onClick={() => setReviewForm((c) => ({ ...c, payment_method: option.value }))}
                      >
                        <i className={`bx ${option.icon}`} /> {option.label}
                      </button>
                    ))}
                  </div>
                  {reviewForm.payment_method === 'bank' && (
                    <label className="field-label bank-account-select mt-2">
                      Bank account
                      <select required value={reviewForm.bank_account_id} onChange={(event) => setReviewForm((c) => ({ ...c, bank_account_id: event.target.value }))}>
                        <option value="">Select a bank account</option>
                        {bankAccounts.map((acc) => <option key={acc.id} value={acc.id}>{acc.name} · {acc.bank_name}{acc.account_last4 ? ` ·••${acc.account_last4}` : ''}</option>)}
                      </select>
                    </label>
                  )}
                </fieldset>

                <div className="expense-form-grid">
                  <label className="field-label">
                    <span>Date <span className="required-mark">*</span></span>
                    <input type="date" required value={reviewForm.expense_date} onChange={(event) => setReviewForm((c) => ({ ...c, expense_date: event.target.value }))} />
                  </label>
                  <label className="field-label">
                    Supplier
                    <select value={reviewForm.supplier_id} onChange={(event) => setReviewForm((c) => ({ ...c, supplier_id: event.target.value }))}>
                      <option value="">No supplier</option>
                      {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </label>
                </div>

                {!reviewForm.supplier_id && reviewOcr?.vendor_name && (
                  <button
                    type="button"
                    className="scan-quick-supplier-btn"
                    onClick={openSupplierReviewDrawer}
                  >
                    <i className="bx bx-user-plus" />
                    Review &amp; add &ldquo;{reviewOcr.vendor_name}&rdquo; to suppliers{reviewOcr.vendor_gstin ? ` (${reviewOcr.vendor_gstin})` : ''}
                  </button>
                )}

                <label className="field-label">
                  Note
                  <input value={reviewForm.note} maxLength="2000" onChange={(event) => setReviewForm((c) => ({ ...c, note: event.target.value }))} placeholder="Bill number or expense details" />
                </label>

                <div className="scan-review-footer">
                  <button type="button" className="btn btn-outline-secondary" onClick={closeReviewModal} disabled={savingReview}>Cancel</button>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={reviewRejected || savingReview || !expenseCategories.some((c) => c.value === reviewForm.category) || (reviewForm.payment_method === 'bank' && !reviewForm.bank_account_id)}
                  >
                    {savingReview ? 'Saving…' : 'Save expense & mark recorded'}
                  </button>
                </div>
              </form>
            </div>
          </section>
        </div>
      )}

      {supplierDraft && (
        <SupplierFormDrawer
          initialValues={supplierDraft}
          onClose={() => setSupplierDraft(null)}
          onSaved={handleSupplierSaved}
        />
      )}

      {preview && (
        <div className="scan-preview-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setPreview(null);
        }}>
          <section className="scan-preview-dialog" role="dialog" aria-modal="true" aria-labelledby="scan-preview-title">
            <header>
              <div><span className="eyebrow">BILL PREVIEW</span><h2 id="scan-preview-title">{preview.bill.original_name}</h2></div>
              <button type="button" className="icon-button" onClick={() => setPreview(null)} aria-label="Close preview"><i className="bx bx-x" /></button>
            </header>
            <div className="scan-preview-content">
              {preview.bill.mime_type === 'application/pdf'
                ? <iframe title={`Preview of ${preview.bill.original_name}`} src={preview.url} />
                : <img src={preview.url} alt={`Uploaded bill: ${preview.bill.original_name}`} />}
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
