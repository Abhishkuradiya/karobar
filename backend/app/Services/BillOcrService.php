<?php

namespace App\Services;

use App\Models\AiAccountantSetting;
use App\Models\Business;
use App\Models\Product;
use App\Models\ScanBill;
use App\Models\Supplier;
use App\Models\User;
use Carbon\Carbon;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

class BillOcrService
{
    private const EXPENSE_CATEGORIES = [
        'rent', 'electricity', 'salary', 'fuel', 'transport', 'internet',
        'office_expenses', 'repairs', 'advertising', 'travel', 'bank_charges',
        'miscellaneous', 'insurance', 'telephone', 'maintenance', 'professional_fees',
        'packaging', 'taxes_licenses', 'other',
    ];

    private const EXPENSE_GST_RATES = [0, 5, 12, 18, 28];

    private const EXPENSE_PAYMENT_METHODS = ['cash', 'upi', 'bank', 'card', 'unpaid'];

    public function extract(
        ScanBill $bill,
        User $user,
        Business $business,
        string $clientText = '',
        array $clientPageImages = []
    ): ScanBill {
        $disk = Storage::disk('local');
        if (! $disk->exists($bill->file_path)) {
            $bill->update([
                'ocr_status' => 'failed',
                'ocr_error' => 'Stored bill file could not be located.',
                'extracted_at' => now(),
            ]);

            return $bill->fresh();
        }

        $binary = (string) $disk->get($bill->file_path);
        $mime = strtolower((string) $bill->mime_type);
        $isPdf = $mime === 'application/pdf' || str_ends_with(strtolower($bill->original_name), '.pdf');

        $pageImages = $this->normalizePageImages($clientPageImages);
        $extractedText = trim(mb_convert_encoding($clientText, 'UTF-8', 'UTF-8'));

        if ($isPdf) {
            $serverText = $this->extractPdfText($binary);
            if ($extractedText === '') {
                $extractedText = $serverText;
            }
            if (empty($pageImages)) {
                $pageImages = $this->extractPdfJpegImages($binary);
            }
        } else {
            $imageInfo = @getimagesizefromstring($binary);
            if ($imageInfo === false && empty($pageImages)) {
                // Synthetic test files or empty images skip remote OCR without failing the upload.
                if ($extractedText !== '') {
                    $rejection = $this->detectNonOutflowRejection([], $extractedText, $business);
                    if ($rejection !== null) {
                        return $this->markRejected($bill, 'local_parser', $rejection);
                    }

                    $localData = $this->normalizeExtracted($this->parseLocally($extractedText, $bill, $business), $user, $business, $extractedText);
                    $bill->update([
                        'ocr_status' => 'extracted',
                        'ocr_provider' => 'local_parser',
                        'ocr_confidence' => $localData['confidence'],
                        'extracted_data' => $localData,
                        'ocr_error' => null,
                        'extracted_at' => now(),
                    ]);

                    return $bill->fresh();
                }

                $bill->update([
                    'ocr_status' => 'pending',
                    'ocr_provider' => null,
                    'ocr_confidence' => null,
                    'extracted_data' => null,
                    'ocr_error' => null,
                    'extracted_at' => null,
                ]);

                return $bill->fresh();
            }

            if ($imageInfo !== false && in_array($imageInfo['mime'] ?? '', ['image/jpeg', 'image/png', 'image/webp', 'image/gif'], true)) {
                $pageImages = [[
                    'mime_type' => $imageInfo['mime'],
                    'data' => base64_encode($binary),
                ]];
            }
        }

        $setting = AiAccountantSetting::query()->first();
        $aiError = null;

        if ($setting) {
            try {
                $aiResult = $this->extractWithAi($setting, $bill, $user, $business, $binary, $isPdf, $extractedText, $pageImages, $aiError);
                if ($aiResult !== null) {
                    $rejection = $this->detectNonOutflowRejection($aiResult, $extractedText, $business);
                    if ($rejection !== null) {
                        return $this->markRejected($bill, 'ai_vision', $rejection);
                    }

                    $normalized = $this->normalizeExtracted($aiResult, $user, $business, $extractedText);
                    $bill->update([
                        'ocr_status' => 'extracted',
                        'ocr_provider' => 'ai_vision',
                        'ocr_confidence' => $normalized['confidence'],
                        'extracted_data' => $normalized,
                        'ocr_error' => null,
                        'extracted_at' => now(),
                    ]);

                    return $bill->fresh();
                }
            } catch (\Throwable $e) {
                $aiError = 'AI OCR service did not respond cleanly.';
            }
        }

        if ($extractedText !== '') {
            $localParsed = $this->parseLocally($extractedText, $bill, $business);
            $rejection = $this->detectNonOutflowRejection($localParsed, $extractedText, $business);
            if ($rejection !== null) {
                return $this->markRejected($bill, 'local_parser', $rejection);
            }

            $normalized = $this->normalizeExtracted($localParsed, $user, $business, $extractedText);
            $bill->update([
                'ocr_status' => 'extracted',
                'ocr_provider' => 'local_parser',
                'ocr_confidence' => $normalized['confidence'],
                'extracted_data' => $normalized,
                'ocr_error' => $aiError,
                'extracted_at' => now(),
            ]);

            return $bill->fresh();
        }

        $bill->update([
            'ocr_status' => $setting ? 'failed' : 'pending',
            'ocr_provider' => null,
            'ocr_confidence' => null,
            'extracted_data' => null,
            'ocr_error' => $setting
                ? ($aiError ?: 'Could not extract readable bill fields from this file. You can re-scan or enter details manually.')
                : 'AI OCR provider is not configured on the server. Upload a text-searchable PDF or enter bill details manually.',
            'extracted_at' => now(),
        ]);

        return $bill->fresh();
    }

