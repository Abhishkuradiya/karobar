<?php

namespace Tests\Feature;

use App\Models\AiAccountantSetting;
use App\Models\Business;
use App\Models\Customer;
use App\Models\Product;
use App\Models\ProductCategory;
use App\Models\Sale;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Support\Facades\Http;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class AiAccountantValidationTest extends TestCase
{
    use RefreshDatabase;

    public function test_ai_settings_endpoint_returns_all_settings_in_local_environment(): void
    {
        app()->instance('env', 'local');

        $user = User::factory()->create([
            'username' => 'ai-settings-owner',
            'email' => 'ai-settings-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'AI settings business',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'local-test-api-key',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'claude-quantum-lite-1',
            'temperature' => 0.7,
            'max_tokens' => 2048,
        ]);

        $this->getJson('/api/ai-accountant/settings')
            ->assertOk()
            ->assertJsonPath('configured', true)
            ->assertJsonPath('data.0.api_key', 'local-test-api-key')
            ->assertJsonPath('data.0.provider', 'omegaplus');
    }

    public function test_ai_settings_endpoint_does_not_return_settings_outside_local_environment(): void
    {
        app()->instance('env', 'production');

        $user = User::factory()->create([
            'username' => 'ai-settings-production-owner',
            'email' => 'ai-settings-production-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'AI settings business',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'production-secret',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'claude-quantum-lite-1',
            'temperature' => 0.7,
            'max_tokens' => 2048,
        ]);

        $this->getJson('/api/ai-accountant/settings')
            ->assertOk()
            ->assertJsonPath('configured', true)
            ->assertJsonPath('data', null)
            ->assertJsonMissing(['production-secret']);
    }

    public function test_ai_confirmation_requires_a_supported_operation_and_update_id(): void
    {
        $user = User::factory()->create([
            'username' => 'ai-validation-owner',
            'email' => 'ai-validation-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'AI validation business',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        $this->postJson('/api/ai-accountant/confirm', [
            'action' => [
                'type' => 'sale',
                'operation' => 'delete',
                'payload' => [],
            ],
        ])->assertUnprocessable()->assertJsonValidationErrors('action.operation');

        $this->postJson('/api/ai-accountant/confirm', [
            'action' => [
                'type' => 'sale',
                'operation' => 'update',
                'payload' => [],
            ],
        ])->assertUnprocessable()->assertJsonValidationErrors('action.id');
    }

    public function test_voice_form_mapping_uses_the_configured_model_and_only_returns_known_fields(): void
    {
        $user = User::factory()->create([
            'username' => 'voice-form-owner',
            'email' => 'voice-form-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'Voice form business',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'local-test-api-key',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'configured-test-model',
            'temperature' => 0.7,
            'max_tokens' => 2048,
        ]);
        Http::fake([
            'api.omegaplusapi.com/v1/messages' => Http::response([
                'content' => [[
                    'type' => 'text',
                    'text' => '{"values":{"field_0":"1250","field_1":"upi","field_2":"ravi.kumar@gmail.com","field_3":"27AAPFU0939F1ZV","unknown":"not allowed"}}',
                ]],
            ]),
        ]);

        $this->postJson('/api/ai-accountant/voice-fill', [
            'transcript' => 'Record an expense for 1250 by UPI. Email is ravi dot kumar at gmail dot com and GSTIN is twenty seven A A P F U zero nine three nine F one Z V',
            'fields' => [
                ['key' => 'field_0', 'name' => 'amount', 'label' => 'Amount', 'type' => 'number', 'context' => 'Expense details', 'group' => 'expense_main'],
                ['key' => 'field_1', 'name' => 'payment_method', 'label' => 'Payment method', 'type' => 'select', 'options' => [
                    ['value' => 'cash', 'label' => 'Cash'],
                    ['value' => 'upi', 'label' => 'UPI'],
                ]],
                ['key' => 'field_2', 'name' => 'email', 'label' => 'Email address', 'type' => 'email'],
                ['key' => 'field_3', 'name' => 'gstin', 'label' => 'GSTIN', 'type' => 'text'],
            ],
        ])->assertOk()
            ->assertExactJson(['values' => [
                'field_0' => '1250',
                'field_1' => 'upi',
                'field_2' => 'ravi.kumar@gmail.com',
                'field_3' => '27AAPFU0939F1ZV',
            ]]);

        Http::assertSent(fn ($request) => $request['model'] === 'configured-test-model'
            && str_contains($request['system'], 'For email fields')
            && str_contains($request['system'], 'For GSTIN fields')
            && str_contains($request['system'], 'For sale and purchase forms')
            && str_contains($request['system'], 'field order alone is not enough')
            && str_contains($request['system'], '15-character GSTIN')
            && str_contains($request['messages'][0]['content'], '"context":"Expense details"')
            && str_contains($request['messages'][0]['content'], '"group":"expense_main"'));
    }

    public function test_voice_form_mapping_accepts_large_inventory_option_lists(): void
    {
        $user = User::factory()->create([
            'username' => 'voice-many-options-owner',
            'email' => 'voice-many-options-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'Voice many options business',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'local-test-api-key',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'configured-test-model',
            'temperature' => 0.7,
            'max_tokens' => 2048,
        ]);
        Http::fake([
            'api.omegaplusapi.com/v1/messages' => Http::response([
                'content' => [[
                    'type' => 'text',
                    'text' => '{"values":{"field_0":"105"}}',
                ]],
            ]),
        ]);

        $options = collect(range(1, 120))->map(fn (int $i) => [
            'value' => (string) $i,
            'label' => "Product {$i} · 10 pcs in stock",
        ])->all();

        $this->postJson('/api/ai-accountant/voice-fill', [
            'transcript' => 'Product 105 quantity 2',
            'fields' => [
                ['key' => 'field_0', 'name' => 'product_id', 'label' => 'Product from inventory', 'type' => 'select', 'group' => 'line_item_1', 'options' => $options],
            ],
        ])->assertOk()->assertExactJson(['values' => ['field_0' => '105']]);
    }

    public function test_voice_navigation_uses_the_configured_model(): void
    {
        $user = User::factory()->create([
            'username' => 'voice-command-owner',
            'email' => 'voice-command-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'Voice command business',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'local-test-api-key',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'configured-test-model',
            'temperature' => 0.7,
            'max_tokens' => 2048,
        ]);
        Http::fake([
            'api.omegaplusapi.com/v1/messages' => Http::response([
                'content' => [[
                    'type' => 'text',
                    'text' => '{"intent":"view-sales","reference":null,"text":"show sales"}',
                ]],
            ]),
        ]);

        $this->postJson('/api/voice/command', ['transcript' => 'Can you find the sales screen for me?'])
            ->assertOk()
            ->assertJsonPath('intent', 'view-sales');

        Http::assertSent(fn ($request) => $request['model'] === 'configured-test-model');
    }

    public function test_voice_navigation_recognizes_common_pages_and_new_forms(): void
    {
        $this->withoutMiddleware(ThrottleRequests::class);

        $user = User::factory()->create([
            'username' => 'voice-navigation-owner',
            'email' => 'voice-navigation-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'Voice navigation business',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        foreach ([
            'open dashboard' => 'view-dashboard',
            'AI accountant kholo' => 'view-assistant',
            'open sales' => 'view-sales',
            'open sales form' => 'new-sale',
            'open invoice form' => 'new-sale',
            'purchase form kholo' => 'new-purchase',
            'customer form kholo' => 'new-customer',
            'category banao' => 'new-category',
            'credit note banao' => 'new-credit-note',
            'debit note banao' => 'new-debit-note',
            'open journal' => 'view-journal',
            'new journal entry' => 'new-journal',
            'journal entry kholo' => 'new-journal',
            'open scan bills' => 'view-scan-bills',
            'GST page dikhao' => 'view-gst',
            'open reports' => 'view-reports',
            'open business checkup' => 'view-business-checkup',
            'show cash forecast' => 'view-cash-forecast',
            'profit by product dikhao' => 'view-profit-by-product',
            'cash tally kholo' => 'view-cash-tally',
            'show activity' => 'view-activity',
            'open month end close' => 'view-month-end-close',
            'chart of accounts kholo' => 'view-chart-of-accounts',
            'opening balances kholo' => 'view-opening-balances',
            'import data kholo' => 'new-import-data',
            'open settings' => 'view-settings',
            'help and support kholo' => 'view-help-support',
            'reorder list dikhao' => 'view-reorder-list',
            'expiring stock dikhao' => 'view-expiring-stock',
            'new chart account banao' => 'new-account',
            'opening balance entry banao' => 'new-opening-balance',
            'import data banao' => 'new-import-data',
            'scan bill banao' => 'new-scan-bill',
            'logout karo' => 'logout',
            'logout me' => 'logout',
            'new busness form open kero' => 'new-business',
            'delete invoice INV0001' => 'unsupported-destructive-action',
            'remove customer Amit' => 'unsupported-destructive-action',
            'open invoice INV0001' => 'view-invoice',
            'show invoice INV0002' => 'view-invoice',
            'view invoice 27' => 'view-invoice',
            'display invoice INV0003' => 'view-invoice',
            'preview bill 44' => 'view-invoice',
            '27 invoice dikhao' => 'view-invoice',
        ] as $transcript => $intent) {
            $this->postJson('/api/voice/command', ['transcript' => $transcript])
                ->assertOk()
                ->assertJsonPath('intent', $intent);
        }

        $this->postJson('/api/voice/command', ['transcript' => 'open invoice INV0001'])
            ->assertOk()
            ->assertJsonPath('reference', 'INV0001');
    }

    public function test_voice_search_uses_only_the_active_pages_supported_filters(): void
    {
        $user = User::factory()->create([
            'username' => 'voice-search-owner',
            'email' => 'voice-search-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'Voice search business',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'local-test-api-key',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'configured-test-model',
            'temperature' => 0.7,
            'max_tokens' => 2048,
        ]);
        Http::fake([
            'api.omegaplusapi.com/v1/messages' => Http::response([
                'content' => [[
                    'type' => 'text',
                    'text' => '{"intent":"search-current-page","search":"","filters":[{"field":"payment_method","value":"cash"},{"field":"not_allowed","value":"secret"}],"clear":false,"reference":null,"text":"search sales paid by cash"}',
                ]],
            ]),
        ]);

        $this->postJson('/api/voice/command', [
            'transcript' => 'search sales paid by cash',
            'page_context' => [
                'page' => 'sales',
                'label' => 'Sales register',
                'searchable_fields' => ['invoice number', 'customer name'],
                'filters' => [
                    ['field' => 'payment_method', 'label' => 'payment mode', 'options' => ['cash', 'upi', 'card']],
                ],
            ],
        ])
            ->assertOk()
            ->assertJsonPath('intent', 'search-current-page')
            ->assertJsonPath('filters.0.field', 'payment_method')
            ->assertJsonPath('filters.0.value', 'cash')
            ->assertJsonCount(1, 'filters');
    }

    public function test_ai_accountant_detects_hinglish_and_uses_it_for_the_response(): void
    {
        $user = User::factory()->create([
            'username' => 'hinglish-accountant-owner',
            'email' => 'hinglish-accountant-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'Hinglish accountant business',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'local-test-api-key',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'configured-test-model',
            'temperature' => 0.7,
            'max_tokens' => 2048,
        ]);
        Http::fake([
            'api.omegaplusapi.com/v1/messages' => Http::response([
                'content' => [[
                    'type' => 'text',
                    'text' => '{"kind":"answer","message":"Aaj ki recorded sales ₹0.00 hain.","action":null}',
                ]],
            ]),
        ]);

        $this->postJson('/api/ai-accountant/chat', ['message' => 'Aaj ki sale kitni hui?'])
            ->assertOk()
            ->assertJsonPath('message', 'Aaj ki recorded sales ₹0.00 hain.');

        Http::assertSent(fn ($request) => str_contains($request['system'], 'latest message is Hinglish'));
    }

    public function test_voice_messages_are_sent_to_the_configured_ai_model(): void
    {
        $user = User::factory()->create([
            'username' => 'voice-accountant-owner',
            'email' => 'voice-accountant-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'Voice accountant business',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'local-test-api-key',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'configured-test-model',
            'temperature' => 0.7,
            'max_tokens' => 2048,
        ]);
        Http::fake([
            'api.omegaplusapi.com/v1/messages' => Http::response([
                'content' => [[
                    'type' => 'text',
                    'text' => '{"kind":"answer","message":"I can help you prepare a sale. What would you like to record?","action":null}',
                ]],
            ]),
        ]);

        $this->postJson('/api/ai-accountant/chat', [
            'message' => 'open sales form',
            'force_model' => true,
        ])->assertOk()
            ->assertJsonPath('message', 'I can help you prepare a sale. What would you like to record?');

        Http::assertSent(fn ($request) => $request['model'] === 'configured-test-model'
            && $request['messages'][0]['content'] === 'open sales form');
    }

    public function test_sale_proposals_extract_only_the_item_name_from_hinglish_voice_requests(): void
    {
        $user = User::factory()->create([
            'username' => 'voice-sale-item-owner',
            'email' => 'voice-sale-item-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'Voice sale item business',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'local-test-api-key',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'configured-test-model',
            'temperature' => 0.7,
            'max_tokens' => 2048,
        ]);
        Http::fake([
            'api.omegaplusapi.com/v1/messages' => Http::response([
                'content' => [[
                    'type' => 'text',
                    'text' => '{"kind":"proposal","message":"Sale form prepared.","action":{"type":"sale","operation":"create","id":null,"payload":{"sale_date":"2026-12-09","payment_method":"cash","customer_id":null,"customer_name":null,"prices_include_gst":false,"export_under_lut":false,"items":[{"description":"speaker beche uska uska entry karni hai to open karo","quantity":1,"unit_rate":5000000,"gst_rate":0,"discount":0}]}}}',
                ]],
            ]),
        ]);

        $this->postJson('/api/ai-accountant/chat', [
            'message' => 'speaker beche uska uska entry karni hai to open karo',
            'force_model' => true,
        ])->assertOk()
            ->assertJsonPath('action.payload.items.0.description', 'speaker')
            ->assertJsonPath('action.payload.items.0.quantity', '')
            ->assertJsonPath('action.payload.items.0.unit_rate', '');

        Http::assertSent(fn ($request) => str_contains($request['system'], 'Never copy the full request')
            && str_contains($request['messages'][0]['content'], 'speaker beche'));
    }

    public function test_uploaded_sales_image_preserves_extracted_items_matches_records_and_creates_sale(): void
    {
        $user = User::factory()->create([
            'username' => 'doc-sale-image-owner',
            'email' => 'doc-sale-image-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'Garg Store',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        $customer = Customer::forceCreate([
            'user_id' => $user->id,
            'business_id' => $business->id,
            'name' => 'Customer2',
            'mobile' => '9822222222',
            'credit_days' => 0,
        ]);
        $category = ProductCategory::forceCreate([
            'user_id' => $user->id,
            'business_id' => $business->id,
            'name' => 'Groceries',
        ]);
        $productData = $this->postJson('/api/inventory/products', [
            'category_id' => $category->id,
            'name' => 'Basmati Rice 25kg',
            'unit_code' => 'bag',
            'gst_rate' => 5,
            'purchase_price' => 1000,
            'selling_price' => 1200,
            'is_service' => false,
            'track_stock' => true,
            'batch_tracking' => false,
            'opening_quantity' => 10,
            'opening_unit_cost' => 1000,
        ])->assertCreated()->json();
        $product = Product::findOrFail($productData['id']);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'local-test-api-key',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'configured-test-model',
            'temperature' => 0.7,
            'max_tokens' => 2048,
        ]);
        Http::fake([
            'api.omegaplusapi.com/v1/messages' => Http::response([
                'content' => [[
                    'type' => 'text',
                    'text' => json_encode([
                        'kind' => 'proposal',
                        'message' => 'Prepared sale from the attached invoice.',
                        'action' => [
                            'type' => 'sale',
                            'operation' => 'create',
                            'id' => null,
                            'payload' => [
                                'sale_date' => '2026-12-10',
                                'payment_method' => 'upi',
                                'customer_id' => null,
                                'customer_name' => 'customer 2',
                                'prices_include_gst' => false,
                                'export_under_lut' => false,
                                'notes' => 'Urgent delivery',
                                'items' => [
                                    [
                                        'description' => 'Basmati Rice 25kg',
                                        'quantity' => 2,
                                        'unit_rate' => '1,200',
                                        'gst_rate' => 5,
                                        'discount' => null,
                                        'hsn_sac' => '1006',
                                    ],
                                    [
                                        'description' => 'Boat Speaker',
                                        'quantity' => 1,
                                        'unit_rate' => 1600,
                                        'gst_rate' => 18,
                                        'discount' => 0,
                                    ],
                                ],
                            ],
                        ],
                    ]),
                ]],
            ]),
        ]);

        $pngBase64 = base64_encode(base64_decode(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
        ));

        $chatResponse = $this->postJson('/api/ai-accountant/chat', [
            'message' => '[Receipt attached: sale-invoice.png]',
            'image' => "data:image/png;base64,{$pngBase64}",
        ])->assertOk()
            ->assertJsonPath('kind', 'proposal')
            ->assertJsonPath('action.type', 'sale')
            ->assertJsonPath('action.payload.customer_id', $customer->id)
            ->assertJsonPath('action.payload.payment_method', 'upi')
            ->assertJsonPath('action.payload.notes', 'Urgent delivery')
            ->assertJsonPath('action.payload.items.0.product_id', $product->id)
            ->assertJsonPath('action.payload.items.0.description', 'Basmati Rice 25kg')
            ->assertJsonPath('action.payload.items.0.quantity', 2)
            ->assertJsonPath('action.payload.items.0.unit_rate', 1200)
            ->assertJsonPath('action.payload.items.0.discount', 0)
            ->assertJsonPath('action.payload.items.1.description', 'Boat Speaker')
            ->assertJsonPath('action.payload.items.1.unit_rate', 1600);

        $action = $chatResponse->json('action');
        $this->postJson('/api/ai-accountant/confirm', ['action' => $action])
            ->assertCreated()
            ->assertJsonPath('message', 'Entry posted successfully.');

        $sale = Sale::with('items')->latest('id')->first();
        $this->assertNotNull($sale);
        $this->assertSame($customer->id, $sale->customer_id);
        $this->assertSame('upi', $sale->payment_method);
        $this->assertSame('Urgent delivery', $sale->notes);
        $this->assertCount(2, $sale->items);
        $this->assertSame('Basmati Rice 25kg', $sale->items[0]->description);
        $this->assertSame('Boat Speaker', $sale->items[1]->description);
    }

    public function test_uploaded_csv_and_pdf_documents_are_parsed_for_sales_creation(): void
    {
        $user = User::factory()->create([
            'username' => 'doc-csv-pdf-owner',
            'email' => 'doc-csv-pdf-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'Garg Store',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'local-test-api-key',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'configured-test-model',
            'temperature' => 0.7,
            'max_tokens' => 2048,
        ]);

        Http::fake([
            'api.omegaplusapi.com/v1/messages' => Http::sequence()
                ->push([
                    'content' => [[
                        'type' => 'text',
                        'text' => '{"kind":"proposal","message":"Sale prepared from CSV.","action":{"type":"sale","operation":"create","id":null,"payload":{"sale_date":"2026-12-10","payment_method":"cash","customer_id":null,"customer_name":"Walk-in customer","prices_include_gst":false,"export_under_lut":false,"notes":null,"items":[{"description":"Office Chair","quantity":2,"unit_rate":2500,"gst_rate":18,"discount":0}]}}}',
                    ]],
                ])
                ->push(['error' => ['message' => 'document block unsupported']], 400)
                ->push([
                    'content' => [[
                        'type' => 'text',
                        'text' => '{"kind":"proposal","message":"Sale prepared from PDF.","action":{"type":"sale","operation":"create","id":null,"payload":{"sale_date":"2026-12-10","payment_method":"upi","customer_id":null,"customer_name":null,"prices_include_gst":false,"export_under_lut":false,"notes":"From PDF","items":[{"description":"USB Mic","quantity":1,"unit_rate":1800,"gst_rate":18}]}}}',
                    ]],
                ]),
        ]);

        $csvResponse = $this->postJson('/api/ai-accountant/chat', [
            'message' => '',
            'document' => [
                'name' => 'sales.csv',
                'mime_type' => 'text/csv',
                'text' => "Item,Qty,Rate,GST\nOffice Chair,2,2500,18",
            ],
        ])->assertOk()
            ->assertJsonPath('kind', 'proposal')
            ->assertJsonPath('action.payload.customer_name', null)
            ->assertJsonPath('action.payload.items.0.description', 'Office Chair');

        $this->postJson('/api/ai-accountant/confirm', ['action' => $csvResponse->json('action')])
            ->assertCreated();

        $pdfStream = "BT\n/F1 12 Tf\n72 720 Td\n(USB Mic Qty 1 Rate 1800) Tj\nET";
        $pdfBinary = "%PDF-1.4\n1 0 obj\n<< /Length ".strlen($pdfStream)." >>\nstream\n{$pdfStream}\nendstream\nendobj\n%%EOF";
        $pdfResponse = $this->postJson('/api/ai-accountant/chat', [
            'message' => 'Create sale from this PDF',
            'document' => [
                'name' => 'invoice.pdf',
                'mime_type' => 'application/pdf',
                'data' => 'data:application/pdf;base64,'.base64_encode($pdfBinary),
            ],
        ])->assertOk()
            ->assertJsonPath('kind', 'proposal')
            ->assertJsonPath('action.payload.items.0.description', 'USB Mic')
            ->assertJsonPath('action.payload.items.0.discount', 0);

        $this->postJson('/api/ai-accountant/confirm', ['action' => $pdfResponse->json('action')])
            ->assertCreated();

        $this->assertSame(2, Sale::where('business_id', $business->id)->count());
    }

    public function test_voice_search_filters_active_table_instead_of_re_navigating_to_same_page(): void
    {
        $user = User::factory()->create([
            'username' => 'voice-filter-owner',
            'email' => 'voice-filter-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'Filter Store',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'local-test-api-key',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'configured-test-model',
            'temperature' => 0.7,
            'max_tokens' => 2048,
        ]);

        Http::fake([
            'api.omegaplusapi.com/v1/messages' => Http::sequence()
                ->push([
                    'content' => [[
                        'type' => 'text',
                        'text' => '{"intent":"view-sales","search":"","filters":[],"clear":false,"reference":null,"text":"show UPI sales"}',
                    ]],
                ])
                ->push([
                    'content' => [[
                        'type' => 'text',
                        'text' => '{"intent":"search-current-page","search":"","filters":[{"field":"status","value":"not paid"}],"clear":false,"reference":null,"text":"show unpaid invoices"}',
                    ]],
                ])
                ->push([
                    'content' => [[
                        'type' => 'text',
                        'text' => '{"intent":"search-current-page","search":"","filters":[{"field":"from","value":"01-12-2026"},{"field":"to","value":"today"}],"clear":false,"reference":null,"text":"sales from 1 december"}',
                    ]],
                ])
                ->push([
                    'content' => [[
                        'type' => 'text',
                        'text' => '{"intent":"search-current-page","search":"","filters":[{"field":"account_code","value":"Cash"},{"field":"status","value":"voided"}],"clear":false,"reference":null,"text":"voided cash"}',
                    ]],
                ]),
        ]);

        $salesContext = [
            'page' => 'sales',
            'label' => 'Sales register',
            'searchable_fields' => ['invoice number', 'customer name', 'item name'],
            'filters' => [
                ['field' => 'payment_method', 'label' => 'payment mode', 'options' => ['cash', 'upi', 'card', 'bank', 'credit']],
                ['field' => 'from', 'label' => 'from date', 'type' => 'date'],
                ['field' => 'to', 'label' => 'to date', 'type' => 'date'],
            ],
        ];

        $this->postJson('/api/voice/command', [
            'transcript' => 'show UPI sales',
            'page_context' => $salesContext,
        ])
            ->assertOk()
            ->assertJsonPath('intent', 'search-current-page')
            ->assertJsonPath('filters.0.field', 'payment_method')
            ->assertJsonPath('filters.0.value', 'upi');

        $this->postJson('/api/voice/command', [
            'transcript' => 'filter clear karo',
            'page_context' => $salesContext,
        ])
            ->assertOk()
            ->assertJsonPath('intent', 'search-current-page')
            ->assertJsonPath('clear', true);

        $invoicesContext = [
            'page' => 'invoices',
            'label' => 'Invoice register',
            'searchable_fields' => ['invoice number', 'customer name'],
            'filters' => [
                ['field' => 'payment_method', 'label' => 'payment mode', 'options' => ['cash', 'upi', 'card', 'bank', 'credit']],
                ['field' => 'status', 'label' => 'invoice status', 'options' => ['all', 'active', 'void', 'paid', 'unpaid']],
            ],
        ];

        $this->postJson('/api/voice/command', [
            'transcript' => 'show unpaid invoices',
            'page_context' => $invoicesContext,
        ])
            ->assertOk()
            ->assertJsonPath('intent', 'search-current-page')
            ->assertJsonPath('filters.0.field', 'status')
            ->assertJsonPath('filters.0.value', 'unpaid');

        $this->postJson('/api/voice/command', [
            'transcript' => 'sales from 01-12-2026 to today',
            'page_context' => $salesContext,
        ])
            ->assertOk()
            ->assertJsonPath('intent', 'search-current-page')
            ->assertJsonPath('filters.0.field', 'from')
            ->assertJsonPath('filters.0.value', '2026-12-01')
            ->assertJsonPath('filters.1.field', 'to')
            ->assertJsonPath('filters.1.value', now()->format('Y-m-d'));

        $this->postJson('/api/voice/command', [
            'transcript' => 'show voided cash entries',
            'page_context' => [
                'page' => 'invoices',
                'label' => 'Invoice register',
                'searchable_fields' => ['invoice number'],
                'filters' => [
                    ['field' => 'account_code', 'label' => 'account', 'options' => ['1001 · Cash', '1002 · HDFC Bank']],
                    ['field' => 'status', 'label' => 'status', 'options' => ['all', 'active', 'void', 'paid', 'unpaid']],
                ],
            ],
        ])
            ->assertOk()
            ->assertJsonPath('intent', 'search-current-page')
            ->assertJsonPath('filters.0.field', 'account_code')
            ->assertJsonPath('filters.0.value', '1001 · Cash')
            ->assertJsonPath('filters.1.field', 'status')
            ->assertJsonPath('filters.1.value', 'void');
    }

    public function test_long_pdf_filenames_and_client_rendered_pages_do_not_overflow_conversation_title(): void
    {
        $user = User::factory()->create([
            'username' => 'long-pdf-owner',
            'email' => 'long-pdf-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'Garg Store',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'local-test-api-key',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'configured-test-model',
            'temperature' => 0.7,
            'max_tokens' => 2048,
        ]);

        Http::fake([
            'api.omegaplusapi.com/v1/messages' => Http::sequence()
                ->push([
                    'content' => [[
                        'type' => 'text',
                        'text' => '{"kind":"proposal","message":"Prepared sale from rendered PDF pages.","action":{"type":"sale","operation":"create","id":null,"payload":{"sale_date":"2026-12-11","payment_method":"upi","customer_id":null,"customer_name":null,"prices_include_gst":false,"export_under_lut":false,"notes":null,"items":[{"description":"Barcode Scanner","quantity":1,"unit_rate":2200,"gst_rate":18,"discount":0}]}}}',
                    ]],
                ])
                ->push([
                    'content' => [[
                        'type' => 'text',
                        'text' => '{"kind":"answer","message":"I cannot access the PDF contents here. Please share clear images.","action":null}',
                    ]],
                ])
                ->push([
                    'content' => [[
                        'type' => 'text',
                        'text' => '{"kind":"proposal","message":"Prepared sale after text retry.","action":{"type":"sale","operation":"create","id":null,"payload":{"sale_date":"2026-12-11","payment_method":"cash","customer_id":null,"customer_name":null,"prices_include_gst":false,"export_under_lut":false,"notes":null,"items":[{"description":"Hex Item","quantity":2,"unit_rate":450,"gst_rate":5,"discount":0}]}}}',
                    ]],
                ]),
        ]);

        $longPdfName = 'ACFrOgDOjYlPVNNaA4sSvyNX1lkxR9PP3vmSMaLc2uvpSZ80qd-4tl35mPExmp7XaXBQoWg9LEScirwd2AdwB8RWUdE9N53uuOGQBSJUU2Gl6SRIjSp9oF2h0516jBCpASb76yAqmqZZ8XVFG5no.pdf';
        $pdfBinary = "%PDF-1.4\n1 0 obj\n<< /Length 0 >>\nstream\n\nendstream\nendobj\n%%EOF";
        $tinyPngDataUri = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

        $response = $this->postJson('/api/ai-accountant/chat', [
            'message' => "Extract all transaction details from the attached document ({$longPdfName}) and prepare the matching entry.",
            'document' => [
                'name' => $longPdfName,
                'mime_type' => 'application/pdf',
                'data' => 'data:application/pdf;base64,'.base64_encode($pdfBinary),
                'text' => '[Page 1] Barcode Scanner Qty 1 Rate 2200',
                'page_images' => [$tinyPngDataUri],
            ],
        ])
            ->assertOk()
            ->assertJsonPath('kind', 'proposal')
            ->assertJsonPath('action.payload.items.0.description', 'Barcode Scanner');

        $conversation = \App\Models\AiAccountantConversation::find($response->json('conversation_id'));
        $this->assertNotNull($conversation);
        $this->assertLessThanOrEqual(180, mb_strlen($conversation->title, 'UTF-8'));
        $this->assertStringStartsWith('Document: ACFrOgDO', $conversation->title);

        $hexStream = "BT\n/F1 12 Tf\n72 720 Td\n<486578204974656D205174792032> Tj\nET";
        $hexPdf = "%PDF-1.4\n1 0 obj\n<< /Length ".strlen($hexStream)." >>\nstream\n{$hexStream}\nendstream\nendobj\n%%EOF";

        $this->postJson('/api/ai-accountant/chat', [
            'message' => '',
            'document' => [
                'name' => 'hex-bill.pdf',
                'mime_type' => 'application/pdf',
                'data' => 'data:application/pdf;base64,'.base64_encode($hexPdf),
            ],
        ])
            ->assertOk()
            ->assertJsonPath('kind', 'proposal')
            ->assertJsonPath('action.payload.items.0.description', 'Hex Item');
    }

    public function test_excel_and_word_documents_are_accepted_and_parsed(): void
    {
        $user = User::factory()->create([
            'username' => 'office-doc-owner',
            'email' => 'office-doc-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'Garg Store',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'local-test-api-key',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'configured-test-model',
            'temperature' => 0.7,
            'max_tokens' => 2048,
        ]);

        Http::fake([
            'api.omegaplusapi.com/v1/messages' => Http::sequence()
                ->push([
                    'content' => [[
                        'type' => 'text',
                        'text' => '{"kind":"proposal","message":"Prepared purchase from Excel.","action":{"type":"purchase","operation":"create","id":null,"payload":{"purchase_date":"2026-12-11","payment_method":"bank","supplier_id":null,"supplier_name":"Metro Wholesale","supplier_bill_number":"MW-44","prices_include_gst":false,"claim_input_tax_credit":true,"reverse_charge":false,"notes":null,"items":[{"description":"Thermal Paper Roll","quantity":10,"unit_rate":120,"gst_rate":18,"discount":0}]}}}',
                    ]],
                ])
                ->push([
                    'content' => [[
                        'type' => 'text',
                        'text' => '{"kind":"proposal","message":"Prepared expense from Word docx.","action":{"type":"expense","operation":"create","id":null,"payload":{"expense_date":"2026-12-11","category":"office_expenses","payment_method":"upi","amount":750,"gst_rate":0,"claim_input_tax_credit":false,"note":"Printer toner"}}}',
                    ]],
                ]),
        ]);

        $this->postJson('/api/ai-accountant/chat', [
            'message' => '',
            'document' => [
                'name' => 'purchase-sheet.xlsx',
                'mime_type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                'text' => "[Sheet: Purchase]\nSupplier,Item,Qty,Rate,GST\nMetro Wholesale,Thermal Paper Roll,10,120,18",
            ],
        ])
            ->assertOk()
            ->assertJsonPath('kind', 'proposal')
            ->assertJsonPath('action.type', 'purchase')
            ->assertJsonPath('action.payload.items.0.description', 'Thermal Paper Roll');

        // Build a minimal uncompressed ZIP containing word/document.xml for pure-PHP .docx extraction.
        $entryName = 'word/document.xml';
        $entryData = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Printer toner Rs 750 paid via UPI</w:t></w:r></w:p></w:body></w:document>';
        $localHeader = pack('VvvvvvVVVvv', 0x04034b50, 20, 0, 0, 0, 0, crc32($entryData), strlen($entryData), strlen($entryData), strlen($entryName), 0);
        $docxBinary = $localHeader.$entryName.$entryData;

        $this->postJson('/api/ai-accountant/chat', [
            'message' => '',
            'document' => [
                'name' => 'receipt.docx',
                'mime_type' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                'data' => base64_encode($docxBinary),
            ],
        ])
            ->assertOk()
            ->assertJsonPath('kind', 'proposal')
            ->assertJsonPath('action.type', 'expense')
            ->assertJsonPath('action.payload.note', 'Printer toner');
    }

    public function test_document_proposals_extract_customer_contact_details_and_normalize_supplier_msme_type(): void
    {
        $user = User::factory()->create([
            'username' => 'contact-extract-owner',
            'email' => 'contact-extract-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'Garg Store',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'local-test-api-key',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'configured-test-model',
            'temperature' => 0.7,
            'max_tokens' => 2048,
        ]);

        Http::fake([
            'api.omegaplusapi.com/v1/messages' => Http::sequence()
                ->push([
                    'content' => [[
                        'type' => 'text',
                        'text' => '{"kind":"proposal","message":"Prepared sale with full customer contact details.","action":{"type":"sale","operation":"create","id":null,"payload":{"sale_date":"2026-12-11","payment_method":"cash","customer_id":null,"customer_name":"Sharma General & Kirana Mart","customer_phone":"+91 98765-43210","customer_gstin":"07aabcu9603r1zm","customer_email":"sharma@example.com","customer_state":"Delhi","customer_address":"14 Main Market","prices_include_gst":false,"export_under_lut":false,"notes":null,"items":[{"description":"Rice 25kg","quantity":2,"unit_rate":1200,"gst_rate":5,"discount":0}]}}}',
                    ]],
                ])
                ->push([
                    'content' => [[
                        'type' => 'text',
                        'text' => '{"kind":"proposal","message":"Prepared supplier form.","action":{"type":"supplier","operation":"create","id":null,"payload":{"name":"Gupta Traders","mobile":"+91 9123456789","msme_type":"not_applicable","gstin":"27aabcu9603r1zm"}}}',
                    ]],
                ]),
        ]);

        $this->postJson('/api/ai-accountant/chat', [
            'message' => '',
            'document' => [
                'name' => 'invoice.txt',
                'mime_type' => 'text/plain',
                'text' => 'Bill to Sharma General & Kirana Mart, Phone +91 98765-43210, GSTIN 07AABCU9603R1ZM, Delhi',
            ],
        ])
            ->assertOk()
            ->assertJsonPath('action.payload.customer_name', 'Sharma General & Kirana Mart')
            ->assertJsonPath('action.payload.customer_mobile', '9876543210')
            ->assertJsonPath('action.payload.customer_gstin', '07AABCU9603R1ZM')
            ->assertJsonPath('action.payload.customer_email', 'sharma@example.com')
            ->assertJsonPath('action.payload.customer_state', 'Delhi')
            ->assertJsonPath('action.payload.customer_address', '14 Main Market');

        $this->postJson('/api/ai-accountant/chat', [
            'message' => '',
            'document' => [
                'name' => 'supplier.txt',
                'mime_type' => 'text/plain',
                'text' => 'Supplier Gupta Traders, Mobile 9123456789, GSTIN 27AABCU9603R1ZM',
            ],
        ])
            ->assertOk()
            ->assertJsonPath('action.type', 'supplier')
            ->assertJsonPath('action.payload.msme_type', 'not_known')
            ->assertJsonPath('action.payload.mobile', '9123456789')
            ->assertJsonPath('action.payload.gstin', '27AABCU9603R1ZM');
    }

    public function test_follow_up_clarifications_and_edits_preserve_active_draft_proposal_across_chat_turns(): void
    {
        $user = User::factory()->create([
            'username' => 'draft-continuity-owner',
            'email' => 'draft-continuity-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'Garg Store',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        $category = ProductCategory::forceCreate([
            'user_id' => $user->id,
            'business_id' => $business->id,
            'name' => 'Electronics',
        ]);
        $productData = $this->postJson('/api/inventory/products', [
            'category_id' => $category->id,
            'name' => 'Boat Speaker',
            'unit_code' => 'pcs',
            'gst_rate' => 18,
            'selling_price' => 1600,
            'purchase_price' => 1100,
        ])->assertCreated()->json();
        $speakerOne = Product::findOrFail($productData['id']);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'local-test-api-key',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'configured-test-model',
            'temperature' => 0.7,
            'max_tokens' => 2048,
        ]);

        Http::fake([
            'api.omegaplusapi.com/v1/messages' => Http::sequence()
                ->push([
                    'content' => [[
                        'type' => 'text',
                        'text' => '{"kind":"proposal","message":"Prepared sale draft from invoice.","action":{"type":"sale","operation":"create","id":null,"payload":{"sale_date":"2026-12-11","payment_method":"cash","customer_id":null,"customer_name":"Sharma General & Kirana Mart","customer_mobile":"9876543210","customer_gstin":"07AABCU9603R1ZM","prices_include_gst":false,"export_under_lut":false,"notes":"Urgent delivery","items":[{"description":"Aashirvaad Shudh Chakki Atta 10kg","quantity":2,"unit_rate":450,"gst_rate":5,"discount":0},{"description":"Tata Salt 1kg","quantity":3,"unit_rate":28,"gst_rate":0,"discount":0}]}}}',
                    ]],
                ])
                ->push([
                    'content' => [[
                        'type' => 'text',
                        'text' => '{"kind":"answer","message":"Which Boat Speaker product should replace it?","action":null}',
                    ]],
                ])
                ->push([
                    'content' => [[
                        'type' => 'text',
                        'text' => json_encode([
                            'kind' => 'proposal',
                            'message' => 'Replaced item with Boat Speaker.',
                            'action' => [
                                'type' => 'sale',
                                'operation' => 'update',
                                'id' => null,
                                'payload' => [
                                    'sale_date' => '2026-12-11',
                                    'payment_method' => 'cash',
                                    'customer_name' => 'Sharma General & Kirana Mart',
                                    'items' => [
                                        ['product_id' => $speakerOne->id, 'description' => 'Boat Speaker', 'quantity' => 2, 'unit_rate' => 1600, 'gst_rate' => 18, 'discount' => 0],
                                        ['description' => 'Tata Salt 1kg', 'quantity' => 3, 'unit_rate' => 28, 'gst_rate' => 0, 'discount' => 0],
                                    ],
                                ],
                            ],
                        ]),
                    ]],
                ]),
        ]);

        $turn1 = $this->postJson('/api/ai-accountant/chat', [
            'message' => '',
            'document' => [
                'name' => 'sharma-sale.txt',
                'mime_type' => 'text/plain',
                'text' => 'Bill to Sharma General & Kirana Mart 9876543210 07AABCU9603R1ZM: Atta 2x450, Salt 3x28',
            ],
        ])->assertOk();

        $conversationId = $turn1->json('conversation_id');
        $draftAction = $turn1->json('action');

        $turn2 = $this->postJson('/api/ai-accountant/chat', [
            'message' => 'isme Atta hatake boat speaker krdo',
            'conversation_id' => $conversationId,
            'pending_action' => $draftAction,
            'history' => [
                ['role' => 'user', 'content' => '[Document attached: sharma-sale.txt]'],
                ['role' => 'assistant', 'content' => $turn1->json('message'), 'action' => $draftAction],
            ],
        ])
            ->assertOk()
            ->assertJsonPath('kind', 'answer')
            ->assertJsonPath('action', null);

        $turn3 = $this->postJson('/api/ai-accountant/chat', [
            'message' => 'id '.$speakerOne->id,
            'conversation_id' => $conversationId,
            'pending_action' => $draftAction,
            'history' => [
                ['role' => 'user', 'content' => '[Document attached: sharma-sale.txt]'],
                ['role' => 'assistant', 'content' => $turn1->json('message'), 'action' => $draftAction],
                ['role' => 'user', 'content' => 'isme Atta hatake boat speaker krdo'],
                ['role' => 'assistant', 'content' => $turn2->json('message'), 'action' => null],
            ],
        ])
            ->assertOk()
            ->assertJsonPath('kind', 'proposal')
            ->assertJsonPath('action.type', 'sale')
            ->assertJsonPath('action.operation', 'create')
            ->assertJsonPath('action.id', null)
            ->assertJsonPath('action.payload.customer_name', 'Sharma General & Kirana Mart')
            ->assertJsonPath('action.payload.customer_mobile', '9876543210')
            ->assertJsonPath('action.payload.customer_gstin', '07AABCU9603R1ZM')
            ->assertJsonPath('action.payload.notes', 'Urgent delivery')
            ->assertJsonPath('action.payload.items.0.product_id', $speakerOne->id)
            ->assertJsonPath('action.payload.items.0.description', 'Boat Speaker')
            ->assertJsonPath('action.payload.items.0.unit_rate', 1600)
            ->assertJsonPath('action.payload.items.1.description', 'Tata Salt 1kg');

        Http::assertSent(function ($request) {
            $body = $request->data();
            $system = $body['system'] ?? '';
            return str_contains($system, 'Active unsaved draft proposal currently open in this chat')
                && str_contains($system, 'Aashirvaad Shudh Chakki Atta 10kg');
        });
    }

    public function test_ai_chat_never_leaks_raw_json_or_internal_schema_terms_in_customer_messages(): void
    {
        $user = User::factory()->create([
            'username' => 'clean-reply-owner',
            'email' => 'clean-reply-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'Garg Store',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'local-test-api-key',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'configured-test-model',
            'temperature' => 0.7,
            'max_tokens' => 2048,
        ]);

        Http::fake([
            'api.omegaplusapi.com/v1/messages' => Http::sequence()
                ->push([
                    'content' => [[
                        'type' => 'text',
                        'text' => "\"boat speaker\" ke 2 products hain: SKU0000001 aur SKU56345213. Kaunsa select karun?\n"
                            .'{"kind":"proposal","message":"boat speaker ke 2 products hain. Kaunsa select karun? The customer is not in the supplied directory, so customer_id is null.","action":{"type":"sale","operation":"create","id":null,"payload":{"sale_date":"2026-12-11","payment_method":"cash","customer_name":"Sharma Mart","items":[{"description":"Sunflower Oil","quantity":1,"unit_rate":150,"gst_rate":5,"discount":0}]}}}',
                    ]],
                ])
                ->push([
                    'content' => [[
                        'type' => 'text',
                        'text' => "Aaj ki summary ready hai.\n{\"kind\":\"proposal\",\"action\":{\"broken\":",
                    ]],
                ]),
        ]);

        $response = $this->postJson('/api/ai-accountant/chat', [
            'message' => 'boat speaker lagao',
        ])
            ->assertOk()
            ->assertJsonPath('kind', 'proposal')
            ->assertJsonPath('action.payload.customer_name', 'Sharma Mart');

        $message = $response->json('message');
        $this->assertStringNotContainsString('{', $message);
        $this->assertStringNotContainsString('customer_id', $message);
        $this->assertStringNotContainsString('supplied directory', $message);

        $truncated = $this->postJson('/api/ai-accountant/chat', [
            'message' => 'Aaj ki summary batao',
        ])->assertOk();

        $this->assertSame('Aaj ki summary ready hai.', $truncated->json('message'));
    }

    public function test_ai_accountant_preserves_explicit_spoken_date_and_supports_100_message_history(): void
    {
        $user = User::factory()->create([
            'username' => 'date-history-owner',
            'email' => 'date-history-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'Garg Store',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'local-test-api-key',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'configured-test-model',
            'temperature' => 0.7,
            'max_tokens' => 2048,
        ]);

        $futureDate = now()->addDays(3)->toDateString();

        Http::fake([
            'api.omegaplusapi.com/v1/messages' => Http::response([
                'content' => [[
                    'type' => 'text',
                    'text' => json_encode([
                        'kind' => 'proposal',
                        'message' => "Sale draft updated to {$futureDate}.",
                        'action' => [
                            'type' => 'sale',
                            'operation' => 'create',
                            'id' => null,
                            'payload' => [
                                'sale_date' => $futureDate,
                                'payment_method' => 'upi',
                                'customer_id' => null,
                                'customer_name' => null,
                                'prices_include_gst' => false,
                                'export_under_lut' => false,
                                'notes' => 'Credit sale paid via UPI',
                                'items' => [
                                    ['description' => 'Namak', 'quantity' => 1, 'unit_rate' => 50, 'gst_rate' => 0, 'discount' => 0],
                                ],
                            ],
                        ],
                    ]),
                ]],
            ]),
        ]);

        $history25 = collect(range(1, 25))->map(fn (int $i) => [
            'role' => $i % 2 === 1 ? 'user' : 'assistant',
            'content' => "Message {$i}",
        ])->all();

        $response = $this->postJson('/api/ai-accountant/chat', [
            'message' => "Sel ki date hai Hamari {$futureDate}",
            'history' => $history25,
            'pending_action' => [
                'type' => 'sale',
                'operation' => 'create',
                'id' => null,
                'payload' => [
                    'sale_date' => now()->toDateString(),
                    'payment_method' => 'cash',
                    'items' => [['description' => 'Namak', 'quantity' => 1, 'unit_rate' => 50, 'gst_rate' => 0, 'discount' => 0]],
                ],
            ],
        ])
            ->assertOk()
            ->assertJsonPath('action.payload.sale_date', $futureDate);

        $this->postJson('/api/ai-accountant/confirm', ['action' => $response->json('action')])
            ->assertCreated()
            ->assertJsonPath('message', 'Entry posted successfully.');

        $history101 = collect(range(1, 101))->map(fn (int $i) => [
            'role' => $i % 2 === 1 ? 'user' : 'assistant',
            'content' => "Message {$i}",
        ])->all();

        $this->postJson('/api/ai-accountant/chat', [
            'message' => 'Follow-up after 100 messages',
            'history' => $history101,
        ])
            ->assertUnprocessable()
            ->assertJsonPath('errors.history.0', 'This conversation has reached the 100-message active history limit. Please start a New chat to continue smoothly.');
    }

    public function test_pending_date_edit_recovers_when_model_omits_action_and_strips_draft_state_tags(): void
    {
        $user = User::factory()->create([
            'username' => 'date-fallback-owner',
            'email' => 'date-fallback-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'Garg Store',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'local-test-api-key',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'configured-test-model',
            'temperature' => 0.7,
            'max_tokens' => 2048,
        ]);

        Http::fake([
            'api.omegaplusapi.com/v1/messages' => Http::response([
                'content' => [[
                    'type' => 'text',
                    'text' => '{"kind":"answer","message":"Sale ki date 14 December 2026 kar di hai.\n[Draft proposal state: ]","action":null}',
                ]],
            ]),
        ]);

        $response = $this->postJson('/api/ai-accountant/chat', [
            'message' => 'ismein date change karo 14 December',
            'history' => [
                ['role' => 'assistant', 'content' => "Prepared draft.\n[Draft proposal state: {\"type\":\"sale\"}]"],
            ],
            'pending_action' => [
                'type' => 'sale',
                'operation' => 'create',
                'id' => null,
                'payload' => [
                    'sale_date' => '2026-12-11',
                    'payment_method' => 'upi',
                    'customer_id' => null,
                    'customer_name' => 'customer1',
                    'items' => [['description' => 'Namak', 'quantity' => 1, 'unit_rate' => 50, 'gst_rate' => 0, 'discount' => 0]],
                ],
            ],
        ])
            ->assertOk()
            ->assertJsonPath('kind', 'proposal')
            ->assertJsonPath('action.payload.sale_date', now()->year.'-12-14');

        $this->assertStringNotContainsString('[Draft proposal state', $response->json('message'));

        Http::assertSent(function ($request) {
            $msgs = $request->data()['messages'] ?? [];
            return ! str_contains((string) ($msgs[0]['content'] ?? ''), '[Draft proposal state');
        });
    }
}
