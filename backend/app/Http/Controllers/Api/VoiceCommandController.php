<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AiAccountantSetting;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Validation\Rule;

class VoiceCommandController extends Controller
{
    public function resolve(Request $request): JsonResponse
    {
        $data = $request->validate([
            'transcript' => ['required', 'string', 'max:5000'],
            'page_context' => ['nullable', 'array'],
            'page_context.page' => ['required_with:page_context', 'string', 'max:60'],
            'page_context.label' => ['required_with:page_context', 'string', 'max:80'],
            'page_context.searchable_fields' => ['sometimes', 'array', 'max:20'],
            'page_context.searchable_fields.*' => ['required', 'string', 'max:60'],
            'page_context.filters' => ['sometimes', 'array', 'max:10'],
            'page_context.filters.*.field' => ['required', 'regex:/^[a-z][a-z0-9_]{0,49}$/'],
            'page_context.filters.*.label' => ['required', 'string', 'max:60'],
            'page_context.filters.*.type' => ['sometimes', 'string', Rule::in(['select', 'date', 'text'])],
            'page_context.filters.*.options' => ['sometimes', 'array', 'max:100'],
            'page_context.filters.*.options.*' => ['string', 'max:80'],
        ]);
        $pageContext = $data['page_context'] ?? null;

        // Resolve unambiguous app actions and filter resets locally before using the AI router.
        if ($local = $this->resolveLocalCommand($data['transcript'], $pageContext)) {
            return response()->json($local);
        }

        $setting = AiAccountantSetting::query()->first();
        if (! $setting || ! $setting->api_key || ! $setting->base_url || ! $setting->model) {
            return response()->json(['message' => 'Voice commands are not configured on the server.'], 503);
        }

        $system = <<<'PROMPT'
You are Karobar's voice navigation router. Understand English, Hindi written in Devanagari, and Hinglish/Roman Hindi. Interpret the user's meaning from the whole sentence, not exact phrases. Users may speak casually, use local grammar, omit words, or mix languages. Return ONLY valid JSON, with no markdown, using exactly this shape:
{"intent":"unknown","reference":null,"text":"","search":"","filters":[],"clear":false}

Allowed intents:
logout, new-business, search-current-page, unsupported-destructive-action,
view-dashboard, view-assistant, view-scan-bills, view-gst, view-reports, view-business-checkup,
view-cash-forecast, view-profit-by-product, view-cash-tally,
view-activity, view-month-end-close, view-chart-of-accounts, view-opening-balances,
view-import-data, view-settings, view-settings-business, view-settings-account, view-settings-notifications, view-help-support, view-reorder-list, view-expiring-stock,
view-sales, new-sale, edit-sale, view-purchases, new-purchase, edit-purchase,
view-customers, new-customer, edit-customer, view-suppliers, new-supplier, edit-supplier,
view-expenses, new-expense, edit-expense, view-banking, new-bank,
view-inventory, new-product, edit-product, new-category,
view-invoices, view-invoice, edit-invoice, new-credit-note, new-debit-note, view-journal, new-journal,
new-account, new-opening-balance, new-import-data, new-scan-bill, unknown.

Never perform, dispatch, or classify a destructive action. For any delete, remove-record, erase, or void request, return unsupported-destructive-action; users must do those manually. Use logout only for an explicit sign-out request. Use new-business to open the form to add a business. Use search-current-page only when an explicit find/search/filter request targets the active page described in the supplied context. Never use it to search a different page. Put free-text criteria in search and structured criteria in filters as an array of {"field":"...","value":"..."}, using only the supplied filter fields and option values. Use clear=true for explicit requests to clear the active page's search and filters. If the user mentions a record/page that is not the active table, do not redirect this search; classify the actual page navigation only when the user asks to open it. Use a new-* intent for requests to add/create/open a new form. Use edit-* when the user wants to change an existing record and extract its invoice, purchase, expense number, SKU, or person/product name into reference. Use view-* for requests to see/open/list a page without creating or editing. If the user says “open sales” it is view-sales; “open add new sale form” is new-sale. Do not invent a reference. Keep text as the meaning-preserving transcript. Do not answer the user; only classify the command.
PROMPT;
        $system .= ' Understand everyday Indian speech, incomplete grammar, speech-to-text mistakes, and mixed Hindi-English. Examples include: new sale page open karo, mujhe nayi sale bharni hai, sale ka form khol do, aaj ka purchase banana hai, kharcha add karna hai, customer jodna hai, supplier form kholo, product dalna hai, category bana do, credit note banao, journal entry kholo, add a chart account, dashboard kholo, scan bill open karo, GST page dikhao, reorder list dikhao, opening balances kholo, import data page kholo, invoice 27 dekhna hai, invoice 27 ko edit karna hai, purchase 12 badal do, mujhe woh invoice dikhao, and sales ka page kholo. Words like kholo, khol do, open karo, banana hai, bharni hai, jodna hai, dalna hai, badalna hai, sudharna hai, dekhna hai, and dikhao are action clues. If the user asks for a form to enter/add/create something, choose new-*. If the user asks to change/correct/update an existing record, choose edit-*. If the user asks to see/list/open existing records, choose view-*. Treat casual requests as intent, not exact commands. Extract references such as INV0027, PUR0001, EXP0001, SKU123, or a spoken person/product name. For an unambiguous request, never return unknown.';
        if ($pageContext) {
            $system .= "\nActive table context: ".json_encode([
                'today' => now()->toDateString(),
                'page' => $pageContext['page'],
                'label' => $pageContext['label'],
                'searchable_fields' => $pageContext['searchable_fields'] ?? [],
                'filters' => $pageContext['filters'] ?? [],
            ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            $system .= "\nWhen the user asks to find, show, search, or filter records on this active page (including phrases like \"show UPI sales\", \"Customer2 ki sales dikhao\", \"unpaid invoices\", \"from 1 Dec to 10 Dec\", \"today's expenses\", \"Groceries category\", \"last 60 days\", \"Cash account\"), ALWAYS use intent=\"search-current-page\". For date filters (from, to), convert spoken or relative dates (today, yesterday, this month, last month, last 7 days, 5 Dec) into YYYY-MM-DD using the provided today date. For example, on the Sales register, “find invoice INV0027” uses search=\"INV0027\"; “show sales paid by cash” uses filters=[{\"field\":\"payment_method\",\"value\":\"cash\"}]; “show UPI sales from 1 Dec” uses filters=[{\"field\":\"payment_method\",\"value\":\"upi\"},{\"field\":\"from\",\"value\":\"2026-12-01\"}]. Extract only the criteria, not the command words. Do not query or expose any business records.";
        }

        $payload = [
            'model' => $setting->model,
            'max_tokens' => 220,
            'temperature' => 0,
            'system' => $system,
            'messages' => [['role' => 'user', 'content' => $data['transcript']]],
        ];

        try {
            $response = Http::timeout(12)->withHeaders([
                'Accept' => 'application/json',
                'Content-Type' => 'application/json',
                'x-api-key' => $setting->api_key,
                'Authorization' => 'Bearer '.$setting->api_key,
                'anthropic-version' => '2023-06-01',
            ])->post(rtrim($setting->base_url, '/').'/v1/messages', $payload);
        } catch (\Throwable $exception) {
            report($exception);
            return response()->json(['message' => 'Voice command service is temporarily unavailable.'], 503);
        }

        if ($response->failed()) {
            return response()->json(['message' => 'Voice command service could not interpret this request.'], 502);
        }

        $text = collect($response->json('content', []))->where('type', 'text')->pluck('text')->implode("\n");
        if ($text === '') {
            $fallback = $response->json('choices.0.message.content');
            $text = is_string($fallback) ? $fallback : '';
        }
        $parsed = $this->parseJson($text);
        $allowed = [
            'logout', 'new-business', 'search-current-page', 'unsupported-destructive-action',
            'view-dashboard', 'view-assistant', 'view-scan-bills', 'view-gst', 'view-reports',
            'view-business-checkup', 'view-cash-forecast', 'view-profit-by-product', 'view-cash-tally',
            'view-activity', 'view-month-end-close', 'view-chart-of-accounts', 'view-opening-balances',
            'view-import-data', 'view-settings', 'view-settings-business', 'view-settings-account', 'view-settings-notifications',
            'view-help-support', 'view-reorder-list', 'view-expiring-stock',
            'view-sales', 'new-sale', 'edit-sale', 'view-purchases', 'new-purchase', 'edit-purchase',
            'view-customers', 'new-customer', 'edit-customer', 'view-suppliers', 'new-supplier', 'edit-supplier',
            'view-expenses', 'new-expense', 'edit-expense', 'view-banking', 'new-bank',
            'view-inventory', 'new-product', 'edit-product', 'new-category', 'view-invoices', 'view-invoice', 'edit-invoice',
            'new-credit-note', 'new-debit-note', 'view-journal', 'new-journal', 'new-account',
            'new-opening-balance', 'new-import-data', 'new-scan-bill', 'unknown',
        ];
        $intent = $this->normalizeIntent($parsed['intent'] ?? null, $allowed);
        $search = '';
        $filters = [];
        $clear = false;
        if ($intent === 'search-current-page') {
            $allowedFilters = collect($pageContext['filters'] ?? [])->keyBy('field');
            $clear = filter_var($parsed['clear'] ?? false, FILTER_VALIDATE_BOOLEAN);
            $search = $clear ? '' : (is_string($parsed['search'] ?? null) ? trim($parsed['search']) : '');
            if (! $clear && is_array($parsed['filters'] ?? null)) {
                foreach ($parsed['filters'] as $filter) {
                    if (! is_array($filter) || ! isset($filter['field']) || ! is_scalar($filter['value'] ?? null)) {
                        continue;
                    }
                    $definition = $allowedFilters->get($filter['field']);
                    if (! $definition) {
                        continue;
                    }
                    $normalizedValue = $this->normalizeFilterValue((string) $filter['value'], $definition);
                    if ($normalizedValue === null) {
                        continue;
                    }
                    $filters[$filter['field']] = $normalizedValue;
                }
            }
            if (! $pageContext || (! $clear && $search === '' && $filters === [])) {
                $intent = 'unknown';
            }
        }
        if ($pageContext && in_array($intent, ['unknown', 'view-'.$pageContext['page']], true)) {
            $fallbackSearch = $this->extractCurrentPageSearchFallback($data['transcript'], $pageContext);
            if ($fallbackSearch) {
                $intent = 'search-current-page';
                $clear = $fallbackSearch['clear'];
                $search = $fallbackSearch['search'];
                $filters = $fallbackSearch['filters'];
            }
        }
        $reference = isset($parsed['reference']) && is_scalar($parsed['reference']) ? trim((string) $parsed['reference']) : null;
        if (! $reference && preg_match('/\b(?:INV|PUR|EXP|SKU)[\s-]*[A-Z0-9]+\b/i', $data['transcript'], $match)) {
            $reference = strtoupper((string) preg_replace('/[\s-]+/', '', $match[0]));
        }

        // Speech models sometimes classify a local-language request as the
        // generic invoice list. Normalize the meaning when the sentence
        // clearly contains an invoice number and a view/edit action.
        $transcript = trim((string) $data['transcript']);
        $lowerTranscript = mb_strtolower($transcript, 'UTF-8');
        $invoiceReference = null;
        if (preg_match('/\b(?:invoice|inv|bill)\s*(?:number|no\.?|#)?\s*([0-9]{1,8})\b/i', $transcript, $match)) {
            $invoiceReference = 'INV'.str_pad($match[1], 4, '0', STR_PAD_LEFT);
        } elseif (preg_match('/\bINV[\s-]*([0-9]{1,8})\b/i', $transcript, $match)) {
            $invoiceReference = 'INV'.str_pad($match[1], 4, '0', STR_PAD_LEFT);
        }
        if ($invoiceReference && preg_match('/\b(open|show|view|see|display|preview|inspect|check|bring\s+up|dekh|dekhna|dikha|dikhana|khol|kholna|देख|दिखा|दिखाना|खोल|खोलना)\b/ui', $lowerTranscript)) {
            $intent = 'view-invoice';
            $reference = $invoiceReference;
        } elseif ($invoiceReference && preg_match('/\b(edit|update|change|modify|correct|fix|badal|badalna|sudhar|sudharna|edit करना|बदल|सुधार)\b/ui', $lowerTranscript)) {
            $intent = 'edit-invoice';
            $reference = $invoiceReference;
        }

        return response()->json([
            'intent' => $intent,
            'reference' => $reference,
            'text' => trim((string) ($parsed['text'] ?? $data['transcript'])),
            'search' => $intent === 'search-current-page' ? mb_substr($search, 0, 100) : '',
            'filters' => $intent === 'search-current-page'
                ? collect($filters)->map(fn (string $value, string $field): array => ['field' => $field, 'value' => $value])->values()
                : [],
            'clear' => $intent === 'search-current-page' && $clear,
        ]);
    }

    private function normalizeIntent(mixed $value, array $allowed): string
    {
        $raw = strtolower(trim((string) $value));
        $normalized = str_replace(['_', ' ', '/'], '-', $raw);
        $aliases = [
            'add-sale' => 'new-sale', 'create-sale' => 'new-sale', 'open-new-sale' => 'new-sale',
            'add-purchase' => 'new-purchase', 'create-purchase' => 'new-purchase', 'open-new-purchase' => 'new-purchase',
            'add-expense' => 'new-expense', 'create-expense' => 'new-expense',
            'add-customer' => 'new-customer', 'create-customer' => 'new-customer',
            'add-supplier' => 'new-supplier', 'create-supplier' => 'new-supplier',
            'add-product' => 'new-product', 'create-product' => 'new-product',
            'add-bank' => 'new-bank', 'create-bank' => 'new-bank',
            'add-category' => 'new-category', 'create-category' => 'new-category',
            'add-account' => 'new-account', 'create-account' => 'new-account',
            'add-opening-balance' => 'new-opening-balance', 'create-opening-balance' => 'new-opening-balance',
            'add-scan-bill' => 'new-scan-bill', 'create-scan-bill' => 'new-scan-bill',
            'open-invoice' => 'view-invoice', 'show-invoice' => 'view-invoice',
            'display-invoice' => 'view-invoice', 'preview-invoice' => 'view-invoice',
            'see-invoice' => 'view-invoice', 'inspect-invoice' => 'view-invoice',
        ];
        $normalized = $aliases[$normalized] ?? $normalized;
        return in_array($normalized, $allowed, true) ? $normalized : 'unknown';
    }

    private function resolveLocalCommand(string $transcript, ?array $pageContext = null): ?array
    {
        $text = mb_strtolower(trim($transcript), 'UTF-8');
        $text = preg_replace('/[!?.,]+/u', ' ', $text) ?? $text;
        $text = preg_replace('/\s+/u', ' ', $text) ?? $text;

        if ($pageContext && (
            preg_match('/\b(?:clear|reset|remove)\s+(?:(?:the|all)\s+)?(?:search|filters?)\b/u', $text)
            || preg_match('/\b(?:clear|reset)\s+all\b/u', $text)
            || preg_match('/\b(?:search|filter)\s+(?:clear|reset|hata(?:o|na)?|saaf)\b/u', $text)
            || preg_match('/\b(?:show|dikhao)\s+all\b/u', $text)
            || preg_match('/(?:साफ|हटाओ)\s*(?:करो|कर|दो)?/u', $text)
        )) {
            return [
                'intent' => 'search-current-page',
                'reference' => null,
                'text' => trim($transcript),
                'search' => '',
                'filters' => [],
                'clear' => true,
            ];
        }
        if (preg_match('/\b(?:delete|remove|erase|void)\b|(?:डिलीट|मिटा|हटा)/iu', $text)) {
            if (! $pageContext || ! preg_match('/\b(?:void|voided)\s+invoices?\b/u', $text)) {
                return ['intent' => 'unsupported-destructive-action', 'reference' => null, 'text' => trim($transcript)];
            }
        }
        if (preg_match('/\b(?:log\s*out|logout|sign\s*out|signout|log\s*off|sign\s+me\s+out|log\s+me\s+out)\b|(?:लॉग\s*आउट|साइन\s*आउट)/u', $text)) {
            return ['intent' => 'logout', 'reference' => null, 'text' => trim($transcript)];
        }
        if (preg_match('/\b(?:account\s*(?:&|and)?\s*security|change\s+password|account\s+profile|security\s+tab|account\s+tab)\b/u', $text)) {
            return ['intent' => 'view-settings-account', 'reference' => null, 'text' => trim($transcript)];
        }
        if (preg_match('/\b(?:notifications?\s+tab|in-?app\s+alerts?|notification\s+preferences?|notifications?\s+settings?)\b/u', $text)
            || ($pageContext && ($pageContext['page'] ?? '') === 'settings' && preg_match('/\bnotifications?\b/u', $text))) {
            return ['intent' => 'view-settings-notifications', 'reference' => null, 'text' => trim($transcript)];
        }
        if (preg_match('/\b(?:business\s+profile(?:\s+tab)?|business\s+tab|business\s+settings?)\b/u', $text)
            || ($pageContext && ($pageContext['page'] ?? '') === 'settings' && preg_match('/\bbusiness\b/u', $text))) {
            return ['intent' => 'view-settings-business', 'reference' => null, 'text' => trim($transcript)];
        }
        if ($pageContext && ($pageContext['page'] ?? '') === 'scan-bills') {
            if (preg_match('/\b(?:needs?\s+review|pending\s+review|unrecorded|review\s+bills?|review\s+records?)\b/u', $text)) {
                return [
                    'intent' => 'search-current-page',
                    'reference' => null,
                    'text' => trim($transcript),
                    'search' => '',
                    'filters' => [['field' => 'status', 'value' => 'needs_review']],
                    'clear' => false,
                ];
            }
            if (preg_match('/\b(?:recorded\s+(?:bills?|records?|expenses?)|show\s+recorded|only\s+recorded)\b/u', $text)) {
                return [
                    'intent' => 'search-current-page',
                    'reference' => null,
                    'text' => trim($transcript),
                    'search' => '',
                    'filters' => [['field' => 'status', 'value' => 'recorded']],
                    'clear' => false,
                ];
            }
            if (preg_match('/\b(?:all\s+(?:bills?|records?)|show\s+all\s+(?:bills?|records?))\b/u', $text)) {
                return [
                    'intent' => 'search-current-page',
                    'reference' => null,
                    'text' => trim($transcript),
                    'search' => '',
                    'filters' => [['field' => 'status', 'value' => 'all']],
                    'clear' => true,
                ];
            }
        }
        if (preg_match('/\b(?:(?:new|add|create)\s+(?:a\s+)?(?:business|busness|bussiness)|(?:business|busness|bussiness)\s+(?:form|add|create|new)|(?:business|busness|bussiness).{0,35}\bform)\b/u', $text)
            || preg_match('/(?:नया|नई)\s+(?:बिजनेस|व्यवसाय)|(?:बिजनेस|व्यवसाय)\s+फॉर्म/u', $text)) {
            return ['intent' => 'new-business', 'reference' => null, 'text' => trim($transcript)];
        }

        $viewInvoiceAction = preg_match('/\b(?:open|show|view|see|display|preview|inspect|check|bring up|dekh(?:o|na)?|dikha(?:o|na)?|dikhana|dekho|kholo|khol do)\b/u', $text);
        $invoiceNumber = null;
        if (preg_match('/\b(?:invoice|inv|bill)\s*(?:number|no\.?|#)?\s*(INV[\s-]*)?([0-9]{1,8})\b/i', $transcript, $match)
            || preg_match('/\bINV[\s-]*([0-9]{1,8})\b/i', $transcript, $match)
            || preg_match('/\b([0-9]{1,8})\s*(?:invoice|inv|bill)\b/i', $transcript, $match)) {
            $digits = $match[2] ?? $match[1];
            $invoiceNumber = 'INV'.str_pad(preg_replace('/\D/', '', $digits), 4, '0', STR_PAD_LEFT);
        }
        if ($viewInvoiceAction && $invoiceNumber) {
            $editAction = preg_match('/\b(?:edit|update|change|modify|correct|fix|badal|badalna|sudhar|sudharna)\b/u', $text);
            return [
                'intent' => $editAction ? 'edit-invoice' : 'view-invoice',
                'reference' => $invoiceNumber,
                'text' => trim($transcript),
            ];
        }
        $entities = [
            'dashboard' => ['new' => null, 'view' => 'dashboard', 'words' => ['dashboard', 'home page', 'home']],
            'assistant' => ['new' => null, 'view' => 'assistant', 'words' => ['ai accountant', 'accountant assistant', 'assistant']],
            'scan-bills' => ['new' => 'scan-bill', 'view' => 'scan-bills', 'words' => ['scan bills', 'scan bill', 'bill scanning', 'receipt scan']],
            'gst' => ['new' => null, 'view' => 'gst', 'words' => ['gst', 'tax reports', 'gst return']],
            'business-checkup' => ['new' => null, 'view' => 'business-checkup', 'words' => ['business checkup', 'business check-up']],
            'cash-forecast' => ['new' => null, 'view' => 'cash-forecast', 'words' => ['cash forecast']],
            'profit-by-product' => ['new' => null, 'view' => 'profit-by-product', 'words' => ['profit by product']],
            'reports' => ['new' => null, 'view' => 'reports', 'words' => ['reports', 'report']],
            'cash-tally' => ['new' => null, 'view' => 'cash-tally', 'words' => ['cash tally', 'cash count', 'cash balance']],
            'activity' => ['new' => null, 'view' => 'activity', 'words' => ['activity', 'audit log']],
            'month-end-close' => ['new' => null, 'view' => 'month-end-close', 'words' => ['month end close', 'month-end close', 'closing checklist']],
            'chart-of-accounts' => ['new' => 'account', 'view' => 'chart-of-accounts', 'words' => ['chart of accounts', 'chart account', 'ledger accounts']],
            'opening-balances' => ['new' => 'opening-balance', 'view' => 'opening-balances', 'words' => ['opening balances', 'opening balance']],
            'import-data' => ['new' => 'import-data', 'view' => 'import-data', 'words' => ['import data', 'data import']],
            'settings' => ['new' => null, 'view' => 'settings', 'words' => ['settings', 'preferences']],
            'help-support' => ['new' => null, 'view' => 'help-support', 'words' => ['help and support', 'help support', 'support', 'help']],
            'reorder-list' => ['new' => null, 'view' => 'reorder-list', 'words' => ['reorder list', 'reorder', 'low stock']],
            'expiring-stock' => ['new' => null, 'view' => 'expiring-stock', 'words' => ['expiring stock', 'expiry list', 'expiring products']],
            'credit-notes' => ['new' => 'credit-note', 'view' => null, 'words' => ['credit note', 'credit notes']],
            'debit-notes' => ['new' => 'debit-note', 'view' => null, 'words' => ['debit note', 'debit notes']],
            'sales' => ['new' => 'sale', 'words' => ['sales', 'sale', 'bikri', 'becha', 'beche', 'bechi']],
            'purchases' => ['new' => 'purchase', 'words' => ['purchase', 'purchases', 'kharid', 'kharida', 'kharidi', 'kharide']],
            'expenses' => ['new' => 'expense', 'words' => ['expense', 'expenses', 'kharcha', 'kharch', 'kharche']],
            'customers' => ['new' => 'customer', 'words' => ['customer', 'customers', 'client', 'grahak']],
            'suppliers' => ['new' => 'supplier', 'words' => ['supplier', 'suppliers', 'vendor', 'vikreta']],
            'categories' => ['new' => 'category', 'view' => null, 'words' => ['category', 'categories']],
            'inventory' => ['new' => 'product', 'words' => ['inventory', 'product', 'products', 'item', 'maal', 'samaan']],
            'journals' => ['new' => 'journal', 'view' => 'journal', 'words' => ['journal', 'journals', 'adjustment']],
            'banking' => ['new' => 'bank', 'words' => ['bank', 'banking', 'account']],
            'invoices' => ['new' => 'sale', 'words' => ['invoice', 'invoices', 'bill', 'bills']],
        ];
        $entity = null;
        foreach ($entities as $name => $definition) {
            foreach ($definition['words'] as $word) {
                if (preg_match('/(?:^|\s)'.preg_quote($word, '/').'(?=\s|$)/u', $text)) {
                    $entity = $name;
                    break 2;
                }
            }
        }
        if (! $entity) return null;

        $newRequest = preg_match('/\b(?:new|add|create|make|prepare|issue|import|form|banana|banani|banao|bharna|bharni|jodna|jod do|daalna|daal do)\b/u', $text)
            || ($entity === 'journals' && preg_match('/\bjournal\s+entry\b/u', $text));
        $viewRequest = preg_match('/\b(?:go(?:\s+to)?|navigate(?:\s+to)?|take me to|open|show|view|see|display|preview|inspect|check|list|page|dekh(?:o|na)?|dikha(?:o|na)?|dikhana|dekho|kholo|khol do)\b/u', $text);
        $viewEntity = array_key_exists('view', $entities[$entity]) ? $entities[$entity]['view'] : $entity;
        $intent = $newRequest && $entities[$entity]['new']
            ? 'new-'.$entities[$entity]['new']
            : ($viewRequest && $viewEntity ? 'view-'.$viewEntity : null);
        if (! $intent) return null;

        // Do not hijack active-page search/filter phrases ("show UPI sales", "show customer Rahul",
        // "show unpaid invoices", "show cash expenses") as generic view-<current-page> navigation.
        if ($pageContext && $intent === 'view-'.$pageContext['page'] && $this->looksLikeCurrentPageSearch($text, $pageContext)) {
            return null;
        }

        $reference = null;
        if ($entity === 'invoices' && $intent === 'view-invoices') {
            if (preg_match('/\b(?:invoice|inv|bill)\s*(?:number|no\.?|#)?\s*([0-9]{1,8})\b/i', $transcript, $match)) {
                $reference = 'INV'.str_pad($match[1], 4, '0', STR_PAD_LEFT);
                $intent = preg_match('/\b(?:edit|update|change|correct|fix)\b/u', $text) ? 'edit-invoice' : 'view-invoice';
            } elseif (preg_match('/\bINV[\s-]*([0-9]{1,8})\b/i', $transcript, $match)) {
                $reference = 'INV'.str_pad($match[1], 4, '0', STR_PAD_LEFT);
                $intent = preg_match('/\b(?:edit|update|change|correct|fix)\b/u', $text) ? 'edit-invoice' : 'view-invoice';
            }
        }

        return ['intent' => $intent, 'reference' => $reference, 'text' => trim($transcript)];
    }

    private function normalizeFilterValue(string $rawValue, array $definition): ?string
    {
        $value = trim($rawValue);
        if ($value === '') {
            return null;
        }
        $field = $definition['field'] ?? '';
        $type = $definition['type'] ?? (in_array($field, ['from', 'to'], true) ? 'date' : 'select');
        if ($type === 'date' || in_array($field, ['from', 'to'], true)) {
            return $this->normalizeFilterDate($value);
        }

        $options = $definition['options'] ?? [];
        if ($options === []) {
            return $value;
        }

        $lower = mb_strtolower($value, 'UTF-8');
        $synonyms = [
            'asset' => 'assets',
            'liability' => 'liabilities',
            'expense' => 'expenses',
            'voided' => 'void',
            'cancelled' => 'void',
            'canceled' => 'void',
            'not paid' => 'unpaid',
            'not paid yet' => 'unpaid',
            'pending' => 'unpaid',
            'due' => 'unpaid',
            'baaki' => 'unpaid',
            'baki' => 'unpaid',
            'udhaar' => 'credit',
            'udhar' => 'credit',
            'bank transfer' => 'bank',
            'neft' => 'bank',
            'rtgs' => 'bank',
            'imps' => 'bank',
            'gpay' => 'upi',
            'google pay' => 'upi',
            'phonepe' => 'upi',
            'phone pe' => 'upi',
            'paytm' => 'upi',
        ];
        $mapped = $synonyms[$lower] ?? $lower;

        foreach ($options as $candidate) {
            if (mb_strtolower($candidate, 'UTF-8') === $mapped || mb_strtolower($candidate, 'UTF-8') === $lower) {
                return $candidate;
            }
        }

        // Support unique partial match for dynamic options (categories or chart-of-account labels)
        if (mb_strlen($lower, 'UTF-8') >= 2) {
            $matches = array_values(array_filter(
                $options,
                fn (string $candidate): bool => str_contains(mb_strtolower($candidate, 'UTF-8'), $lower)
            ));
            if (count($matches) === 1) {
                return $matches[0];
            }
        }

        return null;
    }

    private function normalizeFilterDate(string $raw): ?string
    {
        $lower = mb_strtolower(trim($raw), 'UTF-8');
        if ($lower === '') return null;
        if (in_array($lower, ['today', 'aaj'], true)) return now()->toDateString();
        if (in_array($lower, ['yesterday', 'kal', 'beeta hua kal'], true)) return now()->subDay()->toDateString();
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $lower)) {
            return $lower;
        }
        try {
            return Carbon::parse($raw)->toDateString();
        } catch (\Throwable) {
            return null;
        }
    }