    private function extractWithAi(
        AiAccountantSetting $setting,
        ScanBill $bill,
        User $user,
        Business $business,
        string $binary,
        bool $isPdf,
        string $extractedText,
        array $pageImages,
        ?string &$aiError = null
    ): ?array {
        $suppliers = Supplier::where('user_id', $user->id)
            ->where('business_id', $business->id)
            ->orderBy('name')
            ->limit(50)
            ->get(['id', 'name', 'gstin', 'mobile'])
            ->toArray();

        $products = Product::where('user_id', $user->id)
            ->where('business_id', $business->id)
            ->orderBy('name')
            ->limit(60)
            ->get(['id', 'name', 'sku', 'hsn_sac', 'gst_rate', 'purchase_price'])
            ->toArray();

        $context = [
            'business_name' => $business->name,
            'business_gstin' => $business->gstin,
            'gst_registered' => $business->gst_registration_type !== 'not_registered',
            'today' => now()->toDateString(),
            'categories' => self::EXPENSE_CATEGORIES,
            'suppliers' => $suppliers,
            'products' => $products,
        ];

        $promptText = "Perform high-accuracy OCR and extract all structured fields from this bill/receipt ({$bill->original_name}).";
        if ($extractedText !== '') {
            $promptText .= "\n\n[Extracted document text]\n".Str::limit($extractedText, 60000, '');
        }

        $contentBlocks = [['type' => 'text', 'text' => $promptText]];
        foreach ($pageImages as $image) {
            $contentBlocks[] = [
                'type' => 'image',
                'source' => [
                    'type' => 'base64',
                    'media_type' => $image['mime_type'],
                    'data' => $image['data'],
                ],
            ];
        }
        if ($isPdf && empty($pageImages) && strlen($binary) <= 8 * 1024 * 1024) {
            $contentBlocks[] = [
                'type' => 'document',
                'source' => [
                    'type' => 'base64',
                    'media_type' => 'application/pdf',
                    'data' => base64_encode($binary),
                ],
            ];
        }

        $system = <<<'PROMPT'
You are an enterprise OCR & Indian GST accounting extraction engine for Karobar.
Read the uploaded document carefully and return ONLY a single valid JSON object (no markdown, no explanation) with this exact structure:
{
  "flow_direction": "outflow" | "inflow" | "non_bill",
  "document_type": "expense" | "purchase" | "sales_invoice" | "payment_receipt" | "income_voucher" | "non_bill",
  "rejection_reason": string or null,
  "seller_name": string or null,
  "seller_gstin": 15-character uppercase GSTIN string or null,
  "buyer_name": string or null,
  "buyer_gstin": 15-character uppercase GSTIN string or null,
  "vendor_name": string or null,
  "vendor_gstin": 15-character uppercase GSTIN string or null,
  "vendor_mobile": 10-digit phone string or null,
  "vendor_email": string or null,
  "vendor_state": Indian state or union territory name of the vendor/seller or null,
  "vendor_address": vendor/seller full street address or null,
  "supplier_id": matching integer id from suppliers context or null,
  "invoice_number": string or null,
  "invoice_date": "YYYY-MM-DD" or null,
  "category": one of categories context,
  "payment_method": "cash" | "upi" | "bank" | "card" | "unpaid",
  "subtotal": pre-tax taxable amount as number or null,
  "gst_rate": GST percentage (0, 5, 12, 18, or 28) as number,
  "tax_amount": total GST tax amount (CGST+SGST or IGST) as number or null,
  "total_amount": final payable bill total as number or null,
  "claim_input_tax_credit": boolean (true if vendor GSTIN + GST tax shown and business is GST registered, else false),
  "confidence": integer 0 to 100 estimating extraction certainty,
  "line_items": [{"product_id": integer or null, "description": string, "quantity": number, "unit_rate": number, "gst_rate": number, "discount": number, "hsn_sac": string or null}],
  "note": concise 1-line summary including bill number and key items/purpose,
  "raw_text": concise plain-text transcription of the main header, GST, and total lines
}
Rules:
- OUTFLOW vs INFLOW CLASSIFICATION IS CRITICAL:
  - Set "flow_direction": "outflow" ONLY when this is an expense bill, utility bill, vendor receipt, cash memo, or supplier purchase invoice where money leaves the business (a third-party seller/vendor billing context.business_name or an expense paid by the business).
  - Set "flow_direction": "inflow" and "rejection_reason": concise explanation whenever the document is a Sales Invoice, Outward Supply invoice, Customer Billing Receipt, Proforma/Quotation, Income Voucher, or Customer Payment Receipt (especially when context.business_name or context.business_gstin appears as the Seller / Issuer / Supplier, or it records incoming money from a customer).
  - Set "flow_direction": "non_bill" and "rejection_reason": concise explanation if the image/PDF is not a financial bill (e.g., ID card, letter, blank page).
- For valid outflow bills, use "purchase" for multi-item inventory/goods supplier invoices, and "expense" for rent, electricity, fuel, internet, telephone, travel, repairs, stationery, courier, or service bills.
- Never invent values that are illegible or absent; return null instead of guessing.
- "subtotal" must be the taxable base BEFORE GST, and "total_amount" must be the grand total AFTER GST. If only total and tax/GST rate are shown, compute taxable subtotal accurately.
PROMPT;

        $payload = [
            'model' => $setting->model,
            'max_tokens' => min(max((int) $setting->max_tokens, 1600), 2500),
            'temperature' => 0,
            'system' => $system."\nBusiness context: ".json_encode($context),
            'messages' => [[
                'role' => 'user',
                'content' => count($contentBlocks) === 1 ? $promptText : $contentBlocks,
            ]],
        ];

        $client = Http::timeout(45)->withHeaders([
            'x-api-key' => $setting->api_key,
            'Authorization' => 'Bearer '.$setting->api_key,
            'anthropic-version' => '2023-06-01',
        ]);
        $endpoint = rtrim($setting->base_url, '/').'/v1/messages';
        $response = $client->post($endpoint, $payload);

        if (! $response->successful() && $extractedText !== '') {
            $response = $client->post($endpoint, [
                ...$payload,
                'messages' => [['role' => 'user', 'content' => $promptText]],
            ]);
        }

        if (! $response->successful()) {
            $aiError = 'AI OCR service returned status '.$response->status().'.';

            return null;
        }

        $json = $response->json();
        $text = collect($json['content'] ?? [])->where('type', 'text')->pluck('text')->implode("\n")
            ?: ($json['choices'][0]['message']['content'] ?? '');

        $parsed = $this->parseJsonObject($text);
        if (! is_array($parsed) && $extractedText !== '' && $isPdf) {
            $retry = $client->post($endpoint, [
                ...$payload,
                'messages' => [['role' => 'user', 'content' => $promptText]],
            ]);
            if ($retry->successful()) {
                $retryJson = $retry->json();
                $retryText = collect($retryJson['content'] ?? [])->where('type', 'text')->pluck('text')->implode("\n")
                    ?: ($retryJson['choices'][0]['message']['content'] ?? '');
                $parsed = $this->parseJsonObject($retryText);
            }
        }

        return is_array($parsed) ? $parsed : null;
    }

