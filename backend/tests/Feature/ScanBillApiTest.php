<?php

namespace Tests\Feature;

use App\Models\AiAccountantSetting;
use App\Models\Business;
use App\Models\ScanBill;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class ScanBillApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_bill_upload_is_private_and_can_be_linked_to_an_expense(): void
    {
        Storage::fake('local');
        $user = $this->authenticatedUser();

        $bill = $this->postJson('/api/scan-bills', [
            'file' => UploadedFile::fake()->create('supplier-bill.png', 20, 'image/png'),
        ])
            ->assertCreated()
            ->assertJsonPath('original_name', 'supplier-bill.png')
            ->assertJsonPath('status', 'needs_review')
            ->assertJsonMissingPath('file_path')
            ->json();

        Storage::disk('local')->assertExists(ScanBill::query()->findOrFail($bill['id'])->file_path);
        $this->getJson("/api/scan-bills/{$bill['id']}/file")->assertOk();

        $this->postJson('/api/expenses', [
            'category' => 'office_expenses',
            'amount' => 300,
            'gst_rate' => 0,
            'claim_input_tax_credit' => false,
            'payment_method' => 'cash',
            'expense_date' => now()->toDateString(),
            'scan_bill_id' => $bill['id'],
        ])->assertCreated()->assertJsonPath('scan_bill.status', 'recorded');

        $this->getJson('/api/scan-bills')->assertOk()
            ->assertJsonPath('data.0.status', 'recorded');

        Sanctum::actingAs($user);
        $this->deleteJson("/api/scan-bills/{$bill['id']}")->assertNoContent();
        $this->assertDatabaseHas('expenses', [
            'scan_bill_id' => null,
            'expense_number' => $this->getJson('/api/expenses')->json('data.0.expense_number'),
        ]);

        $otherUser = User::factory()->create([
            'username' => 'scan-other-owner',
            'email' => 'scan-other-owner@example.test',
        ]);
        $this->createBusiness($otherUser);
        Sanctum::actingAs($otherUser);

        $this->getJson("/api/scan-bills/{$bill['id']}/file")->assertNotFound();
        $this->deleteJson("/api/scan-bills/{$bill['id']}")->assertNotFound();
    }

    public function test_deleting_a_bill_removes_its_private_file(): void
    {
        Storage::fake('local');
        $this->authenticatedUser();
        $bill = $this->postJson('/api/scan-bills', [
            'file' => UploadedFile::fake()->create('bill.png', 20, 'image/png'),
        ])->assertCreated()->json();
        $filePath = ScanBill::query()->findOrFail($bill['id'])->file_path;

        $this->deleteJson("/api/scan-bills/{$bill['id']}")->assertNoContent();
        Storage::disk('local')->assertMissing($filePath);
        $this->getJson('/api/scan-bills')->assertOk()->assertJsonCount(0, 'data');
    }

    public function test_upload_rejects_unsupported_document_types(): void
    {
        $this->authenticatedUser();

        $this->postJson('/api/scan-bills', [
            'file' => UploadedFile::fake()->create('script.txt', 10, 'text/plain'),
        ])->assertUnprocessable()->assertJsonValidationErrors('file');
    }

    public function test_bill_image_upload_runs_ai_vision_ocr_matches_supplier_and_supports_filters(): void
    {
        Storage::fake('local');
        $user = $this->authenticatedUser();
        $business = $user->activeBusiness;
        $business->update([
            'gst_registration_type' => 'regular',
            'gstin' => '07AAACA1234A1Z5',
        ]);

        $supplier = $user->suppliers()->create([
            'business_id' => $business->id,
            'name' => 'Apex Power Utilities',
            'mobile' => '9811904422',
            'gstin' => '07AABCS9412M1Z5',
        ]);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'local-test-api-key',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'configured-test-model',
            'temperature' => 0.2,
            'max_tokens' => 2048,
        ]);

        Http::fake([
            'https://api.omegaplusapi.com/v1/messages' => Http::response([
                'content' => [[
                    'type' => 'text',
                    'text' => json_encode([
                        'document_kind' => 'expense',
                        'vendor_name' => 'Apex Power Utilities Pvt Ltd',
                        'vendor_gstin' => '07AABCS9412M1Z5',
                        'vendor_mobile' => '9811904422',
                        'invoice_number' => 'BILL-409',
                        'invoice_date' => '2026-12-10',
                        'category' => 'electricity',
                        'payment_method' => 'upi',
                        'subtotal' => null,
                        'gst_rate' => 18,
                        'tax_amount' => null,
                        'total_amount' => 1180,
                        'claim_input_tax_credit' => true,
                        'confidence' => 94,
                        'line_items' => [[
                            'product_id' => null,
                            'description' => 'Monthly Commercial Electricity',
                            'quantity' => 1,
                            'unit_rate' => 1000,
                            'gst_rate' => 18,
                            'discount' => 0,
                            'hsn_sac' => '998631',
                        ]],
                        'note' => 'Bill BILL-409 · Electricity charges',
                        'raw_text' => "Apex Power Utilities Pvt Ltd\nGSTIN: 07AABCS9412M1Z5\nBill No: BILL-409\nTotal: 1180.00",
                    ]),
                ]],
            ], 200),
        ]);

        $validPng = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=');

        $bill = $this->post('/api/scan-bills', [
            'file' => UploadedFile::fake()->createWithContent('electricity-bill.png', $validPng),
        ], ['Accept' => 'application/json'])
            ->assertCreated()
            ->assertJsonPath('ocr_status', 'extracted')
            ->assertJsonPath('ocr_provider', 'ai_vision')
            ->assertJsonPath('ocr_confidence', 94)
            ->assertJsonPath('extracted_data.supplier_id', $supplier->id)
            ->assertJsonPath('extracted_data.invoice_number', 'BILL-409')
            ->assertJsonPath('extracted_data.category', 'electricity')
            ->assertJsonPath('extracted_data.payment_method', 'upi')
            ->assertJsonPath('extracted_data.gst_rate', 18)
            ->assertJsonPath('extracted_data.claim_input_tax_credit', true)
            ->json();

        $this->assertEquals(1000.0, (float) $bill['extracted_data']['subtotal']);
        $this->assertEquals(1180.0, (float) $bill['extracted_data']['total_amount']);

        $this->getJson('/api/scan-bills?status=needs_review&search=BILL-409')
            ->assertOk()
            ->assertJsonPath('summary.needs_review', 1)
            ->assertJsonPath('summary.recorded', 0)
            ->assertJsonPath('summary.ocr_configured', true)
            ->assertJsonPath('meta.total', 1)
            ->assertJsonPath('data.0.id', $bill['id']);

        $this->getJson('/api/scan-bills?status=recorded')
            ->assertOk()
            ->assertJsonPath('meta.total', 0);
    }

    public function test_text_pdf_uses_local_ocr_fallback_and_can_be_rescanned_with_ai(): void
    {
        Storage::fake('local');
        $user = $this->authenticatedUser();

        $pdfContent = "%PDF-1.4\n1 0 obj<<>>endobj\nstream\n"
            ."BT (Metro Office Stationery) Tj ET\n"
            ."BT (GSTIN: 27AABCM1234K1Z2) Tj ET\n"
            ."BT (Invoice No: INV-2026-88) Tj ET\n"
            ."BT (Date: 11-12-2026) Tj ET\n"
            ."BT (Paid via UPI) Tj ET\n"
            ."BT (Grand Total: Rs. 590.00) Tj ET\n"
            ."endstream\n%%EOF";

        $bill = $this->post('/api/scan-bills', [
            'file' => UploadedFile::fake()->createWithContent('stationery-bill.pdf', $pdfContent),
        ], ['Accept' => 'application/json'])
            ->assertCreated()
            ->assertJsonPath('ocr_status', 'extracted')
            ->assertJsonPath('ocr_provider', 'local_parser')
            ->assertJsonPath('extracted_data.vendor_name', 'Metro Office Stationery')
            ->assertJsonPath('extracted_data.vendor_gstin', '27AABCM1234K1Z2')
            ->assertJsonPath('extracted_data.invoice_number', 'INV-2026-88')
            ->assertJsonPath('extracted_data.payment_method', 'upi')
            ->json();

        $this->assertEquals(590.0, (float) $bill['extracted_data']['total_amount']);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'local-test-api-key',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'configured-test-model',
            'temperature' => 0.2,
            'max_tokens' => 2048,
        ]);

        Http::fake([
            'https://api.omegaplusapi.com/v1/messages' => Http::response([
                'content' => [[
                    'type' => 'text',
                    'text' => json_encode([
                        'document_kind' => 'expense',
                        'vendor_name' => 'Metro Office Stationery LLP',
                        'vendor_gstin' => '27AABCM1234K1Z2',
                        'invoice_number' => 'INV-2026-88',
                        'invoice_date' => '2026-12-11',
                        'category' => 'office_expenses',
                        'payment_method' => 'upi',
                        'subtotal' => 500,
                        'gst_rate' => 18,
                        'tax_amount' => 90,
                        'total_amount' => 590,
                        'claim_input_tax_credit' => false,
                        'confidence' => 96,
                        'note' => 'Printer paper and files · INV-2026-88',
                    ]),
                ]],
            ], 200),
        ]);

        $this->postJson("/api/scan-bills/{$bill['id']}/extract")
            ->assertOk()
            ->assertJsonPath('ocr_status', 'extracted')
            ->assertJsonPath('ocr_provider', 'ai_vision')
            ->assertJsonPath('ocr_confidence', 96)
            ->assertJsonPath('extracted_data.vendor_name', 'Metro Office Stationery LLP')
            ->assertJsonPath('extracted_data.category', 'office_expenses')
            ->assertJsonPath('extracted_data.gst_rate', 18);
    }

    public function test_upload_rejects_sales_invoices_and_inflow_receipts_and_allows_supplier_purchase_bills(): void
    {
        Storage::fake('local');
        $user = $this->authenticatedUser();
        $business = $user->activeBusiness;
        $business->update([
            'name' => 'Garg Store',
            'gst_registration_type' => 'regular',
            'gstin' => '07AAFCG7190D1Z2',
        ]);

        // 1. Offline/PDF sales invoice issued by active business -> rejected & cleaned up
        $salesPdf = "%PDF-1.4\n1 0 obj<<>>endobj\nstream\n"
            ."BT (SALES INVOICE) Tj ET\n"
            ."BT (OUTWARD GOODS SUPPLY - CUSTOMER BILLING RECEIPT) Tj ET\n"
            ."BT (Seller Name: Garg Store) Tj ET\n"
            ."BT (Seller GSTIN: 07AAFCG7190D1Z2) Tj ET\n"
            ."BT (Customer Name: Sharma General & Kirana Mart) Tj ET\n"
            ."BT (Grand Total: Rs. 3196.20) Tj ET\n"
            ."endstream\n%%EOF";

        $this->post('/api/scan-bills', [
            'file' => UploadedFile::fake()->createWithContent('sales-invoice.pdf', $salesPdf),
        ], ['Accept' => 'application/json'])
            ->assertUnprocessable()
            ->assertJsonPath('code', 'non_outflow_document')
            ->assertJsonPath('rejection.document_type', 'sales_invoice')
            ->assertJsonPath('rejection.title', 'Document Not Accepted — Sales Invoice Detected');

        $this->assertDatabaseCount('scan_bills', 0);
        $this->assertCount(0, Storage::disk('local')->allFiles());

        // 2. Customer payment receipt (inflow) -> rejected
        $receiptPdf = "%PDF-1.4\n1 0 obj<<>>endobj\nstream\n"
            ."BT (RECEIPT VOUCHER) Tj ET\n"
            ."BT (Received with thanks from Sharma General) Tj ET\n"
            ."BT (Payment Received: Rs. 5000.00) Tj ET\n"
            ."endstream\n%%EOF";

        $this->post('/api/scan-bills', [
            'file' => UploadedFile::fake()->createWithContent('customer-receipt.pdf', $receiptPdf),
        ], ['Accept' => 'application/json'])
            ->assertUnprocessable()
            ->assertJsonPath('code', 'non_outflow_document');

        $this->assertDatabaseCount('scan_bills', 0);

        // 3. AI Vision classifying uploaded image as inflow -> rejected
        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'local-test-api-key',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'configured-test-model',
            'temperature' => 0.2,
            'max_tokens' => 2048,
        ]);

        Http::fake([
            'https://api.omegaplusapi.com/v1/messages' => Http::sequence()
                ->push([
                    'content' => [[
                        'type' => 'text',
                        'text' => json_encode([
                            'flow_direction' => 'inflow',
                            'document_type' => 'sales_invoice',
                            'rejection_reason' => 'Outward sales invoice SAL-2026-1058 issued by Garg Store.',
                            'seller_name' => 'Garg Store',
                            'seller_gstin' => '07AAFCG7190D1Z2',
                            'buyer_name' => 'Sharma General & Kirana Mart',
                        ]),
                    ]],
                ], 200)
                ->push([
                    'content' => [[
                        'type' => 'text',
                        'text' => json_encode([
                            'flow_direction' => 'outflow',
                            'document_type' => 'purchase',
                            'seller_name' => 'Mahavir Wholesale Distributors',
                            'seller_gstin' => '07AABCM9999K1Z5',
                            'buyer_name' => 'Garg Store',
                            'buyer_gstin' => '07AAFCG7190D1Z2',
                            'vendor_name' => 'Mahavir Wholesale Distributors',
                            'vendor_gstin' => '07AABCM9999K1Z5',
                            'vendor_mobile' => '9810455210',
                            'vendor_email' => 'accounts@mahavirwholesale.in',
                            'vendor_address' => 'Plot 42, Okhla Phase II, New Delhi - 110020',
                            'invoice_number' => 'PUR-2026-0412',
                            'invoice_date' => '2026-12-11',
                            'category' => 'other',
                            'payment_method' => 'upi',
                            'subtotal' => 5689.32,
                            'gst_rate' => 18,
                            'tax_amount' => 1024.08,
                            'total_amount' => 6713.40,
                            'claim_input_tax_credit' => true,
                            'confidence' => 99,
                        ]),
                    ]],
                ], 200),
        ]);

        $validPng = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=');

        $this->post('/api/scan-bills', [
            'file' => UploadedFile::fake()->createWithContent('outgoing-sale.png', $validPng),
        ], ['Accept' => 'application/json'])
            ->assertUnprocessable()
            ->assertJsonPath('code', 'non_outflow_document');

        $this->assertDatabaseCount('scan_bills', 0);

        // 4. Legitimate supplier purchase bill addressed TO Garg Store -> accepted!
        $this->post('/api/scan-bills', [
            'file' => UploadedFile::fake()->createWithContent('supplier-purchase-bill.png', $validPng),
        ], ['Accept' => 'application/json'])
            ->assertCreated()
            ->assertJsonPath('ocr_status', 'extracted')
            ->assertJsonPath('extracted_data.vendor_name', 'Mahavir Wholesale Distributors')
            ->assertJsonPath('extracted_data.vendor_state', 'Delhi')
            ->assertJsonPath('extracted_data.vendor_email', 'accounts@mahavirwholesale.in')
            ->assertJsonPath('extracted_data.vendor_address', 'Plot 42, Okhla Phase II, New Delhi - 110020')
            ->assertJsonPath('extracted_data.invoice_number', 'PUR-2026-0412');
    }

    private function authenticatedUser(): User
    {
        $user = User::factory()->create([
            'username' => 'scan-owner-'.fake()->unique()->numberBetween(1000, 9999),
            'email' => fake()->unique()->safeEmail(),
        ]);
        $this->createBusiness($user);
        Sanctum::actingAs($user);

        return $user;
    }

    private function createBusiness(User $user): Business
    {
        $business = $user->businesses()->create([
            'name' => 'Scan test business',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();

        return $business;
    }
}
