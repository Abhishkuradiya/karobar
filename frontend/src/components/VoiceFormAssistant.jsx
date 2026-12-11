import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { mapVoiceFormFields } from '../api/voiceForm';
import { resolveVoiceCommand } from '../api/voiceCommand';
import { createBrowserSpeechRecognition } from '../utils/browserSpeechRecognition';
import { applyVoiceFieldEdit, extractSpokenContactValues, isEmailField, isGstinField, isUdyamField, normalizeSpokenEmail, normalizeSpokenGstinForFill, normalizeSpokenIfsc, normalizeSpokenDigits, normalizeSpokenUpi, normalizeSpokenUdyam } from '../utils/voiceFieldValues';
import { extractExplicitVoiceValues, extractSpokenLineItems, matchSelectOptionValue, mergeVoiceFormValues, normalizeSpokenDate, normalizeVoiceItemDescription } from '../utils/voiceFormMapping';
import { voiceCommandRoutes } from '../utils/voiceCommandRoutes';

const voiceRecordRoutes = {
  'edit-sale': '/sales',
  'edit-invoice': '/sales',
  'edit-purchase': '/purchases',
  'edit-customer': '/customers',
  'edit-supplier': '/suppliers',
  'edit-expense': '/expenses',
  'edit-product': '/inventory',
  'view-invoice': '/invoices',
};

function isDestructiveVoiceCommand(transcript, commandContext = null) {
  if (commandContext && /\b(?:filter|search)\b/iu.test(transcript)) {
    return false;
  }
  if (
    commandContext?.page === 'invoices'
    && /\b(?:show|list|filter|only|status|view|dikhao|dekh)\b.*\bvoid(?:ed)?\b|\bvoid(?:ed)?\b.*\b(?:invoice|invoices|bill)\b/iu.test(transcript)
  ) {
    return false;
  }
  return /\b(?:delete|erase|void)\b|\bremove\b(?=.*\b(?:sale|purchase|invoice|customer|supplier|expense|product|record|entry|transaction|business|account|note)\b)|(?:डिलीट|मिटा|हटा)/iu.test(transcript);
}

function formatVoiceSearchStatus(intent) {
  if (intent.clear) return 'Cleared the open page search and filters.';
  const parts = [];
  if (typeof intent.search === 'string' && intent.search.trim()) {
    parts.push(`"${intent.search.trim()}"`);
  }
  if (Array.isArray(intent.filters)) {
    intent.filters.forEach((filter) => {
      if (filter?.field && filter?.value !== undefined && filter?.value !== null && String(filter.value).trim()) {
        parts.push(`${String(filter.field).replaceAll('_', ' ')}: ${String(filter.value).trim()}`);
      }
    });
  }
  return parts.length ? `Filtered by ${parts.join(', ')}.` : 'Updated the open page filters.';
}