    private function parseLocally(string $text, ScanBill $bill, Business $business): array
    {
        $lines = array_values(array_filter(array_map('trim', preg_split('/\r?\n/', $text))));
        $lower = mb_strtolower($text);

        $vendorName = null;
        foreach ($lines as $line) {
            if (mb_strlen($line) < 3 || preg_match('/^(?:tax\s+invoice|sales\s+invoice|invoice|bill|receipt|cash\s+memo|gstin|date|page\s+\d+)/i', $line)) {
                continue;
            }
            $vendorName = Str::limit(preg_replace('/\s+/', ' ', $line), 120, '');
            break;
        }

        $businessGstin = strtoupper(preg_replace('/\s+/', '', (string) $business->gstin));
        $gstin = null;
        if (preg_match_all('/\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b/i', $text, $allGstins)) {
            $candidates = array_map('strtoupper', $allGstins[1]);
            foreach ($candidates as $candidate) {
                if ($businessGstin === '' || $candidate !== $businessGstin) {
                    $gstin = $candidate;
                    break;
                }
            }
            if ($gstin === null && ! empty($candidates)) {
                $gstin = $candidates[0];
            }
        }

        $mobile = null;
        if (preg_match('/(?:mob(?:ile)?|ph(?:one)?|tel|contact)\s*[:.#-]?\s*(?:\+?91[\s-]?)?([6-9]\d{9})\b/i', $text, $m)
            || preg_match('/(?:\+?91[\s-]?)?([6-9]\d{9})\b/', $text, $m)) {
            $mobile = $m[1];
        }

        $invoiceNumber = null;
        if (preg_match('/(?:inv(?:oice)?|bill|receipt|ref(?:erence)?)\s*(?:no\.?|number|#)\s*[:=-]?\s*([A-Z0-9][A-Z0-9\/_-]{1,29})/i', $text, $m)) {
            $invoiceNumber = strtoupper($m[1]);
        }

        $invoiceDate = null;
        if (preg_match('/(?:date|dated)\s*[:=-]?\s*(\d{4}[\/.-]\d{1,2}[\/.-]\d{1,2}|\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})/i', $text, $m)
            || preg_match('/\b(\d{4}-\d{2}-\d{2}|\d{1,2}[\/.-]\d{1,2}[\/.-]\d{4})\b/', $text, $m)) {
            try {
                $invoiceDate = Carbon::parse($m[1])->toDateString();
            } catch (\Throwable) {
                $invoiceDate = null;
            }
        }

        $totalAmount = null;
        if (preg_match('/(?:grand\s+total|net\s+payable|amount\s+(?:due|payable)|total\s+amount|invoice\s+total|total)\s*[:=-]?\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d{1,2})?)/i', $text, $m)) {
            $totalAmount = (float) str_replace(',', '', $m[1]);
        }

        $subtotal = null;
        if (preg_match('/(?:taxable\s+(?:value|amount)|sub\s*-?\s*total|base\s+amount)\s*[:=-]?\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d{1,2})?)/i', $text, $m)) {
            $subtotal = (float) str_replace(',', '', $m[1]);
        }

        $taxAmount = null;
        if (preg_match('/(?:total\s+gst|gst\s+amount|igst|tax\s+amount)\s*[:=-]?\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d{1,2})?)/i', $text, $m)) {
            $taxAmount = (float) str_replace(',', '', $m[1]);
        } elseif (preg_match('/cgst[^\d\n]*([\d,]+(?:\.\d{1,2})?)[\s\S]{0,60}?sgst[^\d\n]*([\d,]+(?:\.\d{1,2})?)/i', $text, $m)) {
            $taxAmount = (float) str_replace(',', '', $m[1]) + (float) str_replace(',', '', $m[2]);
        }

        $gstRate = 0;
        if (preg_match('/(?:igst|gst)\s*@?\s*(\d{1,2})\s*%/i', $text, $m)) {
            $gstRate = (float) $m[1];
        } elseif (preg_match('/(?:cgst|sgst)\s*@?\s*(\d{1,2}(?:\.\d+)?)\s*%/i', $text, $m)) {
            $gstRate = (float) $m[1] * 2;
        }

        $paymentMethod = match (true) {
            str_contains($lower, 'upi') || str_contains($lower, 'gpay') || str_contains($lower, 'phonepe') || str_contains($lower, 'paytm') => 'upi',
            str_contains($lower, 'neft') || str_contains($lower, 'rtgs') || str_contains($lower, 'imps') || str_contains($lower, 'bank transfer') => 'bank',
            str_contains($lower, 'credit card') || str_contains($lower, 'debit card') || str_contains($lower, 'visa') || str_contains($lower, 'mastercard') => 'card',
            str_contains($lower, 'unpaid') || str_contains($lower, 'payment due') || str_contains($lower, 'amount due') => 'unpaid',
            default => 'cash',
        };

        $category = match (true) {
            (bool) preg_match('/electricity|power|bescom|msedcl|bses|torrent power|kwh|meter/i', $lower) => 'electricity',
            (bool) preg_match('/petrol|diesel|fuel|iocl|hpcl|bpcl|cng/i', $lower) => 'fuel',
            (bool) preg_match('/broadband|fiber|fibre|internet|wifi|jiofiber|act corp/i', $lower) => 'internet',
            (bool) preg_match('/mobile|airtel|vodafone|vi\b|recharge|telephone/i', $lower) => 'telephone',
            (bool) preg_match('/rent|lease|landlord|tenancy/i', $lower) => 'rent',
            (bool) preg_match('/freight|courier|dtdc|delhivery|transport|logistics|delivery/i', $lower) => 'transport',
            (bool) preg_match('/hotel|flight|train|irctc|uber|ola|travel|cab/i', $lower) => 'travel',
            (bool) preg_match('/repair|service charge|plumber|electrician/i', $lower) => 'repairs',
            (bool) preg_match('/stationery|paper|toner|printer|cartridge|office/i', $lower) => 'office_expenses',
            (bool) preg_match('/insurance|policy|premium/i', $lower) => 'insurance',
            default => 'other',
        };

        $email = null;
        if (preg_match('/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i', $text, $m)) {
            $email = strtolower($m[0]);
        }

        $address = null;
        if (preg_match('/(?:(?:seller|supplier|vendor)\s+)?address\s*[:=-]\s*([^\r\n]{6,220})/i', $text, $m)) {
            $address = trim($m[1]);
        }

        $signals = collect([$vendorName, $gstin, $invoiceNumber, $invoiceDate, $totalAmount])->filter()->count();

        return [
            'document_type' => 'expense',
            'vendor_name' => $vendorName,
            'vendor_gstin' => $gstin,
            'vendor_mobile' => $mobile,
            'vendor_email' => $email,
            'vendor_state' => $gstin ? $this->stateFromGstin($gstin) : null,
            'vendor_address' => $address,
            'invoice_number' => $invoiceNumber,
            'invoice_date' => $invoiceDate,
            'category' => $category,
            'payment_method' => $paymentMethod,
            'subtotal' => $subtotal,
            'gst_rate' => $gstRate,
            'tax_amount' => $taxAmount,
            'total_amount' => $totalAmount,
            'claim_input_tax_credit' => $gstin !== null && ($gstRate > 0 || ($taxAmount ?? 0) > 0),
            'confidence' => min(92, 42 + ($signals * 10)),
            'line_items' => [],
            'note' => trim(collect([
                $invoiceNumber ? "Bill {$invoiceNumber}" : null,
                $vendorName,
            ])->filter()->implode(' · ')) ?: "Scanned bill: {$bill->original_name}",
            'raw_text' => Str::limit($text, 3000, ''),
        ];
    }

