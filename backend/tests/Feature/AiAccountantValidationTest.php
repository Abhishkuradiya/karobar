<?php

namespace Tests\Feature;

use App\Models\AiAccountantSetting;
use App\Models\Business;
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
}