    private function looksLikeCurrentPageSearch(string $text, array $pageContext): bool
    {
        if (preg_match('/\b(?:search|find|filter|where|with|from|to|between|since|today|aaj|yesterday|kal|this\s+month|last\s+month|days?|paid|unpaid|void|voided|active|cash|upi|card|bank|credit|udha+r|category|account|assets?|liabilit(?:y|ies)|equity|income|expenses?|dhundo|khojo|wale|wali|ka|ki|ke|for|by|of|named)\b/u', $text)) {
            return true;
        }
        foreach (($pageContext['filters'] ?? []) as $filter) {
            foreach (($filter['options'] ?? []) as $option) {
                $opt = mb_strtolower(trim((string) $option), 'UTF-8');
                if ($opt !== '' && preg_match('/(?:^|\s)'.preg_quote($opt, '/').'(?=\s|$)/u', $text)) {
                    return true;
                }
            }
        }
        return false;
    }

    private function extractCurrentPageSearchFallback(string $transcript, array $pageContext): ?array
    {
        $text = mb_strtolower(trim($transcript), 'UTF-8');
        $allowedFilters = collect($pageContext['filters'] ?? [])->keyBy('field');
        $filters = [];

        // Match optioned filters from explicit keywords/synonyms
        foreach ($allowedFilters as $field => $definition) {
            $options = $definition['options'] ?? [];
            if ($options === []) continue;

            if ($field === 'payment_method') {
                $map = [
                    'upi' => '/\b(?:upi|gpay|google\s*pay|phone\s*pe|phonepe|paytm)\b/i',
                    'credit' => '/\b(?:credit|udha+r)\b/i',
                    'unpaid' => '/\b(?:unpaid|not\s+paid(?:\s+yet)?|pending|baaki|baki)\b/i',
                    'card' => '/\b(?:card|debit\s*card|credit\s*card)\b/i',
                    'bank' => '/\b(?:bank(?:\s+transfer)?|neft|rtgs|imps)\b/i',
                    'cash' => '/\b(?:cash|nakad)\b/i',
                ];
                foreach ($map as $val => $pattern) {
                    if (in_array($val, $options, true) && preg_match($pattern, $transcript)) {
                        $filters[$field] = $val;
                        break;
                    }
                }
            } elseif ($field === 'status') {
                $map = [
                    'void' => '/\b(?:void|voided|cancelled|canceled)\b/i',
                    'unpaid' => '/\b(?:unpaid|due|pending|baaki|baki)\b/i',
                    'paid' => '/\b(?:paid)\b/i',
                    'active' => '/\b(?:active)\b/i',
                ];
                foreach ($map as $val => $pattern) {
                    if (in_array($val, $options, true) && preg_match($pattern, $transcript)) {
                        $filters[$field] = $val;
                        break;
                    }
                }
            } elseif ($field === 'days') {
                if (preg_match('/\b(30|60|90)\s*days?\b/i', $transcript, $m) && in_array($m[1], $options, true)) {
                    $filters[$field] = $m[1];
                }
            } else {
                foreach ($options as $option) {
                    $optLower = mb_strtolower($option, 'UTF-8');
                    $candidates = [$optLower];
                    if (str_contains($optLower, '·')) {
                        foreach (explode('·', $optLower) as $part) {
                            $trimmed = trim($part);
                            if (mb_strlen($trimmed, 'UTF-8') >= 2) $candidates[] = $trimmed;
                        }
                    }
                    foreach ($candidates as $candidate) {
                        if (preg_match('/(?:^|\s)'.preg_quote($candidate, '/').'(?=\s|$|[.,!?])/u', $text)) {
                            $filters[$field] = $option;
                            break 2;
                        }
                    }
                }
            }
        }

        // Match date filters (from/to)
        if ($allowedFilters->has('from') || $allowedFilters->has('to')) {
            if (preg_match('/\b(?:today|aaj)\b/i', $transcript)) {
                $today = now()->toDateString();
                if ($allowedFilters->has('from')) $filters['from'] = $today;
                if ($allowedFilters->has('to')) $filters['to'] = $today;
            } elseif (preg_match('/\b(?:yesterday|beeta\s+hua\s+kal|kal)\b/i', $transcript)) {
                $yesterday = now()->subDay()->toDateString();
                if ($allowedFilters->has('from')) $filters['from'] = $yesterday;
                if ($allowedFilters->has('to')) $filters['to'] = $yesterday;
            } elseif (preg_match('/\bthis\s+month\b/i', $transcript)) {
                if ($allowedFilters->has('from')) $filters['from'] = now()->startOfMonth()->toDateString();
                if ($allowedFilters->has('to')) $filters['to'] = now()->endOfMonth()->toDateString();
            } elseif (preg_match('/\blast\s+month\b/i', $transcript)) {
                $prev = now()->subMonthNoOverflow();
                if ($allowedFilters->has('from')) $filters['from'] = $prev->copy()->startOfMonth()->toDateString();
                if ($allowedFilters->has('to')) $filters['to'] = $prev->copy()->endOfMonth()->toDateString();
            } elseif (preg_match('/\blast\s+(\d+)\s*days?\b/i', $transcript, $m)) {
                if ($allowedFilters->has('from')) $filters['from'] = now()->subDays(max(1, (int) $m[1]))->toDateString();
                if ($allowedFilters->has('to')) $filters['to'] = now()->toDateString();
            }
        }

        $search = '';
        if (preg_match('/\b(?:INV|PUR|EXP|SKU)[\s-]*[A-Z0-9]+\b/i', $transcript, $refMatch)) {
            $search = strtoupper((string) preg_replace('/[\s-]+/', '', $refMatch[0]));
        }

        if ($search === '' && $filters === []) {
            return null;
        }

        return [
            'clear' => false,
            'search' => $search,
            'filters' => $filters,
        ];
    }

    private function parseJson(string $text): array
    {
        $text = trim(preg_replace('/^```(?:json)?|```$/mi', '', $text));
        $decoded = json_decode($text, true);
        if (is_array($decoded)) return $decoded;
        $start = strpos($text, '{');
        $end = strrpos($text, '}');
        if ($start !== false && $end !== false && $end > $start) {
            $decoded = json_decode(substr($text, $start, $end - $start + 1), true);
            if (is_array($decoded)) return $decoded;
        }
        return [];
    }
}