function writeValue(element, value) {
  const choiceButtons = getChoiceButtons(element);
  if (choiceButtons.length) {
    const option = choiceButtons.find((button) => (
      (button.dataset.voiceValue || button.value || button.textContent.trim()) === String(value)
    ));
    if (option) {
      option.click();
      return true;
    }
    const relatedSelect = findAssociatedChoiceSelect(element);
    if (relatedSelect && Array.from(relatedSelect.options).some((candidate) => candidate.value === String(value))) {
      return writeValue(relatedSelect, value);
    }
    return false;
  }
  if (element.type === 'checkbox') {
    const desired = Boolean(value);
    if (Boolean(element.checked) !== desired) {
      if (element.disabled) return false;
      // React handles controlled checkboxes via click events rather than synthetic change events.
      element.click();
    }
    return true;
  } else {
    const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
    setter?.call(element, value);
  }
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

function getChoiceButtons(element) {
  if (!element.matches?.('[role="group"], fieldset')) return [];
  return Array.from(element.querySelectorAll('button[aria-pressed="true"], button[aria-pressed="false"]'));
}

function findAssociatedChoiceSelect(element) {
  if (!element.dataset.voiceField) return null;
  const container = element.closest('.field-label') || element.parentElement;
  return Array.from(container?.querySelectorAll('select') || [])
    .find((select) => select.dataset.voiceField === element.dataset.voiceField) || null;
}

function getCleanLabelText(labelElement) {
  if (!labelElement) return '';
  const clone = labelElement.cloneNode(true);
  clone.querySelectorAll('select, input, textarea, [role="group"], .field-hint, .required-mark').forEach((node) => node.remove());
  return clone.textContent.replace(/\s+/g, ' ').trim();
}

function getFieldLabel(element) {
  const legend = element.matches?.('fieldset') ? element.querySelector('legend')?.textContent : '';
  const labelText = getCleanLabelText(element.labels?.[0] || element.closest('label'));
  return (element.dataset.voiceFieldLabel || element.getAttribute('aria-label') || legend || labelText || element.placeholder || element.name || element.id || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

function getFillableControls(form) {
  const nativeControls = Array.from(form.querySelectorAll('input, textarea, select'))
    .filter((element) => {
      if (element.disabled || element.type === 'radio') return false;
      if (element.tagName === 'SELECT' && element.dataset.voiceField) {
        const container = element.closest('.field-label') || element.parentElement;
        const representedByGroup = Array.from(container?.querySelectorAll('[role="group"], fieldset') || [])
          .some((group) => group.dataset.voiceField === element.dataset.voiceField && getChoiceButtons(group).length > 0);
        if (representedByGroup) return false;
      }
      if (element.tagName !== 'INPUT') return true;
      return ['text', 'email', 'tel', 'number', 'date', 'checkbox', 'search'].includes(element.type);
    });
  const choiceGroups = Array.from(form.querySelectorAll('[role="group"], fieldset'))
    .filter((element) => getChoiceButtons(element).length > 0);
  return [...nativeControls, ...choiceGroups];
}

function getFieldContext(element) {
  const itemCard = element.closest('.sale-item-card');
  if (itemCard) {
    const itemIndex = Array.from(itemCard.parentElement.children).indexOf(itemCard) + 1;
    return { group: `line_item_${itemIndex}`, context: `Line item ${itemIndex}` };
  }

  const section = element.closest('section');
  const sectionTitle = section?.querySelector('h2')?.textContent?.trim();
  const dialog = element.closest('[role="dialog"]');
  const dialogTitle = dialog?.getAttribute('aria-labelledby')
    ? document.getElementById(dialog.getAttribute('aria-labelledby'))?.textContent?.trim()
    : '';
  return { group: '', context: sectionTitle || dialogTitle || '' };
}


function getFormFields(controls) {
  return controls.map((element, index) => {
    const choiceButtons = getChoiceButtons(element);
    const inputType = ['text', 'email', 'tel', 'number', 'date', 'checkbox'].includes(element.type) ? element.type : 'text';
    const field = {
      key: `field_${index}`,
      name: element.dataset.voiceField || element.name || element.id || '',
      label: getFieldLabel(element),
      type: choiceButtons.length || element.tagName === 'SELECT' ? 'select' : element.tagName === 'TEXTAREA' ? 'textarea' : inputType,
      ...getFieldContext(element),
      required: Boolean(element.required),
    };
    if (choiceButtons.length) {
      const options = choiceButtons.map((button) => ({
        value: button.dataset.voiceValue || button.value || button.textContent.trim(),
        label: button.textContent.trim(),
      }));
      const relatedSelect = findAssociatedChoiceSelect(element);
      if (relatedSelect) {
        options.push(...Array.from(relatedSelect.options)
          .filter((option) => String(option.value).trim() !== '')
          .map((option) => ({ value: option.value, label: option.text.trim() })));
      }
      field.options = [...new Map(options.filter((option) => option.value).map((option) => [option.value, option])).values()];
    } else if (element.tagName === 'SELECT') {
      field.options = Array.from(element.options)
        .filter((option) => String(option.value).trim() !== '')
        .map((option) => ({ value: option.value, label: option.text.trim() }));
    }
    if (element.min !== '') field.min = element.min;
    if (element.max !== '') field.max = element.max;
    if (element.step !== '') field.step = element.step;
    if (element.maxLength >= 0 && element.maxLength <= 50000) field.max_length = element.maxLength;
    return field;
  });
}

function safeFieldValue(element, value, field) {
  const choiceButtons = getChoiceButtons(element);
  if (choiceButtons.length || element.tagName === 'SELECT') {
    if (!String(value).trim()) return null;
    const options = choiceButtons.length
      ? field.options
      : Array.from(element.options)
        .filter((option) => String(option.value).trim() !== '')
        .map((option) => ({ value: option.value, label: option.text.trim() }));
    return matchSelectOptionValue(options, value, field);
  }
  if (element.type === 'checkbox') {
    if (typeof value === 'boolean') return value;
    if (['true', 'yes', '1', 'checked'].includes(String(value).toLowerCase())) return true;
    if (['false', 'no', '0', 'unchecked'].includes(String(value).toLowerCase())) return false;
    return null;
  }
  if (isEmailField(field)) {
    const email = normalizeSpokenEmail(value);
    if (!email || (element.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) || (element.maxLength >= 0 && email.length > element.maxLength)) return null;
    return email;
  }
  if (isGstinField(field)) {
    const gstin = normalizeSpokenGstinForFill(value);
    return gstin ? gstin.toUpperCase() : null;
  }
  if (isUdyamField(field)) {
    const udyam = normalizeSpokenUdyam(value);
    return udyam && (element.maxLength < 0 || udyam.length <= element.maxLength) ? udyam : null;
  }
  const fieldDescription = `${field.name || ''} ${field.label || ''}`.toLowerCase();
  if (/\b(?:account_number|account number)\b/i.test(fieldDescription)) {
    const accountNumber = normalizeSpokenDigits(value);
    return /^\d{4,40}$/.test(accountNumber) ? accountNumber : null;
  }
  if (/\b(?:ifsc|ifsc code)\b/i.test(fieldDescription)) {
    const ifsc = normalizeSpokenIfsc(value);
    return /^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc) ? ifsc : null;
  }
  if (/\b(?:upi_id|upi id|upi)\b/i.test(fieldDescription)) {
    const upi = normalizeSpokenUpi(value);
    return /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$/.test(upi) ? upi : null;
  }
  if (element.type === 'number') {
    const number = Number(value);
    if (String(value).trim() === '' || !Number.isFinite(number)) return null;
    if (element.min !== '' && number < Number(element.min)) return null;
    if (element.max !== '' && number > Number(element.max)) return null;
    return String(value);
  }
  if (element.type === 'date') {
    return normalizeSpokenDate(value);
  }
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  let text = String(value).trim();
  if (field.group?.startsWith('line_item_') && /(?:description|item name|product name)/i.test(field.label)) {
    text = normalizeVoiceItemDescription(text);
  }
  return text && (element.maxLength < 0 || text.length <= element.maxLength) ? text : null;
}

export default function VoiceFormAssistant({ formRef, formSelector, label = 'Fill by voice' }) {
  const [listening, setListening] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [message, setMessage] = useState('Tap the microphone and describe the form details.');
  const recognitionRef = useRef(null);
  const recognitionInstanceRef = useRef(null);
  const transcriptRef = useRef('');
  const sessionTranscriptRef = useRef('');
  const stopRequestedRef = useRef(false);
  const restartingRef = useRef(false);
  const restartTimerRef = useRef(null);
  const mountedRef = useRef(true);
  const formFieldsRef = useRef([]);
  const formControlsRef = useRef([]);
  const activeFormRef = useRef(null);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      window.clearTimeout(restartTimerRef.current);
      recognitionRef.current?.abort();
      recognitionRef.current = null;
      recognitionInstanceRef.current = null;
    };
  }, []);

  const fillForm = async (form, rawTranscript) => {
    const finalTranscript = String(rawTranscript || '').trim();
    if (!finalTranscript) { setMessage('No speech was detected. Please try again.'); return; }
    if (!form) { setMessage('This form is not available.'); return; }
    setProcessing(true);
    setMessage('Matching your words to the form fields…');
    try {
      const spokenLineItems = extractSpokenLineItems(finalTranscript);
      if (spokenLineItems.length > 1) {
        const addItemButton = form.querySelector('.add-item-button');
        const existingItemCards = form.querySelectorAll('.sale-item-card').length;
        for (let index = existingItemCards; index < spokenLineItems.length; index += 1) {
          addItemButton?.click();
        }
        if (addItemButton && spokenLineItems.length > existingItemCards) {
          await new Promise((resolve) => {
            const started = Date.now();
            const waitForRows = () => {
              const rowCount = form.querySelectorAll('.sale-item-card').length;
              if (rowCount >= spokenLineItems.length || Date.now() - started > 1200) {
                resolve();
                return;
              }
              window.setTimeout(waitForRows, 25);
            };
            waitForRows();
          });
          const updatedControls = getFillableControls(form);
          formFieldsRef.current = getFormFields(updatedControls);
          formControlsRef.current = updatedControls;
        }
      }

      const modelValues = await mapVoiceFormFields(finalTranscript, formFieldsRef.current);
      const values = mergeVoiceFormValues({
        fields: formFieldsRef.current,
        modelValues,
        explicitValues: extractExplicitVoiceValues(finalTranscript, formFieldsRef.current),
        contactValues: extractSpokenContactValues(finalTranscript, formFieldsRef.current),
        spokenLineItems,
      });

      const emailField = formFieldsRef.current.find((field) => isEmailField(field));
      const spokenEmail = emailField ? values[emailField.key] : '';
      if (spokenEmail) {
        const hasExplicitName = /\b(?:customer\s+name|supplier\s+name|contact\s+name|name)\s*(?:is|:|=|hai)?\s*[A-Za-z]/i.test(finalTranscript);
        formFieldsRef.current.forEach((field) => {
          const fieldDescription = `${field.name || ''} ${field.label || ''}`.toLowerCase();
          const nameField = /\b(?:name|customer name|supplier name|contact name)\b/.test(fieldDescription);
          if (nameField && !hasExplicitName) delete values[field.key];
          if (nameField && values[field.key]) {
            const nameValue = String(values[field.key]).trim();
            if (nameValue.includes('@') || nameValue.includes('dot') || nameValue.includes('gmail')) delete values[field.key];
          }
        });
      }
      formFieldsRef.current.forEach((field, fieldIndex) => {
        const element = formControlsRef.current[fieldIndex];
        if (!element || element.value === undefined) return;
        if (['date', 'select', 'checkbox'].includes(field.type)) return;
        const editedValue = applyVoiceFieldEdit(finalTranscript, field, element.value);
        if (editedValue !== null) values[field.key] = editedValue;
      });

      if (!mountedRef.current) return;
      let filled = 0;
      const firstPassElements = new Set(formControlsRef.current);
      formFieldsRef.current.forEach((field, index) => {
        if (!Object.hasOwn(values, field.key)) return;
        const element = formControlsRef.current[index];
        if (!element?.isConnected || !form.contains(element)) return;
        const value = safeFieldValue(element, values[field.key], field);
        if (value === null) return;
        if (writeValue(element, value)) filled += 1;
      });

      // Second pass for conditionally rendered fields (e.g. bank_account_id, batch_number, expiry_date)
      await new Promise((resolve) => window.setTimeout(resolve, 40));
      if (!mountedRef.current) return;
      const nextControls = getFillableControls(form);
      const newControls = nextControls.filter((control) => !firstPassElements.has(control));
      if (newControls.length > 0) {
        const nextFields = getFormFields(nextControls);
        const newFields = nextFields.filter((_, idx) => !firstPassElements.has(nextControls[idx]));
        const conditionalValues = mergeVoiceFormValues({
          fields: nextFields,
          modelValues: {},
          explicitValues: extractExplicitVoiceValues(finalTranscript, nextFields),
          contactValues: {},
          spokenLineItems,
        });
        newFields.forEach((field) => {
          const controlIndex = nextControls.findIndex((_, idx) => nextFields[idx].key === field.key);
          const element = nextControls[controlIndex];
          if (!element?.isConnected || !form.contains(element) || !Object.hasOwn(conditionalValues, field.key)) return;
          const value = safeFieldValue(element, conditionalValues[field.key], field);
          if (value === null) return;
          if (writeValue(element, value)) filled += 1;
        });
      }

      setMessage(filled ? `Filled ${filled} field${filled === 1 ? '' : 's'}. Review everything before saving.` : 'I could not confidently match those details to this form. Try giving one detail at a time.');
    } catch (error) {
      if (mountedRef.current) setMessage(error?.response?.data?.message || 'AI form filling is unavailable. Please try again or type instead.');
    } finally {
      if (mountedRef.current) setProcessing(false);
    }
  };

  const start = () => {
    if (recognitionRef.current || listening || stopping) {
      const activeRecognition = recognitionRef.current;
      // Keep the instance id until the recognition wrapper emits onEnd. The
      // browser delivers the final words asynchronously after stop(); clearing
      // it here discards those words and makes the mic appear broken.
      if (activeRecognition && !stopping) {
        stopRequestedRef.current = true;
        window.clearTimeout(restartTimerRef.current);
        activeRecognition.stop();
      } else if (!activeRecognition && restartTimerRef.current && !stopping) {
        stopRequestedRef.current = true;
        window.clearTimeout(restartTimerRef.current);
        restartTimerRef.current = null;
        setListening(false);
        setStopping(false);
        const finalTranscript = sessionTranscriptRef.current;
        sessionTranscriptRef.current = '';
        void fillForm(activeFormRef.current, finalTranscript);
      }
      return;
    }
    if (processing) return;
    const form = formRef?.current || (formSelector ? document.querySelector(formSelector) : null);
    if (!form) { setMessage('This form is not available.'); return; }
    activeFormRef.current = form;
    const controls = getFillableControls(form);
    const fields = getFormFields(controls);
    if (!fields.length) { setMessage('No fillable fields are available in this form.'); return; }
    formFieldsRef.current = fields;
    formControlsRef.current = controls;
    if (!restartingRef.current) {
      transcriptRef.current = '';
      sessionTranscriptRef.current = '';
      stopRequestedRef.current = false;
    }
    restartingRef.current = false;
    const recognition = createBrowserSpeechRecognition({
      continuous: true,
      onTranscript: (transcript) => {
        if (!mountedRef.current || !recognitionInstanceRef.current || !recognition.is(recognitionInstanceRef.current) || !transcript) return;
        transcriptRef.current = transcript;
        setMessage(`Heard: ${transcript}`);
      },
      onStopping: () => { if (mountedRef.current) setStopping(true); },
      onError: (error) => {
        if (!mountedRef.current || error === 'aborted') return;
        stopRequestedRef.current = true;
        setStopping(false);
        if (error === 'stop-timeout' || error === 'stop-failed') {
          setListening(true);
          setMessage(error === 'stop-timeout'
            ? 'The browser is still stopping the microphone. Tap Stop listening to retry.'
            : 'The browser could not stop the microphone. Tap Stop listening to retry.');
          return;
        }
        recognitionRef.current = null;
        recognitionInstanceRef.current = null;
        setListening(false);
        setMessage(error === 'not-allowed' ? 'Microphone permission is blocked. Allow microphone access and try again.' : error || 'Voice input stopped. Please try again or type instead.');
      },
      onEnd: async (transcript) => {
        if (!mountedRef.current) return;
        const instanceId = recognitionInstanceRef.current;
        if (!instanceId || !recognition.is(instanceId)) return; // ignore stale callbacks
        recognitionRef.current = null;
        recognitionInstanceRef.current = null;
        const segment = (transcript || transcriptRef.current || '').trim();
        if (!stopRequestedRef.current) {
          sessionTranscriptRef.current = [sessionTranscriptRef.current, segment].filter(Boolean).join(' ').trim();
          transcriptRef.current = '';
          setListening(true);
          setStopping(false);
          restartTimerRef.current = window.setTimeout(() => {
            restartTimerRef.current = null;
            if (mountedRef.current && !stopRequestedRef.current) {
              restartingRef.current = true;
              start();
            }
          }, 120);
          return;
        }
        setListening(false);
        setStopping(false);
        stopRequestedRef.current = false;
        const finalTranscript = [sessionTranscriptRef.current, segment].filter(Boolean).join(' ').trim();
        sessionTranscriptRef.current = '';
        transcriptRef.current = '';
        await fillForm(form, finalTranscript);
      },
    });
    if (!recognition) { setMessage('Voice input requires a supported browser such as Chrome or Edge. Please type instead.'); return; }
    recognitionRef.current = recognition;
    recognitionInstanceRef.current = recognition.id;
    try { recognition.start(); setListening(true); setStopping(false); setMessage('Listening…'); }
    catch { recognitionRef.current = null; recognitionInstanceRef.current = null; setListening(false); setStopping(false); setMessage('Could not start voice input. Please try again.'); }
  };
  const review = () => {
    const form = formRef?.current || (formSelector ? document.querySelector(formSelector) : null);
    if (!form) {
      setMessage('This form is not available.');
      return;
    }
    form.querySelectorAll('input[name="gstin"]').forEach((gstinInput) => {
      gstinInput.setCustomValidity('');
      const gstin = gstinInput.value.trim().toUpperCase();
      if (gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) {
        gstinInput.setCustomValidity('Enter a valid 15-character GSTIN. Use this format: 27AAPFU0939F1ZV.');
      }
    });
    setMessage(form.reportValidity()
      ? 'All required fields look valid. Review the totals, then save.'
      : 'Please complete or correct the highlighted fields before saving.');
  };
  return <div className="voice-form-assistant"><button type="button" className={`voice-form-button${listening || stopping ? ' is-listening' : ''}`} onClick={start} aria-pressed={listening || stopping} aria-label={stopping ? 'Retry stopping microphone' : listening ? 'Stop listening and fill form' : processing ? 'Filling form' : label} title={stopping ? 'Retry stopping microphone' : listening ? 'Stop listening and fill form' : processing ? 'Filling form' : label} disabled={processing}><i className={`bx ${processing || stopping ? 'bx-loader-alt bx-spin' : listening ? 'bx-stop-circle' : 'bx-microphone'}`} /> {stopping ? 'Stopping microphone…' : listening ? 'Stop listening' : processing ? 'Filling form…' : label}</button><button type="button" className="voice-review-button" onClick={review}>Review form</button><small aria-live="polite">{message}</small></div>;
}

