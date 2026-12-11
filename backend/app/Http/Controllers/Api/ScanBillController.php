<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AiAccountantSetting;
use App\Models\Expense;
use App\Models\ScanBill;
use App\Services\BillOcrService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\Rule;
use RuntimeException;

class ScanBillController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'per_page' => ['nullable', 'integer', 'min:1', 'max:50'],
            'status' => ['nullable', Rule::in(['needs_review', 'recorded'])],
            'search' => ['nullable', 'string', 'max:120'],
        ]);
        $user = $request->user();
        $businessId = $user->activeBusiness->id;

        $baseQuery = ScanBill::query()
            ->where('user_id', $user->id)
            ->where('business_id', $businessId);

        $needsReviewCount = (clone $baseQuery)->where('status', 'needs_review')->count();
        $recordedCount = (clone $baseQuery)->where('status', 'recorded')->count();
        $recordedTotal = (float) Expense::query()
            ->where('user_id', $user->id)
            ->where('business_id', $businessId)
            ->whereNotNull('scan_bill_id')
            ->sum('total');

        $search = trim((string) ($validated['search'] ?? ''));

        $bills = (clone $baseQuery)
            ->when($validated['status'] ?? null, fn ($q, string $status) => $q->where('status', $status))
            ->when($search !== '', function ($q) use ($search): void {
                $q->where(function ($inner) use ($search): void {
                    $inner->where('original_name', 'like', "%{$search}%")
                        ->orWhere('extracted_data->vendor_name', 'like', "%{$search}%")
                        ->orWhere('extracted_data->invoice_number', 'like', "%{$search}%")
                        ->orWhere('extracted_data->note', 'like', "%{$search}%");
                });
            })
            ->with('expense:id,scan_bill_id,expense_number,total')
            ->orderByDesc('created_at')
            ->paginate($validated['per_page'] ?? 15)
            ->withQueryString();

        return response()->json([
            'data' => $bills->items(),
            'summary' => [
                'needs_review' => $needsReviewCount,
                'recorded' => $recordedCount,
                'recorded_total' => $recordedTotal,
                'ocr_configured' => AiAccountantSetting::query()->exists(),
            ],
            'meta' => [
                'current_page' => $bills->currentPage(),
                'last_page' => $bills->lastPage(),
                'per_page' => $bills->perPage(),
                'total' => $bills->total(),
            ],
        ]);
    }

    public function store(Request $request, BillOcrService $ocrService): JsonResponse
    {
        $validated = $request->validate([
            'file' => ['required', 'file', 'mimes:jpg,jpeg,png,webp,pdf', 'max:10240'],
            'extracted_text' => ['nullable', 'string', 'max:100000'],
            'page_images' => ['nullable', 'array', 'max:3'],
            'page_images.*' => ['string', 'max:6000000'],
        ]);
        $file = $validated['file'];
        $user = $request->user();
        $business = $user->activeBusiness;
        $businessId = $business->id;
        $path = $file->store("scan-bills/{$businessId}", 'local');

        if (! $path) {
            throw new RuntimeException('Could not store the uploaded bill file.');
        }

        $bill = $user->scanBills()->create([
            'business_id' => $businessId,
            'file_path' => $path,
            'original_name' => $this->safeOriginalName($file->getClientOriginalName()),
            'mime_type' => $file->getMimeType() ?: 'application/octet-stream',
            'file_size' => $file->getSize(),
            'status' => 'needs_review',
            'ocr_status' => 'pending',
        ]);

        $bill = $ocrService->extract(
            $bill,
            $user,
            $business,
            (string) ($validated['extracted_text'] ?? ''),
            (array) ($validated['page_images'] ?? [])
        );

        if ($bill->ocr_status === 'rejected') {
            $message = $bill->ocr_error ?: 'Scan Bills only accepts outward expense or supplier purchase bills, not sales invoices or inflow receipts.';
            $rejection = data_get($bill->extracted_data, 'rejection');
            $fileName = $bill->original_name;
            Storage::disk('local')->delete($bill->file_path);
            $bill->delete();

            return response()->json([
                'message' => $message,
                'code' => 'non_outflow_document',
                'rejection' => is_array($rejection) ? [...$rejection, 'file_name' => $fileName] : null,
                'errors' => ['file' => [$message]],
            ], 422);
        }

        return response()->json($bill->load('expense:id,scan_bill_id,expense_number,total'), 201);
    }

    public function extract(Request $request, int $scanBill, BillOcrService $ocrService): JsonResponse
    {
        $validated = $request->validate([
            'extracted_text' => ['nullable', 'string', 'max:100000'],
            'page_images' => ['nullable', 'array', 'max:3'],
            'page_images.*' => ['string', 'max:6000000'],
        ]);

        $bill = $this->ownedBill($request, $scanBill);
        $user = $request->user();
        $updated = $ocrService->extract(
            $bill,
            $user,
            $user->activeBusiness,
            (string) ($validated['extracted_text'] ?? ''),
            (array) ($validated['page_images'] ?? [])
        );

        if ($updated->ocr_status === 'rejected') {
            $message = $updated->ocr_error ?: 'Scan Bills only accepts outward expense or supplier purchase bills, not sales invoices or inflow receipts.';
            $rejection = data_get($updated->extracted_data, 'rejection');

            return response()->json([
                'message' => $message,
                'code' => 'non_outflow_document',
                'rejection' => is_array($rejection) ? [...$rejection, 'file_name' => $updated->original_name] : null,
                'bill' => $updated->load('expense:id,scan_bill_id,expense_number,total'),
            ], 422);
        }

        return response()->json($updated->load('expense:id,scan_bill_id,expense_number,total'));
    }

    public function show(Request $request, int $scanBill): JsonResponse
    {
        return response()->json(
            $this->ownedBill($request, $scanBill)->load('expense:id,scan_bill_id,expense_number,total')
        );
    }

    public function file(Request $request, int $scanBill)
    {
        $bill = $this->ownedBill($request, $scanBill);
        $disk = Storage::disk('local');

        if (! $disk->exists($bill->file_path)) {
            abort(404, 'The uploaded bill file could not be found.');
        }

        return response()->file($disk->path($bill->file_path), [
            'Content-Type' => $bill->mime_type,
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    public function destroy(Request $request, int $scanBill): JsonResponse
    {
        $bill = $this->ownedBill($request, $scanBill);
        $disk = Storage::disk('local');

        if ($disk->exists($bill->file_path) && ! $disk->delete($bill->file_path)) {
            throw new RuntimeException('Could not remove the uploaded bill file.');
        }

        $bill->delete();

        return response()->json(null, 204);
    }

    private function ownedBill(Request $request, int $id): ScanBill
    {
        return ScanBill::query()
            ->where('user_id', $request->user()->id)
            ->where('business_id', $request->user()->activeBusiness->id)
            ->findOrFail($id);
    }

    private function safeOriginalName(string $name): string
    {
        $name = basename(str_replace('\\', '/', $name));
        $name = preg_replace('/[\x00-\x1F\x7F]/u', '', $name) ?: 'bill-upload';

        return mb_substr($name, 0, 255);
    }
}