    private function normalizeExtracted(array $raw, User $user, Business $business, string $fallbackRawText = ''): array
    {
        $suppliers = Supplier::where('user_id', $user->id)
            ->where('business_id', $business->id)
            ->get(['id', 'name', 'gstin', 'mobile']);

        $products = Product::where('user_id', $user->id)
            ->where('business_id', $business->id)
            ->get(['id', 'name', 'sku', 'hsn_sac', 'gst_rate']);

        $compact = static fn (?string $v): string => preg_replace('/[^a-z0-9]+/', '', mb_strtolower(trim((string) $v)));
        $normalizeNum = static function ($v): ?float {
            if ($v === null || $v === '') {
                return null;
            }
            if (is_numeric($v)) {
                return (float) $v;
            }
            $cleaned = preg_replace('/[^0-9.-]/', '', str_replace(',', '', (string) $v));

            return is_numeric($cleaned) ? (float) $cleaned : null;
        };

        $vendorName = trim((string) ($raw['vendor_name'] ?? ''));
        $vendorGstin = strtoupper(preg_replace('/\s+/', '', (string) ($raw['vendor_gstin'] ?? '')));
        if (preg_match('/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/', $vendorGstin) !== 1) {
            $vendorGstin = '';
        }
        $vendorMobileDigits = preg_replace('/\D+/', '', (string) ($raw['vendor_mobile'] ?? ''));
        if (strlen($vendorMobileDigits) > 10 && str_starts_with($vendorMobileDigits, '91')) {
            $vendorMobileDigits = substr($vendorMobileDigits, -10);
        }
        $vendorMobile = strlen($vendorMobileDigits) === 10 ? $vendorMobileDigits : null;

        $matchedSupplier = ! empty($raw['supplier_id']) ? $suppliers->firstWhere('id', (int) $raw['supplier_id']) : null;
        if (! $matchedSupplier && $vendorGstin !== '') {
            $matchedSupplier = $suppliers->first(fn ($s) => $s->gstin && strtoupper($s->gstin) === $vendorGstin);
        }
        if (! $matchedSupplier && $vendorMobile !== null) {
            $matchedSupplier = $suppliers->first(fn ($s) => $s->mobile && preg_replace('/\D+/', '', $s->mobile) === $vendorMobile);
        }
        if (! $matchedSupplier && $vendorName !== '') {
            $target = $compact($vendorName);
            $matchedSupplier = $suppliers->first(fn ($s) => $compact($s->name) === $target);
        }

        $category = in_array($raw['category'] ?? '', self::EXPENSE_CATEGORIES, true)
            ? $raw['category']
            : 'other';

        $payment = (string) ($raw['payment_method'] ?? 'cash');
        if ($payment === 'credit') {
            $payment = 'unpaid';
        }
        if (! in_array($payment, self::EXPENSE_PAYMENT_METHODS, true)) {
            $payment = 'cash';
        }

        $invoiceDate = null;
        if (! empty($raw['invoice_date'])) {
            try {
                $invoiceDate = Carbon::parse((string) $raw['invoice_date'])->toDateString();
            } catch (\Throwable) {
                $invoiceDate = null;
            }
        }

        $subtotal = $normalizeNum($raw['subtotal'] ?? null);
        $taxAmount = $normalizeNum($raw['tax_amount'] ?? null);
        $totalAmount = $normalizeNum($raw['total_amount'] ?? null);
        $rawGstRate = $normalizeNum($raw['gst_rate'] ?? 0) ?? 0.0;

        if ($rawGstRate <= 0 && $subtotal > 0 && $taxAmount > 0) {
            $rawGstRate = ($taxAmount / $subtotal) * 100;
        }
        $snappedGst = $this->nearestExpenseGstRate($rawGstRate);

        if ($subtotal === null && $totalAmount !== null) {
            if ($taxAmount !== null && $taxAmount >= 0 && $totalAmount >= $taxAmount) {
                $subtotal = round($totalAmount - $taxAmount, 2);
            } elseif ($snappedGst > 0) {
                $subtotal = round($totalAmount / (1 + ($snappedGst / 100)), 2);
            } else {
                $subtotal = round($totalAmount, 2);
            }
        }
        if ($totalAmount === null && $subtotal !== null) {
            $totalAmount = round($subtotal * (1 + ($snappedGst / 100)), 2);
        }
        if ($taxAmount === null && $subtotal !== null && $totalAmount !== null) {
            $taxAmount = round(max(0, $totalAmount - $subtotal), 2);
        }

        $lineItems = collect($raw['line_items'] ?? [])
            ->filter(fn ($item) => is_array($item) && trim((string) ($item['description'] ?? $item['name'] ?? '')) !== '')
            ->map(function (array $item) use ($products, $compact, $normalizeNum): array {
                $desc = Str::limit(trim((string) ($item['description'] ?? $item['name'] ?? '')), 255, '');
                $matchedProduct = ! empty($item['product_id']) ? $products->firstWhere('id', (int) $item['product_id']) : null;
                if (! $matchedProduct) {
                    $target = $compact($desc);
                    $matchedProduct = $products->first(fn ($p) => $compact($p->name) === $target || ($p->sku && $compact($p->sku) === $target));
                }
                $qty = max(0.001, $normalizeNum($item['quantity'] ?? 1) ?? 1);
                $rate = max(0, $normalizeNum($item['unit_rate'] ?? $item['rate'] ?? 0) ?? 0);
                $gst = max(0, min(100, $normalizeNum($item['gst_rate'] ?? 0) ?? 0));
                $discount = max(0, $normalizeNum($item['discount'] ?? 0) ?? 0);
                $hsn = trim((string) ($item['hsn_sac'] ?? $matchedProduct?->hsn_sac ?? ''));

                return [
                    'product_id' => $matchedProduct?->id,
                    'description' => $matchedProduct?->name ?? $desc,
                    'quantity' => round($qty, 3),
                    'unit_rate' => round($rate, 2),
                    'gst_rate' => round($gst, 2),
                    'discount' => round($discount, 2),
                    'hsn_sac' => $hsn !== '' ? Str::limit($hsn, 20, '') : null,
                ];
            })
            ->values()
            ->all();

        $documentType = ($raw['document_type'] ?? 'expense') === 'purchase' && count($lineItems) > 0
            ? 'purchase'
            : 'expense';

        $claimItc = (bool) ($raw['claim_input_tax_credit'] ?? false);
        if (! $claimItc && $snappedGst > 0 && $vendorGstin !== '' && $business->gst_registration_type !== 'not_registered') {
            $claimItc = true;
        }
        if ($snappedGst === 0) {
            $claimItc = false;
        }

        $confidence = $normalizeNum($raw['confidence'] ?? null);
        if ($confidence === null) {
            $score = 40;
            if ($vendorName !== '') {
                $score += 15;
            }
            if ($subtotal !== null && $subtotal > 0) {
                $score += 20;
            }
            if ($invoiceDate !== null) {
                $score += 10;
            }
            if (! empty($raw['invoice_number'])) {
                $score += 10;
            }
            $confidence = min(98, $score);
        } else {
            $confidence = max(1, min(100, round($confidence, 2)));
        }

        $invoiceNumber = isset($raw['invoice_number']) && trim((string) $raw['invoice_number']) !== ''
            ? Str::limit(trim((string) $raw['invoice_number']), 60, '')
            : null;
        $note = trim((string) ($raw['note'] ?? ''));
        if ($note === '') {
            $note = collect([$invoiceNumber ? "Bill {$invoiceNumber}" : null, $matchedSupplier?->name ?? ($vendorName ?: null)])
                ->filter()
                ->implode(' · ');
        }

        $vendorEmail = strtolower(trim((string) ($raw['vendor_email'] ?? '')));
        if ($vendorEmail === '' || ! filter_var($vendorEmail, FILTER_VALIDATE_EMAIL)) {
            $vendorEmail = null;
        }
        $vendorAddress = trim((string) ($raw['vendor_address'] ?? ''));
        $vendorState = $this->normalizeIndianState(
            (string) ($raw['vendor_state'] ?? ''),
            $matchedSupplier?->gstin ?: $vendorGstin
        );

        return [
            'document_type' => $documentType,
            'vendor_name' => $matchedSupplier?->name ?? ($vendorName !== '' ? Str::limit($vendorName, 150, '') : null),
            'vendor_gstin' => $matchedSupplier?->gstin ?? ($vendorGstin !== '' ? $vendorGstin : null),
            'vendor_mobile' => $matchedSupplier?->mobile ?? $vendorMobile,
            'vendor_email' => $vendorEmail,
            'vendor_state' => $vendorState,
            'vendor_address' => $vendorAddress !== '' ? Str::limit($vendorAddress, 500, '') : null,
            'supplier_id' => $matchedSupplier?->id,
            'invoice_number' => $invoiceNumber,
            'invoice_date' => $invoiceDate,
            'category' => $category,
            'payment_method' => $payment,
            'subtotal' => $subtotal !== null ? round($subtotal, 2) : null,
            'gst_rate' => $snappedGst,
            'tax_amount' => $taxAmount !== null ? round($taxAmount, 2) : null,
            'total_amount' => $totalAmount !== null ? round($totalAmount, 2) : null,
            'claim_input_tax_credit' => $claimItc,
            'confidence' => $confidence,
            'line_items' => $lineItems,
            'note' => $note !== '' ? Str::limit($note, 1000, '') : null,
            'raw_text' => Str::limit(trim((string) ($raw['raw_text'] ?? $fallbackRawText)), 4000, ''),
        ];
    }