export function VoiceCommandButton({ onCommand, getCommandContext, label = 'Open by voice', variant = 'page' }) {
  const navigate = useNavigate();
  const [listening, setListening] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [status, setStatus] = useState('');
  const recognitionRef = useRef(null);
  const recognitionInstanceRef = useRef(null);
  const transcriptRef = useRef('');
  const processingRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; recognitionRef.current?.abort(); recognitionRef.current = null; recognitionInstanceRef.current = null; };
  }, []);

  const resolveTranscript = async (transcript) => {
    const text = transcript.trim();
    if (!text) { if (mountedRef.current) setStatus('No speech detected. Please try again.'); return; }
    const commandContext = getCommandContext?.();
    if (isDestructiveVoiceCommand(text, commandContext)) {
      if (mountedRef.current) setStatus('Voice deletion and removal commands are disabled. Please make changes manually.');
      return;
    }
    if (mountedRef.current) { setProcessing(true); setStatus('Understanding your request...'); }
    try {
      const intent = await resolveVoiceCommand(text, commandContext);
      if (intent.intent === 'unsupported-destructive-action') {
        if (mountedRef.current) setStatus('Voice deletion and removal commands are disabled. Please make changes manually.');
        return;
      }
      if (!intent.intent || intent.intent === 'unknown') {
        if (mountedRef.current) setStatus(commandContext
          ? 'I could not match a page command or search for the open page.'
          : 'I could not identify a page or form. Please try again.');
        return;
      }
      if (voiceRecordRoutes[intent.intent]) {
        setStatus('');
        navigate(voiceRecordRoutes[intent.intent], { state: { voiceCommand: intent } });
      } else if (voiceCommandRoutes[intent.intent]) {
        setStatus('');
        navigate(voiceCommandRoutes[intent.intent]);
      }
      else if (mountedRef.current && onCommand) {
        const handled = onCommand(intent);
        if (handled === false) setStatus('This voice command is not available on the current page.');
        else setStatus(intent.intent === 'search-current-page'
          ? formatVoiceSearchStatus(intent)
          : '');
      } else if (mountedRef.current) setStatus('This voice command is not available here.');
    } catch (error) {
      if (mountedRef.current) setStatus(error?.response?.data?.message || 'Voice command service is unavailable. Please try again.');
    } finally {
      processingRef.current = false;
      if (mountedRef.current) setProcessing(false);
    }
  };

  const start = () => {
    if (recognitionRef.current || listening || stopping) {
      const activeRecognition = recognitionRef.current;
      if (activeRecognition && !stopping) activeRecognition.stop();
      return;
    }
    if (processingRef.current) return;
    transcriptRef.current = '';
    const recognition = createBrowserSpeechRecognition({
      continuous: true,
      onTranscript: (transcript) => { if (mountedRef.current && recognitionInstanceRef.current && recognition.is(recognitionInstanceRef.current) && transcript) { transcriptRef.current = transcript; setStatus(`Heard: ${transcript}`); } },
      onStopping: () => { if (mountedRef.current) setStopping(true); },
      onError: (error) => {
        if (!mountedRef.current || error === 'aborted') return;
        recognitionRef.current = null;
        recognitionInstanceRef.current = null;
        setListening(false);
        setStopping(false);
        if (error === 'stop-timeout') { setStatus('The browser is still stopping the microphone. Tap Stop listening to retry.'); return; }
        if (error === 'stop-failed') { setStatus('The browser could not stop the microphone. Tap Stop listening to retry.'); return; }
        setStatus(error === 'not-allowed' ? 'Microphone permission is blocked. Allow access and try again.' : error || 'Voice input stopped. Please try again.');
      },
      onEnd: (transcript) => {
        if (!mountedRef.current) return;
        const instanceId = recognitionInstanceRef.current;
        if (!instanceId || !recognition.is(instanceId)) return; // ignore stale callbacks
        recognitionRef.current = null;
        recognitionInstanceRef.current = null;
        setListening(false);
        setStopping(false);
        const finalTranscript = (transcript || transcriptRef.current || '').trim();
        transcriptRef.current = '';
        if (finalTranscript && !processingRef.current) {
          processingRef.current = true;
          resolveTranscript(finalTranscript);
        }
      },
    });
    if (!recognition) { setStatus('Voice input requires a supported browser such as Chrome or Edge.'); return; }
    recognitionRef.current = recognition;
    recognitionInstanceRef.current = recognition.id;
    try {
      recognitionRef.current = recognition;
      recognition.start();
      setListening(true);
      setStopping(false);
      setStatus('Listening… tap to stop');
    } catch { recognitionRef.current = null; recognitionInstanceRef.current = null; setListening(false); setStopping(false); setStatus('Could not start voice input.'); }
  };
  return <div className={`voice-command-wrap${variant === 'header' ? ' voice-command-header' : ''}`}><button type="button" className={`voice-command-button${variant === 'header' ? ' topbar-voice-button' : ''}${listening || stopping ? ' is-listening' : ''}`} onClick={start} aria-pressed={listening || stopping} aria-label={stopping ? 'Retry stopping microphone' : listening ? 'Stop listening' : processing ? 'Understanding voice command' : label} title={status || (stopping ? 'Retry stopping microphone' : listening ? 'Stop listening' : 'Say what you want to open')} disabled={processing}><i className={`bx ${processing || stopping ? 'bx-loader-alt bx-spin' : listening ? 'bx-stop-circle' : 'bx-microphone'}`} /><span>{stopping ? 'Stopping…' : listening ? 'Stop listening' : processing ? 'Understanding…' : label}</span></button>{status && <small className={`voice-command-status${variant === 'header' ? ' topbar-voice-status' : ''}`} aria-live="polite">{status}</small>}</div>;
}