    private function stateFromGstin(string $gstin): ?string
    {
        $map = [
            '01' => 'Jammu and Kashmir',
            '02' => 'Himachal Pradesh',
            '03' => 'Punjab',
            '04' => 'Chandigarh',
            '05' => 'Uttarakhand',
            '06' => 'Haryana',
            '07' => 'Delhi',
            '08' => 'Rajasthan',
            '09' => 'Uttar Pradesh',
            '10' => 'Bihar',
            '11' => 'Sikkim',
            '12' => 'Arunachal Pradesh',
            '13' => 'Nagaland',
            '14' => 'Manipur',
            '15' => 'Mizoram',
            '16' => 'Tripura',
            '17' => 'Meghalaya',
            '18' => 'Assam',
            '19' => 'West Bengal',
            '20' => 'Jharkhand',
            '21' => 'Odisha',
            '22' => 'Chhattisgarh',
            '23' => 'Madhya Pradesh',
            '24' => 'Gujarat',
            '26' => 'Dadra and Nagar Haveli and Daman and Diu',
            '27' => 'Maharashtra',
            '29' => 'Karnataka',
            '30' => 'Goa',
            '31' => 'Lakshadweep',
            '32' => 'Kerala',
            '33' => 'Tamil Nadu',
            '34' => 'Puducherry',
            '35' => 'Andaman and Nicobar Islands',
            '36' => 'Telangana',
            '37' => 'Andhra Pradesh',
            '38' => 'Ladakh',
        ];

        $code = substr(strtoupper(trim($gstin)), 0, 2);

        return $map[$code] ?? null;
    }

    private function normalizeIndianState(string $rawState, string $gstin = ''): ?string
    {
        $validStates = [
            'Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam',
            'Bihar', 'Chandigarh', 'Chhattisgarh', 'Dadra and Nagar Haveli and Daman and Diu',
            'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir',
            'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh',
            'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha',
            'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana',
            'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
        ];

        $clean = trim((string) preg_replace('/\s*\(\d{2}\)\s*$/', '', $rawState));
        if ($clean !== '') {
            $compactClean = preg_replace('/[^a-z]+/', '', strtolower($clean));
            if (in_array($compactClean, ['newdelhi', 'nctofdelhi', 'delhi'], true)) {
                return 'Delhi';
            }
            foreach ($validStates as $state) {
                if (preg_replace('/[^a-z]+/', '', strtolower($state)) === $compactClean) {
                    return $state;
                }
            }
        }

        return $gstin !== '' ? $this->stateFromGstin($gstin) : null;
    }

    private function nearestExpenseGstRate(float $rate): int
    {
        if ($rate <= 0) {
            return 0;
        }
        $closest = 0;
        $minDiff = INF;
        foreach (self::EXPENSE_GST_RATES as $candidate) {
            $diff = abs($rate - $candidate);
            if ($diff < $minDiff) {
                $minDiff = $diff;
                $closest = $candidate;
            }
        }

        return $closest;
    }

    private function normalizePageImages(array $images): array
    {
        $valid = [];
        foreach (array_slice($images, 0, 3) as $img) {
            if (! is_string($img) || ! preg_match('/^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+\/=]+)$/', $img, $m)) {
                continue;
            }
            $decoded = base64_decode($m[2], true);
            if ($decoded === false || strlen($decoded) > 5 * 1024 * 1024 || @getimagesizefromstring($decoded) === false) {
                continue;
            }
            $valid[] = ['mime_type' => $m[1], 'data' => $m[2]];
        }

        return $valid;
    }

    private function extractPdfText(string $binary): string
    {
        $chunks = [];
        if (preg_match_all('/stream(?:\r\n|\r|\n)(.*?)(?:\r\n|\r|\n)?endstream/s', $binary, $streams)) {
            foreach ($streams[1] as $stream) {
                $content = $stream;
                foreach ([$stream, rtrim($stream, "\r\n"), substr($stream, 0, -1)] as $candidate) {
                    if ($candidate === '' || $candidate === false) {
                        continue;
                    }
                    $decoded = @gzuncompress($candidate);
                    if ($decoded !== false) {
                        $content = $decoded;
                        break;
                    }
                    $decoded = @gzinflate($candidate);
                    if ($decoded !== false) {
                        $content = $decoded;
                        break;
                    }
                }
                if (! preg_match_all('/BT([\s\S]*?)ET/', $content, $blocks)) {
                    continue;
                }
                foreach ($blocks[1] as $block) {
                    if (! preg_match_all('/(?:\((?:\\\\.|[^\\\\()])*\)|<[0-9A-Fa-f\s]+>)\s*(?:Tj|\'|\")|\[(.*?)\]\s*TJ|\bT\*|-?\d+(?:\.\d+)?\s+(-?\d+(?:\.\d+)?)\s+T[dD]\b/s', $block, $ops, PREG_SET_ORDER)) {
                        continue;
                    }
                    $line = '';
                    $flushLine = static function (string &$buffer) use (&$chunks): void {
                        foreach (preg_split('/\r?\n/', $buffer) as $segment) {
                            $clean = trim((string) preg_replace('/[ \t]+/', ' ', $segment));
                            if ($clean !== '') {
                                $chunks[] = $clean;
                            }
                        }
                        $buffer = '';
                    };
                    foreach ($ops as $op) {
                        if ($op[0] === 'T*' || (isset($op[2]) && $op[2] !== '' && (float) $op[2] != 0.0)) {
                            $flushLine($line);
                            continue;
                        }
                        if (isset($op[1]) && $op[1] !== '') {
                            if (preg_match_all('/\((?:\\\\.|[^\\\\()])*\)|<[0-9A-Fa-f\s]+>/', $op[1], $inner)) {
                                foreach ($inner[0] as $part) {
                                    $line .= str_starts_with($part, '<')
                                        ? $this->decodePdfHex(substr($part, 1, -1))
                                        : str_replace(['\\(', '\\)', '\\\\', '\\n', '\\r', '\\t'], ['(', ')', '\\', "\n", "\r", "\t"], substr($part, 1, -1));
                                }
                            }
                        } elseif (preg_match('/^\((.*)\)\s*(?:Tj|\'|\")$/s', $op[0], $m)) {
                            if (str_ends_with($op[0], "'") || str_ends_with($op[0], '"')) {
                                $flushLine($line);
                            }
                            $line .= str_replace(['\\(', '\\)', '\\\\', '\\n', '\\r', '\\t'], ['(', ')', '\\', "\n", "\r", "\t"], $m[1]);
                        } elseif (preg_match('/^<([0-9A-Fa-f\s]+)>\s*(?:Tj|\'|\")$/s', $op[0], $m)) {
                            $line .= $this->decodePdfHex($m[1]);
                        }
                        $line .= ' ';
                    }
                    $flushLine($line);
                }
            }
        }

        return trim(implode("\n", $chunks));
    }

    private function extractPdfJpegImages(string $binary, int $maxImages = 3): array
    {
        $images = [];
        if (! preg_match_all('/stream(?:\r\n|\r|\n)(.*?)(?:\r\n|\r|\n)?endstream/s', $binary, $streams)) {
            return $images;
        }
        foreach ($streams[1] as $stream) {
            if (! str_starts_with($stream, "\xFF\xD8\xFF") || strlen($stream) > 4 * 1024 * 1024 || @getimagesizefromstring($stream) === false) {
                continue;
            }
            $images[] = ['mime_type' => 'image/jpeg', 'data' => base64_encode($stream)];
            if (count($images) >= $maxImages) {
                break;
            }
        }

        return $images;
    }

    private function decodePdfHex(string $hex): string
    {
        $clean = preg_replace('/\s+/', '', $hex);
        if ($clean === '' || strlen($clean) % 2 !== 0) {
            return '';
        }
        $bytes = @hex2bin($clean);
        if ($bytes === false || $bytes === '') {
            return '';
        }
        if (str_contains($bytes, "\x00")) {
            $utf8 = @mb_convert_encoding($bytes, 'UTF-8', 'UTF-16BE');

            return is_string($utf8) ? preg_replace('/[^\P{C}\n\t]/u', '', $utf8) : '';
        }

        return preg_replace('/[^\P{C}\n\t]/u', '', mb_convert_encoding($bytes, 'UTF-8', 'ISO-8859-1'));
    }

    private function parseJsonObject(string $text): ?array
    {
        $trimmed = trim((string) preg_replace('/^```(?:json)?\s*|\s*```$/i', '', trim($text)));
        $decoded = json_decode($trimmed, true);
        if (is_array($decoded)) {
            return $decoded;
        }
        $len = strlen($trimmed);
        $inString = false;
        $escape = false;
        $depth = 0;
        $start = null;
        for ($i = 0; $i < $len; $i++) {
            $ch = $trimmed[$i];
            if ($inString) {
                if ($escape) {
                    $escape = false;
                } elseif ($ch === '\\') {
                    $escape = true;
                } elseif ($ch === '"') {
                    $inString = false;
                }
                continue;
            }
            if ($ch === '"') {
                $inString = true;
                continue;
            }
            if ($ch === '{') {
                if ($depth === 0) {
                    $start = $i;
                }
                $depth++;
            } elseif ($ch === '}' && $depth > 0) {
                $depth--;
                if ($depth === 0 && $start !== null) {
                    $candidate = json_decode(substr($trimmed, $start, $i - $start + 1), true);
                    if (is_array($candidate)) {
                        return $candidate;
                    }
                    $start = null;
                }
            }
        }

        return null;
    }

    private function markRejected(ScanBill $bill, string $provider, array $rejection): ScanBill
    {
        $bill->update([
            'ocr_status' => 'rejected',
            'ocr_provider' => $provider,
            'ocr_confidence' => null,
            'extracted_data' => [
                'flow_direction' => $rejection['flow_direction'],
                'document_type' => $rejection['document_type'],
                'rejection_reason' => $rejection['message'],
                'rejection' => $rejection,
            ],
            'ocr_error' => Str::limit($rejection['message'], 490, ''),
            'extracted_at' => now(),
        ]);

        return $bill->fresh();
    }

    private function formatRejection(string $category, string $detail, string $flowDirection = 'inflow'): array
    {
        $cleanDetail = rtrim(trim($detail), '.');

        return match ($category) {
            'sales_invoice' => [
                'flow_direction' => 'inflow',
                'document_type' => 'sales_invoice',
                'title' => 'Document Not Accepted — Sales Invoice Detected',
                'reason' => ($cleanDetail !== '' ? "{$cleanDetail}. " : '')
                    .'Scan Bills only accepts money-outflow documents (expense bills, vendor receipts, or supplier purchase invoices).',
                'guidance' => 'To record a customer sale from this invoice, upload it in AI Accountant or add it under Sales.',
                'action_route' => '/assistant',
                'action_label' => 'Open AI Accountant',
                'message' => 'Sales invoice blocked: '.($cleanDetail !== '' ? "{$cleanDetail}. " : '')
                    .'Scan Bills only accepts money-outflow bills (expense or supplier purchase bills). Record customer sales in AI Accountant or Sales.',
            ],
            'payment_receipt' => [
                'flow_direction' => 'inflow',
                'document_type' => 'payment_receipt',
                'title' => 'Document Not Accepted — Customer Payment / Inflow Receipt',
                'reason' => ($cleanDetail !== '' ? "{$cleanDetail}. " : '')
                    .'Scan Bills only accepts outward expense bills and supplier purchase invoices — not incoming customer receipts or income vouchers.',
                'guidance' => 'Record incoming customer payments or deposits under Sales or Banking instead.',
                'action_route' => '/sales',
                'action_label' => 'Go to Sales',
                'message' => 'Inflow receipt blocked: '.($cleanDetail !== '' ? "{$cleanDetail}. " : '')
                    .'Scan Bills only accepts outward expense bills or supplier purchase invoices, not incoming payment receipts.',
            ],
            'quotation' => [
                'flow_direction' => 'inflow',
                'document_type' => 'quotation',
                'title' => 'Document Not Accepted — Quotation / Proforma Estimate',
                'reason' => ($cleanDetail !== '' ? "{$cleanDetail}. " : '')
                    .'Quotations, estimates, and proforma documents are not finalized payable bills.',
                'guidance' => 'Upload a finalized vendor tax invoice, utility bill, or paid receipt once the expense is incurred.',
                'action_route' => null,
                'action_label' => null,
                'message' => 'Quotation / estimate blocked: '.($cleanDetail !== '' ? "{$cleanDetail}. " : '')
                    .'Upload a finalized expense bill or supplier purchase invoice.',
            ],
            default => [
                'flow_direction' => $flowDirection,
                'document_type' => 'non_bill',
                'title' => 'Document Not Accepted — Not a Recognized Expense or Purchase Bill',
                'reason' => ($cleanDetail !== '' ? "{$cleanDetail}. " : '')
                    .'This file does not appear to be an outward vendor bill, receipt, or supplier purchase invoice.',
                'guidance' => 'Upload a clear photo or PDF of an expense bill, vendor receipt, or supplier purchase invoice showing vendor and payable total.',
                'action_route' => null,
                'action_label' => null,
                'message' => 'Non-bill document blocked: '.($cleanDetail !== '' ? "{$cleanDetail}. " : '')
                    .'Please upload a clear expense bill, vendor receipt, or supplier purchase invoice.',
            ],
        };
    }

    private function detectNonOutflowRejection(array $raw, string $extractedText, Business $business): ?array
    {
        $compact = static fn (?string $v): string => preg_replace('/[^a-z0-9]+/', '', mb_strtolower(trim((string) $v)));
        $namesMatch = static function (string $a, string $b) use ($compact): bool {
            $ca = $compact($a);
            $cb = $compact($b);
            if ($ca === '' || $cb === '') {
                return false;
            }
            if ($ca === $cb) {
                return true;
            }

            return mb_strlen($ca) >= 5 && mb_strlen($cb) >= 5 && (str_contains($ca, $cb) || str_contains($cb, $ca));
        };

        $flow = strtolower(trim((string) ($raw['flow_direction'] ?? 'outflow')));
        $docType = strtolower(trim((string) ($raw['document_type'] ?? $raw['document_kind'] ?? 'expense')));
        $aiReason = trim((string) ($raw['rejection_reason'] ?? ''));

        $salesTypes = ['sales_invoice', 'sale', 'outward_supply'];
        $receiptTypes = ['payment_receipt', 'customer_receipt', 'income_voucher', 'receipt_voucher', 'credit_receipt'];
        $quoteTypes = ['proforma', 'quotation', 'estimate'];

        if ($flow === 'non_bill' || $docType === 'non_bill') {
            return $this->formatRejection('non_bill', $aiReason, 'non_bill');
        }

        if (in_array($docType, $quoteTypes, true)) {
            return $this->formatRejection('quotation', $aiReason);
        }

        if (in_array($docType, $receiptTypes, true)) {
            return $this->formatRejection('payment_receipt', $aiReason);
        }

        if ($flow === 'inflow' || in_array($docType, $salesTypes, true)) {
            $fallback = $aiReason;
            if ($fallback === '') {
                $seller = trim((string) ($raw['seller_name'] ?? $business->name));
                $buyer = trim((string) ($raw['buyer_name'] ?? ''));
                $inv = trim((string) ($raw['invoice_number'] ?? ''));
                $fallback = 'Detected outward sales invoice'
                    .($inv !== '' ? " (#{$inv})" : '')
                    .($seller !== '' ? " issued by {$seller}" : '')
                    .($buyer !== '' ? " to {$buyer}" : '');
            }

            return $this->formatRejection('sales_invoice', $fallback);
        }

        $bizGstin = strtoupper(preg_replace('/\s+/', '', (string) $business->gstin));
        $bizName = trim((string) $business->name);

        $sellerGstin = strtoupper(preg_replace('/\s+/', '', (string) ($raw['seller_gstin'] ?? '')));
        $buyerGstin = strtoupper(preg_replace('/\s+/', '', (string) ($raw['buyer_gstin'] ?? '')));
        $sellerName = trim((string) ($raw['seller_name'] ?? ''));
        $buyerName = trim((string) ($raw['buyer_name'] ?? ''));

        $buyerIsSelf = ($bizGstin !== '' && $buyerGstin === $bizGstin)
            || ($buyerName !== '' && $namesMatch($buyerName, $bizName));
        $sellerIsSelf = ($bizGstin !== '' && $sellerGstin === $bizGstin && $buyerGstin !== $bizGstin)
            || ($sellerName !== '' && $namesMatch($sellerName, $bizName) && ! $buyerIsSelf);

        $combinedText = trim(implode("\n", array_filter([
            $extractedText,
            (string) ($raw['raw_text'] ?? ''),
            (string) ($raw['note'] ?? ''),
        ])));

        if (! $buyerIsSelf && $combinedText !== '') {
            if ($bizGstin !== '' && preg_match('/(?:buyer|customer|bill\s+to|billed\s+to|recipient|consignee)[\s\S]{0,180}?'.preg_quote($bizGstin, '/').'/i', $combinedText)) {
                $buyerIsSelf = true;
            } elseif ($bizName !== '' && preg_match('/(?:buyer|customer|bill\s+to|billed\s+to|recipient|consignee)\s*(?:name|details)?[\s:.-]{1,40}'.preg_quote($bizName, '/').'/i', $combinedText)) {
                $buyerIsSelf = true;
            }
        }

        if ($sellerIsSelf) {
            return $this->formatRejection(
                'sales_invoice',
                "This document was issued by {$bizName}".($bizGstin !== '' ? " ({$bizGstin})" : '').' as the seller'
                    .($buyerName !== '' ? " to {$buyerName}" : '')
            );
        }

        if ($combinedText === '') {
            return null;
        }

        if (preg_match('/\b(proforma\s+invoice|quotation|estimate\s+only)\b/i', $combinedText, $m)) {
            return $this->formatRejection('quotation', "Found \"{$m[1]}\" on the document");
        }

        if (preg_match('/\b(customer\s+payment\s+receipt|payment\s+received\s+(?:from|with\s+thanks)|received\s+with\s+thanks\s+from|receipt\s+voucher|money\s+receipt|inflow\s+receipt|income\s+receipt|sales\s+receipt)\b/i', $combinedText, $m)) {
            return $this->formatRejection('payment_receipt', "Identified incoming payment/receipt wording (\"{$m[1]}\")");
        }

        if (preg_match('/\b(outward\s+(?:goods\s+)?supply|customer\s+billing\s+receipt|sold\s+item\s+description)\b/i', $combinedText, $m)) {
            return $this->formatRejection('sales_invoice', "Identified outward supply billing wording (\"{$m[1]}\")");
        }

        if ($bizGstin !== '' && preg_match('/(?:seller|supplier|issued\s+by|billed\s+by)\s*(?:gstin|gst\s*no\.?)?\s*[:=-]?\s*([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b/i', $combinedText, $m)) {
            if (strtoupper($m[1]) === $bizGstin) {
                return $this->formatRejection('sales_invoice', "Document lists your active business {$bizName} ({$bizGstin}) as the seller");
            }
        }

        if ($bizName !== '' && preg_match('/(?:seller\s+name|issued\s+by|billed\s+by)\s*[:=-]\s*([^\r\n]+)/i', $combinedText, $m)) {
            if ($namesMatch($m[1], $bizName) && ! $buyerIsSelf) {
                return $this->formatRejection('sales_invoice', "Document lists your active business {$bizName} as the seller");
            }
        }

        if (preg_match('/\bsales\s+invoice\b/i', $combinedText) && ! $buyerIsSelf) {
            return $this->formatRejection('sales_invoice', 'Document header identifies a Sales Invoice not billed to your business');
        }

        return null;
    }
}
